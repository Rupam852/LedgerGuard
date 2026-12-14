import { Router, Request, Response } from "express";
import crypto from "crypto";
import { redis } from "../config/db.js";
import { getTenantContext } from "../middleware/tenantContext.js";
import { getErrorMessage } from "../utils/errors.js";

export const webhooksRouter = Router();

interface StoredWebhookConfig {
  webhookUrl: string;
  signingSecret: string;
  updatedAt: string;
}

interface StoredApiKeys {
  liveSecretKey: string;
  testPublishableKey: string;
  rotatedAt: string;
}

export interface WebhookDeliveryLog {
  id: string;
  event: string;
  targetUrl: string;
  statusCode: number | null;
  ok: boolean;
  latencyMs: number;
  message: string;
  timestamp: string;
}

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().trim();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "0.0.0.0" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }

  // Block private IPv4 ranges and link-local metadata endpoints (SSRF protection)
  if (/^10\./.test(lower)) return true;
  if (/^192\.168\./.test(lower)) return true;
  if (/^169\.254\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;

  return false;
}

function validateWebhookUrl(rawUrl: string): { valid: true; url: URL } | { valid: false; message: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { valid: false, message: "Webhook URL must start with https:// or http://." };
    }
    if (isBlockedPrivateHost(parsed.hostname)) {
      return {
        valid: false,
        message: "Private, loopback, and cloud metadata hosts are blocked for SSRF protection.",
      };
    }
    return { valid: true, url: parsed };
  } catch {
    return { valid: false, message: "Please enter a valid HTTPS webhook URL." };
  }
}

async function getOrInitApiKeys(tenantId: string): Promise<StoredApiKeys> {
  const key = `apikeys:config:${tenantId}`;
  const existing = await redis.get<StoredApiKeys>(key);
  if (existing && existing.liveSecretKey && existing.testPublishableKey) {
    return existing;
  }

  const created: StoredApiKeys = {
    liveSecretKey: `lg_live_sec_${tenantId}_${crypto.randomBytes(16).toString("hex")}`,
    testPublishableKey: `lg_test_pub_${tenantId}_${crypto.randomBytes(12).toString("hex")}`,
    rotatedAt: new Date().toISOString(),
  };
  await redis.set(key, created);
  return created;
}

async function getOrInitWebhookConfig(tenantId: string): Promise<StoredWebhookConfig> {
  const key = `webhook:config:${tenantId}`;
  const existing = await redis.get<StoredWebhookConfig>(key);
  if (existing && existing.signingSecret) {
    return existing;
  }

  const created: StoredWebhookConfig = {
    webhookUrl: "",
    signingSecret: `whsec_${crypto.randomBytes(24).toString("hex")}`,
    updatedAt: new Date().toISOString(),
  };
  await redis.set(key, created);
  return created;
}

async function recordDeliveryLog(tenantId: string, log: WebhookDeliveryLog): Promise<void> {
  try {
    const logKey = `webhook:logs:${tenantId}`;
    await redis.lpush(logKey, JSON.stringify(log));
    await redis.ltrim(logKey, 0, 9);
  } catch {
    // Non-blocking telemetry log
  }
}

/**
 * Dispatches an HMAC-SHA256 signed webhook event to the tenant's configured HTTPS endpoint
 * and records the delivery outcome in Redis.
 */
export async function dispatchTenantWebhookEvent(
  tenantId: string,
  eventName: string,
  data: Record<string, unknown>,
  overrideUrl?: string
): Promise<WebhookDeliveryLog | null> {
  const config = await getOrInitWebhookConfig(tenantId);
  const targetUrl = (overrideUrl !== undefined ? overrideUrl : config.webhookUrl).trim();
  if (!targetUrl) return null;

  const check = validateWebhookUrl(targetUrl);
  if (!check.valid) return null;

  const timestamp = Math.floor(Date.now() / 1000);
  const eventId = `evt_${crypto.randomBytes(8).toString("hex")}`;
  const payloadObj = {
    id: eventId,
    event: eventName,
    tenantId,
    createdAt: new Date().toISOString(),
    data,
  };
  const rawPayload = JSON.stringify(payloadObj);
  const signature = crypto
    .createHmac("sha256", config.signingSecret)
    .update(`${timestamp}.${rawPayload}`)
    .digest("hex");

  const startMs = Date.now();
  try {
    const response = await fetch(check.url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "LedgerGuard-Webhook-Dispatcher/1.0",
        "X-LedgerGuard-Event": eventName,
        "X-LedgerGuard-Signature": `t=${timestamp},v1=${signature}`,
      },
      body: rawPayload,
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Date.now() - startMs;
    const entry: WebhookDeliveryLog = {
      id: eventId,
      event: eventName,
      targetUrl,
      statusCode: response.status,
      ok: response.ok,
      latencyMs,
      message: response.ok
        ? `HTTP ${response.status} OK — Delivered '${eventName}' in ${latencyMs}ms`
        : `HTTP ${response.status} (${response.statusText || "Error"}) in ${latencyMs}ms`,
      timestamp: new Date().toISOString(),
    };
    await recordDeliveryLog(tenantId, entry);
    return entry;
  } catch (err: unknown) {
    const latencyMs = Date.now() - startMs;
    const entry: WebhookDeliveryLog = {
      id: eventId,
      event: eventName,
      targetUrl,
      statusCode: null,
      ok: false,
      latencyMs,
      message: `Unreachable: ${getErrorMessage(err)}`,
      timestamp: new Date().toISOString(),
    };
    await recordDeliveryLog(tenantId, entry);
    return entry;
  }
}

