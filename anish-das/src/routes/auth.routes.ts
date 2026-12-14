import { Router, Request, Response } from "express";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import {
  initMasterDb,
  TenantMasterModel,
  UserMasterModel,
  getTenantDb,
  closeAndRemoveTenantDb,
  redis,
} from "../config/db.js";
import { getOptionalEnv, getRequiredEnv } from "../config/env.js";
import { hashWorkspacePassword, verifyWorkspacePassword } from "../utils/cryptoPassword.js";
import { DEFAULT_HOME_STATE, normalizeHomeState } from "../utils/indianGstStates.js";
import { jwtUserAuthMiddleware } from "../middleware/jwtTenantAuth.js";
import { getTenantContext } from "../middleware/tenantContext.js";
import { getErrorMessage } from "../utils/errors.js";
import { sendVerificationOtpEmail, sendPasswordResetOtpEmail, sendOrgDeleteOtpEmail } from "../utils/mailer.js";
import { ITenantMaster } from "../types/models.js";

export const authRouter = Router();

function slugifyIdentifier(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

interface StoredOtpRecord {
  otpHash: string;
  attempts: number;
}

// B2B Organization + Owner Registration with Email OTP Verification
authRouter.post("/register", async (req: Request, res: Response) => {
  const { name, email, password, organizationName, homeState } = req.body as {
    name?: string;
    email?: string;
    password?: string;
    organizationName?: string;
    homeState?: string;
  };

  if (!name?.trim() || !email?.trim() || !password || !organizationName?.trim()) {
    return res.status(400).json({
      error: "ALL_FIELDS_REQUIRED",
      message: "Full Name, Work Email, Password, and Organization Name are required.",
    });
  }

  if (password.length < 6) {
    return res.status(400).json({
      error: "PASSWORD_TOO_SHORT",
      message: "Password must be at least 6 characters long.",
    });
  }

  const cleanEmail = email.toLowerCase().trim();
  const cleanOrgName = organizationName.trim();
  const baseSlug = slugifyIdentifier(cleanOrgName) || `org_${Date.now().toString(36)}`;
  const resolvedHomeState = normalizeHomeState(homeState || DEFAULT_HOME_STATE);

  try {
    await initMasterDb();
    const existingUser = await UserMasterModel.findOne({ email: cleanEmail });

    if (existingUser && existingUser.emailVerified) {
      return res.status(409).json({
        error: "EMAIL_ALREADY_REGISTERED",
        message: "An account with this work email is already verified. Please sign in instead.",
      });
    }

    const organizationId = existingUser?.organizationId || `org_${baseSlug}_${crypto.randomBytes(2).toString("hex")}`;
    const passwordHash = hashWorkspacePassword(password);

    if (existingUser) {
      existingUser.name = name.trim();
      existingUser.passwordHash = passwordHash;
      existingUser.organizationName = cleanOrgName;
      existingUser.homeState = resolvedHomeState;
      await existingUser.save();
    } else {
      await UserMasterModel.create({
        email: cleanEmail,
        name: name.trim(),
        passwordHash,
        organizationId,
        organizationName: cleanOrgName,
        homeState: resolvedHomeState,
        role: "OWNER",
        emailVerified: false,
      });
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpRecord: StoredOtpRecord = {
      otpHash: hashWorkspacePassword(otp),
      attempts: 0,
    };
    await redis.set(`auth:verify:otp:${cleanEmail}`, otpRecord, { ex: 600 });

    const mailResult = await sendVerificationOtpEmail({
      toEmail: cleanEmail,
      name: name.trim(),
      organizationName: cleanOrgName,
      otp,
    });

    if (!mailResult.sent) {
      return res.status(503).json({
        error: "SMTP_NOT_CONFIGURED",
        message: "Email service (SMTP_USER / SMTP_PASS) is not configured on this server. Please configure SMTP environment variables.",
      });
    }

    return res.status(201).json({
      success: true,
      requiresVerification: true,
      email: cleanEmail,
      organizationId,
      mailProvider: mailResult.provider,
      message: `Verification code sent to ${cleanEmail}. Please enter the 6-digit OTP to activate your organization.`,
    });
  } catch (err: unknown) {
    const message = getErrorMessage(err);
    console.error("Registration error:", message);
    return res.status(500).json({ error: "REGISTRATION_FAILED", message });
  }
});

// Resend 6-digit Email Verification OTP
authRouter.post("/resend-otp", async (req: Request, res: Response) => {
  const { email } = req.body as { email?: string };
  if (!email?.trim()) {
    return res.status(400).json({ error: "EMAIL_REQUIRED", message: "Email is required." });
  }

  const cleanEmail = email.toLowerCase().trim();
  try {
    await initMasterDb();
    const user = await UserMasterModel.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(404).json({ error: "USER_NOT_FOUND", message: "No registration found for this email." });
    }
    if (user.emailVerified) {
      return res.status(400).json({ error: "ALREADY_VERIFIED", message: "This email is already verified. Please sign in." });
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpRecord: StoredOtpRecord = {
      otpHash: hashWorkspacePassword(otp),
      attempts: 0,
    };
    await redis.set(`auth:verify:otp:${cleanEmail}`, otpRecord, { ex: 600 });

    const mailResult = await sendVerificationOtpEmail({
      toEmail: cleanEmail,
      name: user.name,
      organizationName: user.organizationName,
      otp,
    });

    if (!mailResult.sent) {
      return res.status(503).json({
        error: "SMTP_NOT_CONFIGURED",
        message: "Email service (SMTP_USER / SMTP_PASS) is not configured on this server.",
      });
    }

    return res.json({
      success: true,
      message: `A fresh 6-digit verification code has been sent to ${cleanEmail}.`,
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "RESEND_FAILED", message: getErrorMessage(err) });
  }
});

// Verify 6-digit OTP, activate account, auto-provision initial isolated tenant, and sign in
authRouter.post("/verify-email", async (req: Request, res: Response) => {
  const { email, otp } = req.body as { email?: string; otp?: string };
  if (!email?.trim() || !otp?.trim()) {
    return res.status(400).json({ error: "OTP_REQUIRED", message: "Email and 6-digit OTP are required." });
  }

  const cleanEmail = email.toLowerCase().trim();
  const cleanOtp = otp.trim();
  const otpKey = `auth:verify:otp:${cleanEmail}`;

  try {
    await initMasterDb();
    const user = await UserMasterModel.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(404).json({ error: "USER_NOT_FOUND", message: "No registration found for this email." });
    }

    const stored = await redis.get<StoredOtpRecord | string>(otpKey);
    const otpRecord: StoredOtpRecord | null =
      typeof stored === "string" ? (JSON.parse(stored) as StoredOtpRecord) : stored;

    if (!otpRecord || !otpRecord.otpHash) {
      return res.status(400).json({
        error: "OTP_EXPIRED",
        message: "Verification code expired or not found. Please click Resend Code.",
      });
    }

    if (otpRecord.attempts >= 5) {
      await redis.del(otpKey);
      return res.status(429).json({
        error: "OTP_ATTEMPTS_EXCEEDED",
        message: "Too many incorrect OTP attempts. Please request a new code.",
      });
    }

    const isOtpValid = verifyWorkspacePassword(cleanOtp, otpRecord.otpHash);
    if (!isOtpValid) {
      otpRecord.attempts += 1;
      await redis.set(otpKey, otpRecord, { ex: 600 });
      return res.status(401).json({
        error: "INVALID_OTP",
        message: `Incorrect verification code. ${5 - otpRecord.attempts} attempt(s) remaining.`,
      });
    }

    await redis.del(otpKey);
    user.emailVerified = true;
    await user.save();

    // Auto-provision the organization's initial isolated tenant workspace if none exists
    let orgTenants = await TenantMasterModel.find({
      organizationId: user.organizationId,
      status: "ACTIVE",
    }).lean();

    if (orgTenants.length === 0) {
      const slugBase = slugifyIdentifier(user.organizationName) || "workspace";
      const candidateId = `${slugBase}_${crypto.randomBytes(2).toString("hex")}`;
      const dbName = `ledgerguard_tenant_${candidateId}`;
      const resolvedHomeState = normalizeHomeState(user.homeState || DEFAULT_HOME_STATE);

      const createdTenant = await TenantMasterModel.create({
        tenantId: candidateId,
        name: user.organizationName,
        organizationId: user.organizationId,
        subdomain: `${candidateId}.ledgerguard.io`,
        databaseName: dbName,
        tier: "ENTERPRISE",
        status: "ACTIVE",
        homeState: resolvedHomeState,
      });

      await getTenantDb(candidateId);
      orgTenants = [createdTenant.toObject()];
    }

    const primaryTenant = orgTenants[0];
    const jwtSecret = getRequiredEnv("JWT_SECRET");
    const token = jwt.sign(
      {
        sub: String(user._id),
        email: user.email,
        tenantId: primaryTenant.tenantId,
        organizationId: user.organizationId,
        role: user.role,
      },
      jwtSecret,
      { expiresIn: "8h" }
    );

    return res.json({
      success: true,
      message: "Email verified and organization workspace provisioned!",
      token,
      activeWorkspace: {
        ...primaryTenant,
        homeState: normalizeHomeState(primaryTenant.homeState),
        isPasswordProtected: Boolean(primaryTenant.passwordHash),
        passwordHash: undefined,
      },
      user: {
        email: user.email,
        name: user.name,
        tenantId: primaryTenant.tenantId,
        organizationId: user.organizationId,
        organizationName: user.organizationName,
        role: user.role,
      },
    });
  } catch (err: unknown) {
    const message = getErrorMessage(err);
    console.error("Verify email error:", message);
    return res.status(500).json({ error: "VERIFICATION_FAILED", message });
  }
});

// Request 6-digit Email OTP for Password Reset
authRouter.post("/forgot-password-otp", async (req: Request, res: Response) => {
  const { email } = req.body as { email?: string };
  if (!email?.trim()) {
    return res.status(400).json({ error: "EMAIL_REQUIRED", message: "Work email is required." });
  }

  const cleanEmail = email.toLowerCase().trim();
  try {
    await initMasterDb();
    const user = await UserMasterModel.findOne({ email: cleanEmail });
    const legacyPwd = !user ? await redis.get<string>(`auth:user:password:${cleanEmail}`) : null;
    const isDefaultAdmin = !user && !legacyPwd && cleanEmail === "admin@acme.com";

    if (!user && !legacyPwd && !isDefaultAdmin) {
      return res.status(404).json({
        error: "USER_NOT_FOUND",
        message: "No account found with this email address.",
      });
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpRecord: StoredOtpRecord = {
      otpHash: hashWorkspacePassword(otp),
      attempts: 0,
    };
    await redis.set(`auth:reset:otp:${cleanEmail}`, otpRecord, { ex: 600 });

    const mailResult = await sendPasswordResetOtpEmail({
      toEmail: cleanEmail,
      name: user?.name || "Organization Admin",
      otp,
    });

    if (!mailResult.sent) {
      return res.status(503).json({
        error: "SMTP_NOT_CONFIGURED",
        message: "Email service (SMTP_USER / SMTP_PASS) is not configured on this server.",
      });
    }

    return res.json({
      success: true,
      message: `Password reset OTP sent to ${cleanEmail}. It expires in 10 minutes.`,
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "RESET_OTP_FAILED", message: getErrorMessage(err) });
  }
});

// Verify Email OTP & Reset Password
authRouter.post("/reset-password-otp", async (req: Request, res: Response) => {
  const { email, otp, newPassword, confirmPassword } = req.body as {
    email?: string;
    otp?: string;
    newPassword?: string;
    confirmPassword?: string;
  };

  if (!email?.trim() || !otp?.trim() || !newPassword || !confirmPassword) {
    return res.status(400).json({
      error: "ALL_FIELDS_REQUIRED",
      message: "Email, 6-digit OTP, New Password, and Confirm Password are all required.",
    });
  }

  if (newPassword !== confirmPassword) {
    return res.status(400).json({
      error: "PASSWORD_MISMATCH",
      message: "New password and Confirm password do not match.",
    });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({
      error: "PASSWORD_TOO_SHORT",
      message: "New password must be at least 6 characters long.",
    });
  }

  const cleanEmail = email.toLowerCase().trim();
  const otpKey = `auth:reset:otp:${cleanEmail}`;

  try {
    await initMasterDb();
    const stored = await redis.get<StoredOtpRecord | string>(otpKey);
    const otpRecord: StoredOtpRecord | null =
      typeof stored === "string" ? (JSON.parse(stored) as StoredOtpRecord) : stored;

    if (!otpRecord || !otpRecord.otpHash) {
      return res.status(400).json({
        error: "OTP_EXPIRED",
        message: "Password reset OTP expired or not found. Please request a new code.",
      });
    }

    if (otpRecord.attempts >= 5) {
      await redis.del(otpKey);
      return res.status(429).json({
        error: "OTP_ATTEMPTS_EXCEEDED",
        message: "Too many incorrect OTP attempts. Please request a new reset code.",
      });
    }

    const isOtpValid = verifyWorkspacePassword(otp.trim(), otpRecord.otpHash);
    if (!isOtpValid) {
      otpRecord.attempts += 1;
      await redis.set(otpKey, otpRecord, { ex: 600 });
      return res.status(401).json({
        error: "INVALID_OTP",
        message: `Incorrect OTP. ${5 - otpRecord.attempts} attempt(s) remaining.`,
      });
    }

    await redis.del(otpKey);
    const newHash = hashWorkspacePassword(newPassword);

    const user = await UserMasterModel.findOne({ email: cleanEmail });
    if (user) {
      user.passwordHash = newHash;
      user.emailVerified = true;
      await user.save();
    } else {
      await redis.set(`auth:user:password:${cleanEmail}`, newHash);
    }

    return res.json({
      success: true,
      message: "Password reset successfully via Email OTP! You can now sign in with your new password.",
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "RESET_FAILED", message: getErrorMessage(err) });
  }
});

// Password Reset Endpoint (via Current Password)
authRouter.post("/reset-password", async (req: Request, res: Response) => {
  const { email, currentPassword, newPassword, confirmPassword } = req.body;

  if (!email || !currentPassword || !newPassword || !confirmPassword) {
    return res.status(400).json({
      error: "ALL_FIELDS_REQUIRED",
      message: "Email, Current Password, New Password, and Confirm Password are all required.",
    });
  }

  if (newPassword !== confirmPassword) {
    return res.status(400).json({
      error: "PASSWORD_MISMATCH",
      message: "New password and Confirm password do not match.",
    });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({
      error: "PASSWORD_TOO_SHORT",
      message: "New password must be at least 6 characters long.",
    });
  }

  try {
    await initMasterDb();
    const cleanEmail = email.toLowerCase().trim();
    const registeredUser = await UserMasterModel.findOne({ email: cleanEmail });

    if (registeredUser) {
      const isCurrentValid = verifyWorkspacePassword(currentPassword, registeredUser.passwordHash);
      if (!isCurrentValid) {
        return res.status(401).json({
          error: "INVALID_CURRENT_PASSWORD",
          message: "Current password is incorrect. Please verify your existing password.",
        });
      }

      if (newPassword === currentPassword) {
        return res.status(400).json({
          error: "SAME_PASSWORD",
          message: "New password cannot be identical to current password.",
        });
      }

      registeredUser.passwordHash = hashWorkspacePassword(newPassword);
      await registeredUser.save();

      return res.json({
        success: true,
        message: "Password reset successfully! You can now sign in with your new password.",
      });
    }

    const userPwdKey = `auth:user:password:${cleanEmail}`;
    const storedPassword = (await redis.get<string>(userPwdKey)) || getOptionalEnv("DEFAULT_ADMIN_PASSWORD");

    const isCurrentValid =
      storedPassword &&
      (storedPassword.includes(":")
        ? verifyWorkspacePassword(currentPassword, storedPassword)
        : currentPassword === storedPassword);

    if (!isCurrentValid) {
      return res.status(401).json({
        error: "INVALID_CURRENT_PASSWORD",
        message: "Current password is incorrect. Please verify your existing password.",
      });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({
        error: "SAME_PASSWORD",
        message: "New password cannot be identical to current password.",
      });
    }

    // Persist PBKDF2 hashed password into distributed Redis
    await redis.set(userPwdKey, hashWorkspacePassword(newPassword));

    return res.json({
      success: true,
      message: "Password reset successfully! You can now sign in with your new password.",
    });
  } catch (err: unknown) {
    const message = getErrorMessage(err);
    console.error("Password reset error:", message);
    return res.status(500).json({ error: "RESET_FAILED", message });
  }
});

authRouter.post("/login", async (req: Request, res: Response) => {
  const { email, password, tenantId, workspacePassword, organizationId } = req.body;

  if (!email || !password) {
    return res.status(400).json({
      error: "CREDENTIALS_REQUIRED",
      message: "Both email and password are required.",
    });
  }

  const cleanEmail = email.toLowerCase().trim();

  try {
    const jwtSecret = getRequiredEnv("JWT_SECRET");
    await initMasterDb();

    const registeredUser = await UserMasterModel.findOne({ email: cleanEmail });
    let userName = "TeamNova Admin";
    let userOrgId: string | null = null;
    let userRole: "OWNER" | "ADMIN" | "FINANCE_OPERATOR" | "AUDITOR" = "ADMIN";
    let userSub = `user_${Date.now()}`;

    if (registeredUser) {
      const isValidUserPwd = verifyWorkspacePassword(password, registeredUser.passwordHash);
      if (!isValidUserPwd) {
        return res.status(401).json({
          error: "INVALID_CREDENTIALS",
          message: "Invalid email or password. Please verify credentials.",
        });
      }

      if (!registeredUser.emailVerified) {
        return res.status(403).json({
          error: "EMAIL_NOT_VERIFIED",
          requiresVerification: true,
          email: registeredUser.email,
          message: "Your email is not verified yet. Please enter the 6-digit verification code sent to your inbox.",
        });
      }

      userName = registeredUser.name;
      userOrgId = registeredUser.organizationId;
      userRole = registeredUser.role;
      userSub = String(registeredUser._id);
    } else {
      // Legacy demo / admin account fallback (e.g. admin@acme.com)
      const userPwdKey = `auth:user:password:${cleanEmail}`;
      const storedPassword = (await redis.get<string>(userPwdKey)) || getOptionalEnv("DEFAULT_ADMIN_PASSWORD");
      const isPasswordValid =
        storedPassword &&
        (storedPassword.includes(":")
          ? verifyWorkspacePassword(password, storedPassword)
          : password === storedPassword);

      if (!isPasswordValid) {
        return res.status(401).json({
          error: "INVALID_CREDENTIALS",
          message: "Invalid email or password. Please verify credentials.",
        });
      }
    }

    // Scope tenants strictly to the authenticated user's organization
    const allTenants = userOrgId
      ? await TenantMasterModel.find({ status: "ACTIVE", organizationId: userOrgId })
          .sort({ createdAt: 1 })
          .lean()
      : await TenantMasterModel.find({
          status: "ACTIVE",
          $or: [{ organizationId: "org_acme_corp" }, { organizationId: { $exists: false } }],
        })
          .sort({ createdAt: 1 })
          .lean();

    // 1. If tenantId is explicitly provided (direct login or workspace chosen)
    if (tenantId) {
      const normalizedReqTenant = String(tenantId).toLowerCase().trim();
      const matchedTenant = allTenants.find((t) => t.tenantId === normalizedReqTenant);
      const selectedTenant: Pick<
        ITenantMaster,
        "tenantId" | "name" | "tier" | "passwordHash" | "homeState"
      > = matchedTenant || {
        tenantId: normalizedReqTenant,
        name: String(tenantId),
        tier: "ENTERPRISE",
        passwordHash: null,
        homeState: undefined,
      };

      // Check if selected workspace is password-protected
      if (selectedTenant.passwordHash) {
        if (!workspacePassword) {
          return res.status(401).json({
            error: "WORKSPACE_PASSWORD_REQUIRED",
            message: `Workspace '${selectedTenant.name}' is password-protected. Please enter the workspace security password.`,
            isPasswordProtected: true,
            tenantId: selectedTenant.tenantId,
          });
        }

        const isValid = verifyWorkspacePassword(workspacePassword, selectedTenant.passwordHash);
        if (!isValid) {
          return res.status(401).json({
            error: "INVALID_WORKSPACE_PASSWORD",
            message: "Incorrect workspace password. Please try again.",
            isPasswordProtected: true,
            tenantId: selectedTenant.tenantId,
          });
        }
      }

      const org = userOrgId || organizationId || `org_${selectedTenant.tenantId}`;
      const token = jwt.sign(
        {
          sub: userSub,
          email: cleanEmail,
          tenantId: selectedTenant.tenantId,
          organizationId: org,
          role: userRole,
        },
        jwtSecret,
        { expiresIn: "8h" }
      );

      const sanitizedWorkspace = {
        ...selectedTenant,
        homeState: normalizeHomeState(selectedTenant.homeState),
        isPasswordProtected: Boolean(selectedTenant.passwordHash),
        passwordHash: undefined,
      };

      return res.json({
        message: "Authentication successful",
        token,
        activeWorkspace: sanitizedWorkspace,
        user: {
          email: cleanEmail,
          name: userName,
          tenantId: selectedTenant.tenantId,
          organizationId: org,
          role: userRole,
        },
      });
    }

    // 2. If no tenantId provided, check available workspaces
    if (allTenants.length === 0) {
      // Case C: User has 0 workspaces -> Prompt to create workspace with short-lived onboarding token
      const sessionToken = jwt.sign(
        {
          sub: userSub,
          email: cleanEmail,
          tenantId: "*",
          organizationId: userOrgId || "org_onboarding",
          role: userRole,
          scope: "WORKSPACE_ONBOARDING",
        },
        jwtSecret,
        { expiresIn: "15m" }
      );
      return res.json({
        requiresCreation: true,
        sessionToken,
        user: { email: cleanEmail, name: userName },
        message: "No workspace found. Please set up your first workspace.",
      });
    }

    // Case B: Exactly 1 workspace and NOT password protected -> Directly log in
    if (allTenants.length === 1 && !allTenants[0].passwordHash) {
      const singleTenant = allTenants[0];
      const org = userOrgId || `org_${singleTenant.tenantId}`;
      const token = jwt.sign(
        {
          sub: userSub,
          email: cleanEmail,
          tenantId: singleTenant.tenantId,
          organizationId: org,
          role: userRole,
        },
        jwtSecret,
        { expiresIn: "8h" }
      );

      return res.json({
        message: "Authentication successful",
        token,
        activeWorkspace: {
          ...singleTenant,
          homeState: normalizeHomeState(singleTenant.homeState),
          isPasswordProtected: false,
          passwordHash: undefined,
        },
        user: {
          email: cleanEmail,
          name: userName,
          tenantId: singleTenant.tenantId,
          organizationId: org,
          role: userRole,
        },
      });
    }

    // Case A: Workspaces available -> User selection with locked status
    const sanitizedWorkspaces = allTenants.map((t) => ({
      ...t,
      homeState: normalizeHomeState(t.homeState),
      isPasswordProtected: Boolean(t.passwordHash),
      passwordHash: undefined,
    }));

    const sessionToken = jwt.sign(
      {
        sub: `user_${Date.now()}`,
        email,
        tenantId: "*",
        organizationId: "org_onboarding",
        role: "ADMIN",
        scope: "WORKSPACE_ONBOARDING",
      },
      jwtSecret,
      { expiresIn: "15m" }
    );

    return res.json({
      requiresSelection: true,
      sessionToken,
      availableWorkspaces: sanitizedWorkspaces,
      user: { email, name: "TeamNova Admin" },
      message: "Multiple workspaces available. Please select which workspace to launch.",
    });
  } catch (err: unknown) {
    const message = getErrorMessage(err);
    console.error("Login routing error:", message);
    return res.status(500).json({ error: "AUTH_ERROR", message });
  }
});

// Switch active workspace and issue a fresh tenant-scoped JWT
authRouter.post("/switch-workspace", jwtUserAuthMiddleware, async (req: Request, res: Response) => {
  const { tenantId, workspacePassword, organizationId } = req.body;

  if (!tenantId || typeof tenantId !== "string") {
    return res.status(400).json({
      error: "TENANT_ID_REQUIRED",
      message: "Target tenantId is required to switch workspaces.",
    });
  }

  const cleanTenantId = tenantId.toLowerCase().trim();

  try {
    const jwtSecret = getRequiredEnv("JWT_SECRET");
    await initMasterDb();
    const targetTenant = await TenantMasterModel.findOne({ tenantId: cleanTenantId }).lean();

    if (!targetTenant) {
      return res.status(404).json({
        error: "TENANT_NOT_FOUND",
        message: `Workspace '${cleanTenantId}' not found.`,
      });
    }

    if (targetTenant.passwordHash) {
      if (!workspacePassword) {
        return res.status(401).json({
          error: "WORKSPACE_PASSWORD_REQUIRED",
          message: `Workspace '${targetTenant.name}' is password-protected. Please enter the workspace password.`,
          isPasswordProtected: true,
          tenantId: cleanTenantId,
        });
      }

      const isValid = verifyWorkspacePassword(String(workspacePassword), targetTenant.passwordHash);
      if (!isValid) {
        return res.status(401).json({
          error: "INVALID_WORKSPACE_PASSWORD",
          message: "Incorrect workspace password. Access denied.",
          isPasswordProtected: true,
          tenantId: cleanTenantId,
        });
      }
    }

    const ctx = getTenantContext();
    const email = ctx.userEmail || "admin@acme.com";
    const registeredUser = await UserMasterModel.findOne({ email: email.toLowerCase().trim() }).lean();
    const org =
      registeredUser?.organizationId ||
      (ctx.organizationId && ctx.organizationId !== "org_onboarding" ? ctx.organizationId : undefined) ||
      targetTenant.organizationId ||
      organizationId ||
      `org_${cleanTenantId}`;
    const sub = ctx.userId || (registeredUser ? String(registeredUser._id) : `user_${Date.now()}`);
    const role =
      (registeredUser?.role as "OWNER" | "ADMIN" | "FINANCE_OPERATOR" | "AUDITOR") ||
      (ctx.role as "OWNER" | "ADMIN" | "FINANCE_OPERATOR" | "AUDITOR") ||
      "ADMIN";
    const displayName = registeredUser?.name || "TeamNova Admin";

    const token = jwt.sign(
      {
        sub,
        email,
        tenantId: cleanTenantId,
        organizationId: org,
        role,
      },
      jwtSecret,
      { expiresIn: "8h" }
    );

    return res.json({
      success: true,
      message: `Switched active JWT scope to workspace '${cleanTenantId}'.`,
      token,
      activeWorkspace: {
        ...targetTenant,
        homeState: normalizeHomeState(targetTenant.homeState),
        isPasswordProtected: Boolean(targetTenant.passwordHash),
        passwordHash: undefined,
      },
      user: {
        email,
        name: displayName,
        tenantId: cleanTenantId,
        organizationId: org,
        role,
      },
    });
  } catch (err: unknown) {
    const message = getErrorMessage(err);
    console.error("Workspace switch error:", message);
    return res.status(500).json({ error: "WORKSPACE_SWITCH_FAILED", message });
  }
});

// Get Organization Account Profile
authRouter.get("/organization", jwtUserAuthMiddleware, async (_req: Request, res: Response) => {
  const ctx = getTenantContext();
  const cleanEmail = (ctx.userEmail || "").toLowerCase().trim();

  try {
    await initMasterDb();
    const user = await UserMasterModel.findOne({ email: cleanEmail }).lean();

    if (!user) {
      return res.json({
        isDemoAccount: true,
        email: cleanEmail || "admin@acme.com",
        ownerName: "TeamNova Admin",
        organizationId: ctx.organizationId || "org_acme_corp",
        organizationName: "Acme Corporation (Demo)",
        role: ctx.role || "ADMIN",
        emailVerified: true,
        maxWorkspaces: 5,
      });
    }

    return res.json({
      isDemoAccount: false,
      email: user.email,
      ownerName: user.name,
      organizationId: user.organizationId,
      organizationName: user.organizationName,
      homeState: normalizeHomeState(user.homeState),
      role: user.role,
      emailVerified: user.emailVerified,
      maxWorkspaces: 5,
      createdAt: user.createdAt,
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "ORG_PROFILE_FAILED", message: getErrorMessage(err) });
  }
});

// Update Organization / Owner Profile Name
authRouter.put("/organization", jwtUserAuthMiddleware, async (req: Request, res: Response) => {
  const ctx = getTenantContext();
  const cleanEmail = (ctx.userEmail || "").toLowerCase().trim();
  const { organizationName, ownerName } = req.body as {
    organizationName?: string;
    ownerName?: string;
  };

  if (!organizationName?.trim() && !ownerName?.trim()) {
    return res.status(400).json({
      error: "NO_CHANGES",
      message: "Provide organizationName or ownerName to update.",
    });
  }

  try {
    await initMasterDb();
    const user = await UserMasterModel.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(403).json({
        error: "DEMO_ACCOUNT_READONLY",
        message: "Demo account profile cannot be modified. Register a B2B organization to customize settings.",
      });
    }

    if (organizationName?.trim()) user.organizationName = organizationName.trim();
    if (ownerName?.trim()) user.name = ownerName.trim();
    await user.save();

    return res.json({
      success: true,
      message: "Organization profile updated successfully.",
      organizationName: user.organizationName,
      ownerName: user.name,
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "ORG_UPDATE_FAILED", message: getErrorMessage(err) });
  }
});

// Request 6-digit Email OTP before Permanently Deleting Organization Account
authRouter.post("/organization/request-delete-otp", jwtUserAuthMiddleware, async (_req: Request, res: Response) => {
  const ctx = getTenantContext();
  const cleanEmail = (ctx.userEmail || "").toLowerCase().trim();

  try {
    await initMasterDb();
    const user = await UserMasterModel.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(403).json({
        error: "DEMO_ACCOUNT_PROTECTED",
        message: "The built-in demo account cannot be deleted.",
      });
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpRecord: StoredOtpRecord = {
      otpHash: hashWorkspacePassword(otp),
      attempts: 0,
    };
    await redis.set(`auth:delete-org:otp:${cleanEmail}`, otpRecord, { ex: 600 });

    const mailResult = await sendOrgDeleteOtpEmail({
      toEmail: cleanEmail,
      name: user.name,
      organizationName: user.organizationName,
      otp,
    });

    if (!mailResult.sent) {
      return res.status(503).json({
        error: "SMTP_NOT_CONFIGURED",
        message: "Email service is not configured on this server.",
      });
    }

    return res.json({
      success: true,
      message: `6-digit account deletion OTP sent to ${cleanEmail}. It expires in 10 minutes.`,
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "DELETE_OTP_FAILED", message: getErrorMessage(err) });
  }
});

// Permanently Delete Organization Account + All Its Isolated Tenant Databases (Requires OTP + Password + DELETE)
authRouter.delete("/organization", jwtUserAuthMiddleware, async (req: Request, res: Response) => {
  const ctx = getTenantContext();
  const cleanEmail = (ctx.userEmail || "").toLowerCase().trim();
  const { password, confirmationText, otp } = req.body as {
    password?: string;
    confirmationText?: string;
    otp?: string;
  };

  if (!password) {
    return res.status(400).json({ error: "PASSWORD_REQUIRED", message: "Account password is required to delete your organization." });
  }

  if (!otp?.trim() || otp.trim().length < 6) {
    return res.status(400).json({ error: "OTP_REQUIRED", message: "6-digit Email OTP is required to delete your organization." });
  }

  if ((confirmationText || "").trim().toUpperCase() !== "DELETE") {
    return res.status(400).json({
      error: "CONFIRMATION_REQUIRED",
      message: "Please type DELETE to confirm permanent organization deletion.",
    });
  }

  try {
    await initMasterDb();
    const user = await UserMasterModel.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(403).json({
        error: "DEMO_ACCOUNT_PROTECTED",
        message: "The built-in demo account cannot be deleted.",
      });
    }

    const isPasswordValid = verifyWorkspacePassword(password, user.passwordHash);
    if (!isPasswordValid) {
      return res.status(401).json({
        error: "INVALID_PASSWORD",
        message: "Incorrect account password. Organization deletion aborted.",
      });
    }

    // Verify 6-digit Deletion OTP
    const otpKey = `auth:delete-org:otp:${cleanEmail}`;
    const stored = await redis.get<StoredOtpRecord | string>(otpKey);
    const otpRecord: StoredOtpRecord | null =
      typeof stored === "string" ? (JSON.parse(stored) as StoredOtpRecord) : stored;

    if (!otpRecord || !otpRecord.otpHash) {
      return res.status(400).json({
        error: "OTP_EXPIRED",
        message: "Deletion OTP expired or not requested. Please click 'Send Deletion OTP' first.",
      });
    }

    if (otpRecord.attempts >= 5) {
      await redis.del(otpKey);
      return res.status(429).json({
        error: "OTP_ATTEMPTS_EXCEEDED",
        message: "Too many incorrect OTP attempts. Please request a new deletion OTP.",
      });
    }

    const isOtpValid = verifyWorkspacePassword(otp.trim(), otpRecord.otpHash);
    if (!isOtpValid) {
      otpRecord.attempts += 1;
      await redis.set(otpKey, otpRecord, { ex: 600 });
      return res.status(401).json({
        error: "INVALID_OTP",
        message: `Incorrect deletion OTP. ${5 - otpRecord.attempts} attempt(s) remaining.`,
      });
    }

    await redis.del(otpKey);

    const orgId = user.organizationId;
    const orgTenants = await TenantMasterModel.find({ organizationId: orgId }).lean();

    // Drop every isolated tenant database & clear Redis keys for this organization
    for (const tenant of orgTenants) {
      try {
        const conn = await getTenantDb(tenant.tenantId);
        if (conn.db) {
          await conn.db.dropDatabase();
        }
        await closeAndRemoveTenantDb(tenant.tenantId);
        await Promise.all([
          redis.del(`webhook:config:${tenant.tenantId}`),
          redis.del(`webhook:logs:${tenant.tenantId}`),
          redis.del(`apikeys:config:${tenant.tenantId}`),
        ]).catch(() => undefined);
      } catch {
        // Continue cleanup of remaining tenants
      }
    }

    await TenantMasterModel.deleteMany({ organizationId: orgId });
    await UserMasterModel.deleteOne({ _id: user._id });
    await Promise.all([
      redis.del(`auth:verify:otp:${cleanEmail}`),
      redis.del(`auth:reset:otp:${cleanEmail}`),
      redis.del(`auth:user:password:${cleanEmail}`),
    ]).catch(() => undefined);

    return res.json({
      success: true,
      deletedTenantsCount: orgTenants.length,
      message: `Organization '${user.organizationName}' and ${orgTenants.length} isolated tenant database(s) permanently deleted.`,
    });
  } catch (err: unknown) {
    return res.status(500).json({ error: "ORG_DELETE_FAILED", message: getErrorMessage(err) });
  }
});
