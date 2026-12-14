import { Request, Response, NextFunction } from "express";
import { redis } from "../config/db.js";

/**
 * Sliding-window Redis rate limiter for sensitive auth and verification routes.
 * Fails open if Redis is momentarily unreachable so legitimate users aren't blocked.
 */
export function createRateLimiter(options: {
  prefix: string;
  maxRequests: number;
  windowSeconds: number;
}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const clientIp =
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
      req.ip ||
      "unknown";
    const key = `ratelimit:${options.prefix}:${clientIp}`;

    try {
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, options.windowSeconds);
      }

      if (count > options.maxRequests) {
        return res.status(429).json({
          error: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests from this IP. Please wait a moment and try again.",
          retryAfterSeconds: options.windowSeconds,
        });
      }
    } catch {
      // Fail open on transient Redis errors
    }

    return next();
  };
}
