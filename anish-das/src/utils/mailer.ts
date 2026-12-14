import nodemailer from "nodemailer";
import { getOptionalEnv } from "../config/env.js";

function createSmtpTransporter() {
  const host = getOptionalEnv("SMTP_HOST", "smtp.gmail.com");
  const port = Number(getOptionalEnv("SMTP_PORT", "587"));
  const user = getOptionalEnv("SMTP_USER");
  const pass = getOptionalEnv("SMTP_PASS").replace(/\s+/g, "");

  if (!user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    auth: {
      user,
      pass,
    },
  });
}

async function dispatchEmail(params: {
  toEmail: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ sent: boolean; provider: string }> {
  // 1. Prefer HTTPS Email Webhook (e.g., Google Apps Script Web App) — works on Render Free Tier where SMTP ports are blocked
  const emailWebhookUrl = getOptionalEnv("EMAIL_WEBHOOK_URL");
  if (emailWebhookUrl) {
    const webhookSecret = getOptionalEnv("EMAIL_WEBHOOK_SECRET");
    const response = await fetch(emailWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: params.toEmail,
        subject: params.subject,
        text: params.text,
        html: params.html,
        secret: webhookSecret || undefined,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(`Email webhook returned HTTP ${response.status}: ${errBody.slice(0, 160)}`);
    }

    const result = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (result.ok === false) {
      throw new Error(result.error || "Email webhook rejected delivery.");
    }

    return { sent: true, provider: "apps-script-https" };
  }

  // 2. Fallback to Nodemailer SMTP (for localhost / environments with open SMTP ports)
  const transporter = createSmtpTransporter();
  const fromEmail = getOptionalEnv("SMTP_USER", "noreply@ledgerguard.io");

  if (!transporter) {
    console.warn(`[Mailer] Neither EMAIL_WEBHOOK_URL nor SMTP credentials are configured for ${params.toEmail}.`);
    return { sent: false, provider: "none" };
  }

  await transporter.sendMail({
    from: `"LedgerGuard Security" <${fromEmail}>`,
    to: params.toEmail,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });

  return { sent: true, provider: "smtp" };
}

export async function sendVerificationOtpEmail(params: {
  toEmail: string;
  name: string;
  organizationName: string;
  otp: string;
}): Promise<{ sent: boolean; provider: string }> {
  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #f8fafc; border-radius: 16px; border: 1px solid #e2e8f0;">
      <div style="background: #0f172a; color: #ffffff; padding: 18px 22px; border-radius: 12px; margin-bottom: 20px;">
        <h2 style="margin: 0; font-size: 18px; letter-spacing: -0.02em;">LedgerGuard Enterprise</h2>
        <p style="margin: 4px 0 0; font-size: 12px; color: #94a3b8;">Zero-Knowledge Multi-Tenant Billing Platform</p>
      </div>
      <p style="color: #0f172a; font-size: 14px; margin: 0 0 12px;">Hi <strong>${params.name}</strong>,</p>
      <p style="color: #334155; font-size: 13px; line-height: 1.6; margin: 0 0 18px;">
        Thank you for registering <strong>${params.organizationName}</strong> on LedgerGuard. Use the 6-digit verification code below to verify your email address and provision your isolated tenant database vault:
      </p>
      <div style="background: #ffffff; border: 2px dashed #2563eb; border-radius: 12px; padding: 16px; text-align: center; margin-bottom: 18px;">
        <span style="font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #1d4ed8;">${params.otp}</span>
      </div>
      <p style="color: #64748b; font-size: 12px; margin: 0;">
        This code expires in <strong>10 minutes</strong>. If you did not request this registration, you can safely ignore this email.
      </p>
    </div>
  `;

  return dispatchEmail({
    toEmail: params.toEmail,
    subject: `${params.otp} is your LedgerGuard verification code`,
    text: `Hi ${params.name}, your LedgerGuard verification code for ${params.organizationName} is ${params.otp}. It expires in 10 minutes.`,
    html,
  });
}

export async function sendPasswordResetOtpEmail(params: {
  toEmail: string;
  name: string;
  otp: string;
}): Promise<{ sent: boolean; provider: string }> {
  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #f8fafc; border-radius: 16px; border: 1px solid #e2e8f0;">
      <div style="background: #0f172a; color: #ffffff; padding: 18px 22px; border-radius: 12px; margin-bottom: 20px;">
        <h2 style="margin: 0; font-size: 18px; letter-spacing: -0.02em;">LedgerGuard Security</h2>
        <p style="margin: 4px 0 0; font-size: 12px; color: #94a3b8;">Password Reset Verification</p>
      </div>
      <p style="color: #0f172a; font-size: 14px; margin: 0 0 12px;">Hi <strong>${params.name}</strong>,</p>
      <p style="color: #334155; font-size: 13px; line-height: 1.6; margin: 0 0 18px;">
        We received a request to reset your LedgerGuard account password. Enter the 6-digit OTP below to set a new password:
      </p>
      <div style="background: #ffffff; border: 2px dashed #2563eb; border-radius: 12px; padding: 16px; text-align: center; margin-bottom: 18px;">
        <span style="font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #1d4ed8;">${params.otp}</span>
      </div>
      <p style="color: #64748b; font-size: 12px; margin: 0;">
        This code expires in <strong>10 minutes</strong>. If you did not request a password reset, please ignore this email.
      </p>
    </div>
  `;

  return dispatchEmail({
    toEmail: params.toEmail,
    subject: `${params.otp} is your LedgerGuard password reset code`,
    text: `Hi ${params.name}, your LedgerGuard password reset OTP is ${params.otp}. It expires in 10 minutes.`,
    html,
  });
}

export async function sendOrgDeleteOtpEmail(params: {
  toEmail: string;
  name: string;
  organizationName: string;
  otp: string;
}): Promise<{ sent: boolean; provider: string }> {
  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #fff1f2; border-radius: 16px; border: 1px solid #fecdd3;">
      <div style="background: #881337; color: #ffffff; padding: 18px 22px; border-radius: 12px; margin-bottom: 20px;">
        <h2 style="margin: 0; font-size: 18px; letter-spacing: -0.02em;">LedgerGuard Security Alert</h2>
        <p style="margin: 4px 0 0; font-size: 12px; color: #fda4af;">Permanent Organization Deletion Verification</p>
      </div>
      <p style="color: #0f172a; font-size: 14px; margin: 0 0 12px;">Hi <strong>${params.name}</strong>,</p>
      <p style="color: #334155; font-size: 13px; line-height: 1.6; margin: 0 0 18px;">
        A request was made to permanently delete organization <strong>${params.organizationName}</strong> and all its isolated tenant databases. Enter the 6-digit OTP below to confirm deletion:
      </p>
      <div style="background: #ffffff; border: 2px dashed #e11d48; border-radius: 12px; padding: 16px; text-align: center; margin-bottom: 18px;">
        <span style="font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #be123c;">${params.otp}</span>
      </div>
      <p style="color: #64748b; font-size: 12px; margin: 0;">
        This code expires in <strong>10 minutes</strong>. If you did not initiate this deletion, change your password immediately.
      </p>
    </div>
  `;

  return dispatchEmail({
    toEmail: params.toEmail,
    subject: `${params.otp} is your LedgerGuard account deletion OTP`,
    text: `Hi ${params.name}, your OTP to permanently delete ${params.organizationName} is ${params.otp}. It expires in 10 minutes.`,
    html,
  });
}
