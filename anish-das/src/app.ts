import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import { tenantContextMiddleware } from "./middleware/tenantContext.js";
import { jwtTenantAuthMiddleware, jwtUserAuthMiddleware, requireWriteRoleMiddleware } from "./middleware/jwtTenantAuth.js";
import { cryptoVerifierMiddleware, CryptoVerifiedRequest } from "./middleware/cryptoVerifier.js";
import { createRateLimiter } from "./middleware/rateLimiter.js";
import { getErrorMessage } from "./utils/errors.js";
import { authRouter } from "./routes/auth.routes.js";
import { tenantsRouter } from "./routes/tenants.routes.js";
import { billingRouter } from "./routes/billing.routes.js";
import { analyticsRouter } from "./routes/analytics.routes.js";
import { healthRouter } from "./routes/health.routes.js";
import { webhooksRouter } from "./routes/webhooks.routes.js";

export const app = express();

const defaultAllowedOrigins = [
  "https://ledgerguard-app.pages.dev",
  "https://ledgerguard-6mx.pages.dev",
  "http://localhost:5173",
  "http://localhost:4173",
];
const envOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const allowedOrigins = envOrigins.length > 0 ? envOrigins : defaultAllowedOrigins;

app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || origin.endsWith(".pages.dev")) {
        return callback(null, true);
      }
      return callback(new Error("Origin not allowed by LedgerGuard CORS policy"));
    },
    exposedHeaders: ["X-Request-ID", "X-Tenant-ID", "X-Crypto-Verified"],
  })
);
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as CryptoVerifiedRequest).rawBody = buf.toString("utf8");
    },
  })
);

// Set up tenant context propagation across all routes
app.use(tenantContextMiddleware);

const billingJwtGuard = (req: Request, res: Response, next: NextFunction) => {
  // Public buyer QR invoice verification endpoint remains unauthenticated
  if (req.path.startsWith("/public")) {
    return next();
  }
  return jwtTenantAuthMiddleware(req, res, next);
};

const authRateLimiter = createRateLimiter({
  prefix: "auth",
  maxRequests: 30,
  windowSeconds: 60,
});

const publicRateLimiter = createRateLimiter({
  prefix: "public",
  maxRequests: 60,
  windowSeconds: 60,
});

// Route mounts with JWT Tenant Auth, RBAC, Rate Limiting & Zero-Knowledge RSA Signature guards (supports both /api/v1 and root prefixes)
app.use("/api/v1/auth", authRateLimiter, authRouter);
app.use("/auth", authRateLimiter, authRouter);

app.use("/api/v1/tenants", jwtUserAuthMiddleware, requireWriteRoleMiddleware, tenantsRouter);
app.use("/tenants", jwtUserAuthMiddleware, requireWriteRoleMiddleware, tenantsRouter);

app.use("/api/v1/billing/public", publicRateLimiter);
app.use("/billing/public", publicRateLimiter);
app.use("/api/v1/billing", billingJwtGuard, requireWriteRoleMiddleware, cryptoVerifierMiddleware, billingRouter);
app.use("/billing", billingJwtGuard, requireWriteRoleMiddleware, cryptoVerifierMiddleware, billingRouter);

app.use("/api/v1/analytics", jwtUserAuthMiddleware, analyticsRouter);
app.use("/analytics", jwtUserAuthMiddleware, analyticsRouter);

app.use("/api/v1/webhooks", jwtTenantAuthMiddleware, requireWriteRoleMiddleware, webhooksRouter);
app.use("/webhooks", jwtTenantAuthMiddleware, requireWriteRoleMiddleware, webhooksRouter);

app.use("/health", healthRouter);
app.use("/api/v1/health", healthRouter);
app.use("/ping", healthRouter);
app.use("/api/v1/ping", healthRouter);

app.use((req, res) => {
  res.status(404).json({ error: "NOT_FOUND", path: req.path });
});

// Global JSON Error Handler (prevents raw HTML stack traces on malformed JSON, CORS, or unexpected errors)
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const errObj = err as { type?: string; status?: number; message?: string };
  if (errObj?.type === "entity.parse.failed" || errObj instanceof SyntaxError) {
    return res.status(400).json({
      error: "INVALID_JSON_PAYLOAD",
      message: "Malformed JSON request body.",
    });
  }

  if (errObj?.message?.includes("CORS policy")) {
    return res.status(403).json({
      error: "CORS_FORBIDDEN",
      message: errObj.message,
    });
  }

  const status = typeof errObj?.status === "number" && errObj.status >= 400 ? errObj.status : 500;
  return res.status(status).json({
    error: status === 500 ? "INTERNAL_SERVER_ERROR" : "REQUEST_ERROR",
    message: getErrorMessage(err),
  });
});
