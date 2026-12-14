import React, { useState, useEffect } from "react";
import {
  KeyRound,
  Eye,
  EyeOff,
  Copy,
  Check,
  RefreshCw,
  Send,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Save,
  Clock,
} from "lucide-react";
import { apiClient } from "../services/api.js";
import { getApiErrorMessage } from "../utils/errors.js";

interface ApiKeysViewProps {
  currentTenant: string;
}

interface WebhookDeliveryLog {
  id: string;
  event: string;
  targetUrl: string;
  statusCode: number | null;
  ok: boolean;
  latencyMs: number;
  message: string;
  timestamp: string;
}

export const ApiKeysView: React.FC<ApiKeysViewProps> = ({ currentTenant }) => {
  const [showLiveSecret, setShowLiveSecret] = useState(false);
  const [showSigningSecret, setShowSigningSecret] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [liveSecretKey, setLiveSecretKey] = useState<string>("Loading...");
  const [testPubKey, setTestPubKey] = useState<string>("Loading...");
  const [signingSecret, setSigningSecret] = useState<string>("Loading...");
  const [webhookUrl, setWebhookUrl] = useState<string>("");
  const [deliveryLogs, setDeliveryLogs] = useState<WebhookDeliveryLog[]>([]);
  const [isRefreshingLogs, setIsRefreshingLogs] = useState<boolean>(false);

  const [isLoadingConfig, setIsLoadingConfig] = useState<boolean>(true);
  const [isRotatingKeys, setIsRotatingKeys] = useState<boolean>(false);
  const [isSavingUrl, setIsSavingUrl] = useState<boolean>(false);
  const [isSendingPing, setIsSendingPing] = useState<boolean>(false);

  const [webhookResult, setWebhookResult] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const fetchDeliveryLogs = async () => {
    setIsRefreshingLogs(true);
    try {
      const res = await apiClient.get("/webhooks/logs");
      if (Array.isArray(res.data?.logs)) {
        setDeliveryLogs(res.data.logs);
      }
    } catch {
      // Non-blocking logs refresh
    } finally {
      setIsRefreshingLogs(false);
    }
  };

  useEffect(() => {
    let active = true;
    const loadConfig = async () => {
      setIsLoadingConfig(true);
      setWebhookResult(null);
      try {
        const [configRes, logsRes] = await Promise.all([
          apiClient.get("/webhooks/config"),
          apiClient.get("/webhooks/logs").catch(() => null),
        ]);
        if (!active) return;
        const { apiKeys, webhookConfig } = configRes.data || {};
        if (apiKeys) {
          setLiveSecretKey(apiKeys.liveSecretKey);
          setTestPubKey(apiKeys.testPublishableKey);
        }
        if (webhookConfig) {
          setWebhookUrl(webhookConfig.webhookUrl || "");
          setSigningSecret(webhookConfig.signingSecret || "");
        }
        if (Array.isArray(logsRes?.data?.logs)) {
          setDeliveryLogs(logsRes.data.logs);
        }
      } catch (err: unknown) {
        if (!active) return;
        setWebhookResult({
          type: "error",
          message: getApiErrorMessage(err, "Failed to load API keys and webhook configuration."),
        });
      } finally {
        if (active) setIsLoadingConfig(false);
      }
    };

    loadConfig();
    return () => {
      active = false;
    };
  }, [currentTenant]);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleRotateKeys = async () => {
    setIsRotatingKeys(true);
    setWebhookResult(null);
    try {
      const res = await apiClient.post("/webhooks/rotate-keys");
      if (res.data?.apiKeys) {
        setLiveSecretKey(res.data.apiKeys.liveSecretKey);
        setTestPubKey(res.data.apiKeys.testPublishableKey);
      }
      setWebhookResult({
        type: "success",
        message: "Workspace API keys rotated successfully. Update your server environment variables.",
      });
    } catch (err: unknown) {
      setWebhookResult({
        type: "error",
        message: getApiErrorMessage(err, "Failed to rotate workspace API keys."),
      });
    } finally {
      setIsRotatingKeys(false);
    }
  };

  const handleSaveWebhookUrl = async () => {
    setIsSavingUrl(true);
    setWebhookResult(null);
    try {
      const res = await apiClient.post("/webhooks/config", { webhookUrl: webhookUrl.trim() });
      if (res.data?.webhookConfig) {
        setWebhookUrl(res.data.webhookConfig.webhookUrl || "");
      }
      setWebhookResult({
        type: "success",
        message: webhookUrl.trim()
          ? "Webhook destination URL saved to workspace vault."
          : "Webhook destination cleared.",
      });
    } catch (err: unknown) {
      setWebhookResult({
        type: "error",
        message: getApiErrorMessage(err, "Failed to save webhook URL."),
      });
    } finally {
      setIsSavingUrl(false);
    }
  };

  const handleSendTestWebhook = async () => {
    setIsSendingPing(true);
    setWebhookResult(null);
    try {
      const res = await apiClient.post("/webhooks/test-ping", {
        webhookUrl: webhookUrl.trim(),
      });
      setWebhookResult({
        type: "success",
        message: res.data?.message || "Webhook delivered successfully.",
      });
    } catch (err: unknown) {
      setWebhookResult({
        type: "error",
        message: getApiErrorMessage(err, "Webhook test delivery failed."),
      });
    } finally {
      setIsSendingPing(false);
      fetchDeliveryLogs();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
          API Keys & Developer Webhooks
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Cryptographically random credentials and HMAC-SHA256 signed event streaming for workspace:{" "}
          <span className="text-blue-600 dark:text-blue-400 font-semibold">{currentTenant}</span>
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        {/* API Credentials */}
        <div className="p-4 sm:p-6 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 rounded-2xl shadow-sm space-y-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Workspace API Credentials</span>
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRotateKeys}
                disabled={isLoadingConfig || isRotatingKeys}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition flex items-center gap-1 disabled:opacity-50"
                title="Generate new cryptographic API keys"
              >
                <RefreshCw className={`w-3 h-3 ${isRotatingKeys ? "animate-spin text-blue-600" : ""}`} />
                <span>{isRotatingKeys ? "Rotating..." : "Rotate Keys"}</span>
              </button>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 font-medium shrink-0">
                ACTIVE
              </span>
            </div>
          </div>

          <div className="space-y-4 text-xs">
            {/* Live Secret Key */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center gap-2 text-slate-600 dark:text-slate-400 font-medium">
                <span>Production Secret Key:</span>
                <span className="text-[10px] text-amber-600 dark:text-amber-400 font-sans font-semibold shrink-0">
                  Server-Side Only
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-200 truncate select-all">
                  {isLoadingConfig
                    ? "Loading..."
                    : showLiveSecret
                    ? liveSecretKey
                    : "••••••••••••••••••••••••••••••••••••••••"}
                </div>
                <button
                  type="button"
                  onClick={() => setShowLiveSecret(!showLiveSecret)}
                  className="p-2 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition shrink-0"
                  title={showLiveSecret ? "Hide Key" : "Reveal Key"}
                >
                  {showLiveSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(liveSecretKey, "live")}
                  disabled={isLoadingConfig}
                  className="p-2 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition shrink-0 disabled:opacity-50"
                  title="Copy Key"
                >
                  {copiedKey === "live" ? (
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Test Publishable Key */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center gap-2 text-slate-600 dark:text-slate-400 font-medium">
                <span>Sandbox Publishable Key:</span>
                <span className="text-[10px] text-blue-600 dark:text-blue-400 font-sans font-semibold shrink-0">
                  Public Client
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-200 truncate select-all">
                  {testPubKey}
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(testPubKey, "test")}
                  disabled={isLoadingConfig}
                  className="p-2 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition shrink-0 disabled:opacity-50"
                  title="Copy Key"
                >
                  {copiedKey === "test" ? (
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="p-3 bg-slate-50 dark:bg-[#1E293B]/60 rounded-xl border border-slate-200 dark:border-slate-700/80 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
            <div className="font-semibold text-slate-700 dark:text-slate-300">Security Best Practice:</div>
            <div>
              Keys are generated with 128-bit cryptographic entropy in Redis. Rotate immediately if exposed in client logs.
            </div>
          </div>
        </div>

        {/* Real-time Webhooks Configurator */}
        <div className="p-4 sm:p-6 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 rounded-2xl shadow-sm space-y-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Send className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Event Stream Webhook</span>
            </h3>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 font-medium">
              HMAC-SHA256 SIGNED
            </span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-xs text-slate-600 dark:text-slate-400 font-medium block mb-1.5">
                Endpoint URL (HTTPS Destination — e.g. from webhook.site)
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://webhook.site/your-unique-id"
                  className="flex-1 min-w-0 bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-[#1E293B] focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                />
                <button
                  type="button"
                  onClick={handleSaveWebhookUrl}
                  disabled={isSavingUrl || isLoadingConfig}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1E293B] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  title="Save Endpoint URL"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSavingUrl ? "Saving..." : "Save"}</span>
                </button>
              </div>
            </div>

            {/* HMAC Signing Secret */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-medium">
                <span className="flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Signing Secret (X-LedgerGuard-Signature):</span>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 text-[11px] font-mono text-slate-800 dark:text-slate-200 truncate select-all">
                  {isLoadingConfig
                    ? "Loading..."
                    : showSigningSecret
                    ? signingSecret
                    : "whsec_••••••••••••••••••••••••••••••••"}
                </div>
                <button
                  type="button"
                  onClick={() => setShowSigningSecret(!showSigningSecret)}
                  className="p-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition shrink-0"
                  title={showSigningSecret ? "Hide Secret" : "Reveal Secret"}
                >
                  {showSigningSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(signingSecret, "whsec")}
                  disabled={isLoadingConfig}
                  className="p-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition shrink-0 disabled:opacity-50"
                  title="Copy Signing Secret"
                >
                  {copiedKey === "whsec" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
              <div className="font-semibold text-slate-700 dark:text-slate-300">Subscribed Events:</div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {["invoice.committed", "transaction.deduplicated", "tenant.pool_booted"].map((ev) => (
                  <span
                    key={ev}
                    className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium text-[10px] border border-slate-200 dark:border-slate-700"
                  >
                    {ev}
                  </span>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleSendTestWebhook}
              disabled={isSendingPing || isLoadingConfig}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold text-xs transition flex items-center justify-center gap-2 shadow-sm mt-3 active:scale-95"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSendingPing ? "animate-spin" : ""}`} />
              <span>{isSendingPing ? "Dispatching Live Webhook..." : "Send Real Test Ping Event"}</span>
            </button>

            {webhookResult && (
              <div
                className={`p-3 rounded-xl border flex items-start gap-2 text-xs font-medium animate-pop ${
                  webhookResult.type === "success"
                    ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                    : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                }`}
              >
                {webhookResult.type === "success" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <span className="break-words">{webhookResult.message}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Webhook Delivery Logs */}
      <div className="p-4 sm:p-6 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 rounded-2xl shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Recent Webhook Deliveries</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Automatic &amp; test deliveries for <code className="font-mono">invoice.committed</code> events (last 10).
            </p>
          </div>
          <button
            type="button"
            onClick={fetchDeliveryLogs}
            disabled={isRefreshingLogs}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingLogs ? "animate-spin text-blue-600" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        {deliveryLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-[#1E293B]/40 rounded-xl border border-dashed border-slate-200 dark:border-slate-700">
            No webhook deliveries recorded yet. Save an endpoint URL and click &ldquo;Send Real Test Ping Event&rdquo; or create a new invoice.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {deliveryLogs.map((log) => (
              <div
                key={log.id}
                className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-white dark:bg-[#0F172A] hover:bg-slate-50/80 dark:hover:bg-[#1E293B]/50 transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      log.ok
                        ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800"
                        : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800"
                    }`}
                  >
                    {log.statusCode ? `HTTP ${log.statusCode}` : "FAILED"}
                  </span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{log.event}</span>
                  <span className="text-slate-500 dark:text-slate-400 truncate max-w-[260px] sm:max-w-md" title={log.targetUrl}>
                    → {log.targetUrl}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  <span className="font-medium">{log.latencyMs}ms</span>
                  <span>{new Date(log.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