// Fetch persisted workspace API keys & webhook configuration
webhooksRouter.get("/config", async (_req: Request, res: Response) => {
  const ctx = getTenantContext();
  const tenantId = ctx.tenantId || "default";

  try {
    const [apiKeys, webhookConfig] = await Promise.all([
      getOrInitApiKeys(tenantId),
      getOrInitWebhookConfig(tenantId),
    ]);

    return res.json({
      tenantId,
      apiKeys,
      webhookConfig,
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "CONFIG_FETCH_FAILED", message: getErrorMessage(err) });
  }
});

// Fetch recent webhook delivery logs (last 10)
webhooksRouter.get("/logs", async (_req: Request, res: Response) => {
  const ctx = getTenantContext();
  const tenantId = ctx.tenantId || "default";

  try {
    const rawLogs = await redis.lrange<string | WebhookDeliveryLog>(`webhook:logs:${tenantId}`, 0, 9);
    const logs: WebhookDeliveryLog[] = (rawLogs || []).map((item) =>
      typeof item === "string" ? (JSON.parse(item) as WebhookDeliveryLog) : item
    );
    return res.json({ tenantId, logs });
  } catch (err: unknown) {
    return res.status(500).json({ error: "LOGS_FETCH_FAILED", message: getErrorMessage(err) });
  }
});

// Rotate workspace API secret & publishable keys
webhooksRouter.post("/rotate-keys", async (_req: Request, res: Response) => {
  const ctx = getTenantContext();
  const tenantId = ctx.tenantId || "default";

  try {
    const rotated: StoredApiKeys = {
      liveSecretKey: `lg_live_sec_${tenantId}_${crypto.randomBytes(16).toString("hex")}`,
      testPublishableKey: `lg_test_pub_${tenantId}_${crypto.randomBytes(12).toString("hex")}`,
      rotatedAt: new Date().toISOString(),
    };
    await redis.set(`apikeys:config:${tenantId}`, rotated);
    return res.json({ success: true, apiKeys: rotated });
  } catch (err: unknown) {
    return res.status(500).json({ error: "KEY_ROTATION_FAILED", message: getErrorMessage(err) });
  }
});

// Save webhook endpoint URL with SSRF protection
webhooksRouter.post("/config", async (req: Request, res: Response) => {
  const ctx = getTenantContext();
  const tenantId = ctx.tenantId || "default";
  const { webhookUrl } = req.body as { webhookUrl?: string };

  if (typeof webhookUrl !== "string") {
    return res.status(400).json({ error: "INVALID_INPUT", message: "webhookUrl must be a string." });
  }

  const trimmed = webhookUrl.trim();
  if (trimmed) {
    const check = validateWebhookUrl(trimmed);
    if (!check.valid) {
      return res.status(400).json({ error: "INVALID_WEBHOOK_URL", message: check.message });
    }
  }

  try {
    const existing = await getOrInitWebhookConfig(tenantId);
    const updated: StoredWebhookConfig = {
      webhookUrl: trimmed,
      signingSecret: existing.signingSecret,
      updatedAt: new Date().toISOString(),
    };
    await redis.set(`webhook:config:${tenantId}`, updated);
    return res.json({ success: true, webhookConfig: updated });
  } catch (err: unknown) {
    return res.status(500).json({ error: "CONFIG_SAVE_FAILED", message: getErrorMessage(err) });
  }
});

// Dispatch a real HMAC-SHA256 signed test webhook event to the target URL
webhooksRouter.post("/test-ping", async (req: Request, res: Response) => {
  const ctx = getTenantContext();
  const tenantId = ctx.tenantId || "default";
  const { webhookUrl } = req.body as { webhookUrl?: string };

  try {
    const config = await getOrInitWebhookConfig(tenantId);
    const targetUrl = (typeof webhookUrl === "string" ? webhookUrl : config.webhookUrl).trim();

    if (!targetUrl) {
      return res.status(400).json({
        error: "WEBHOOK_URL_REQUIRED",
        message: "Please enter a destination HTTPS URL (e.g. from webhook.site) before sending a test ping.",
      });
    }

    const check = validateWebhookUrl(targetUrl);
    if (!check.valid) {
      return res.status(400).json({ error: "INVALID_WEBHOOK_URL", message: check.message });
    }

    // Persist validated URL automatically on test ping
    if (targetUrl !== config.webhookUrl) {
      config.webhookUrl = targetUrl;
      config.updatedAt = new Date().toISOString();
      await redis.set(`webhook:config:${tenantId}`, config);
    }

    const result = await dispatchTenantWebhookEvent(
      tenantId,
      "invoice.committed",
      {
        invoiceNumber: `INV-PING-${Date.now().toString().slice(-4)}`,
        amountCents: 10000,
        currency: "INR",
        status: "COMMITTED",
        testMode: true,
      },
      targetUrl
    );

    if (!result || !result.ok) {
      return res.status(502).json({
        error: "WEBHOOK_DELIVERY_FAILED",
        statusCode: result?.statusCode ?? null,
        latencyMs: result?.latencyMs ?? 0,
        message: result?.message || "Webhook delivery failed.",
      });
    }

    return res.json({
      success: true,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      eventId: result.id,
      message: result.message,
    });
  } catch (err: unknown) {
    return res.status(502).json({
      error: "WEBHOOK_UNREACHABLE",
      message: `Could not reach webhook URL: ${getErrorMessage(err)}`,
    });
  }
});
