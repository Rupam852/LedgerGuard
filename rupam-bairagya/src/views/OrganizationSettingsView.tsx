import React, { useState, useEffect } from "react";
import {
  Building2,
  Copy,
  Check,
  Edit3,
  Trash2,
  AlertTriangle,
  ShieldAlert,
  Save,
  User,
  Mail,
  MapPin,
  X,
  CheckCircle2,
  Database,
} from "lucide-react";
import { Tenant } from "../types/index.js";
import { apiClient } from "../services/api.js";
import { getApiErrorMessage } from "../utils/errors.js";
import { PremiumSelect } from "../components/PremiumSelect.js";
import { WORKSPACE_HOME_STATE_OPTIONS, normalizeHomeState } from "../utils/gstStates.js";

interface OrganizationSettingsViewProps {
  tenants: Tenant[];
  currentTenant: string;
  onRefresh: () => void;
  onAccountDeleted: () => void;
  onOpenWorkspaces: () => void;
}

interface OrgProfile {
  isDemoAccount: boolean;
  email: string;
  ownerName: string;
  organizationId: string;
  organizationName: string;
  homeState?: string;
  role: string;
  emailVerified: boolean;
  maxWorkspaces: number;
}

export const OrganizationSettingsView: React.FC<OrganizationSettingsViewProps> = ({
  tenants,
  currentTenant,
  onRefresh,
  onAccountDeleted,
  onOpenWorkspaces,
}) => {
  const [orgProfile, setOrgProfile] = useState<OrgProfile | null>(null);
  const [editOrgName, setEditOrgName] = useState("");
  const [editOwnerName, setEditOwnerName] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Quick Tenant Edit Modal
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [tenantNameInput, setTenantNameInput] = useState("");
  const [tenantStateInput, setTenantStateInput] = useState("");
  const [tenantStatusInput, setTenantStatusInput] = useState<"ACTIVE" | "SUSPENDED">("ACTIVE");
  const [isUpdatingTenant, setIsUpdatingTenant] = useState(false);

  // Quick Tenant Delete Modal
  const [deletingTenant, setDeletingTenant] = useState<Tenant | null>(null);
  const [deleteTenantPwd, setDeleteTenantPwd] = useState("");
  const [isDeletingTenant, setIsDeletingTenant] = useState(false);

  // Delete Organization Account Modal
  const [isDeleteOrgOpen, setIsDeleteOrgOpen] = useState(false);
  const [deleteOrgConfirmText, setDeleteOrgConfirmText] = useState("");
  const [deleteOrgPassword, setDeleteOrgPassword] = useState("");
  const [deleteOrgOtp, setDeleteOrgOtp] = useState("");
  const [deleteOrgOtpSent, setDeleteOrgOtpSent] = useState(false);
  const [isSendingDeleteOtp, setIsSendingDeleteOtp] = useState(false);
  const [deleteOrgModalMsg, setDeleteOrgModalMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isDeletingOrg, setIsDeletingOrg] = useState(false);

  useEffect(() => {
    apiClient
      .get("/auth/organization")
      .then((res) => {
        if (res.data) {
          setOrgProfile(res.data);
          setEditOrgName(res.data.organizationName || "");
          setEditOwnerName(res.data.ownerName || "");
        }
      })
      .catch(() => undefined);
  }, []);

  const handleCopy = (val: string, key: string) => {
    navigator.clipboard.writeText(val);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleSaveOrgProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingProfile(true);
    setBanner(null);
    try {
      const res = await apiClient.put("/auth/organization", {
        organizationName: editOrgName.trim(),
        ownerName: editOwnerName.trim(),
      });
      setOrgProfile((prev) =>
        prev
          ? {
              ...prev,
              organizationName: res.data?.organizationName || editOrgName.trim(),
              ownerName: res.data?.ownerName || editOwnerName.trim(),
            }
          : prev
      );
      setBanner({ type: "success", message: res.data?.message || "Organization profile updated." });
    } catch (err: unknown) {
      setBanner({ type: "error", message: getApiErrorMessage(err, "Failed to update organization profile.") });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const openEditTenant = (t: Tenant) => {
    setEditingTenant(t);
    setTenantNameInput(t.name);
    setTenantStateInput(normalizeHomeState(t.homeState));
    setTenantStatusInput(t.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE");
  };

  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTenant) return;
    setIsUpdatingTenant(true);
    setBanner(null);
    try {
      await apiClient.put(`/tenants/${editingTenant.tenantId}`, {
        name: tenantNameInput.trim(),
        homeState: tenantStateInput,
        status: tenantStatusInput,
      });
      setEditingTenant(null);
      setBanner({ type: "success", message: `Workspace '${tenantNameInput.trim()}' updated.` });
      onRefresh();
    } catch (err: unknown) {
      setBanner({ type: "error", message: getApiErrorMessage(err, "Failed to update workspace.") });
    } finally {
      setIsUpdatingTenant(false);
    }
  };

  const handleDeleteTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingTenant) return;
    setIsDeletingTenant(true);
    setBanner(null);
    try {
      await apiClient.delete(`/tenants/${deletingTenant.tenantId}`, {
        data: { password: deleteTenantPwd || undefined },
      });
      setDeletingTenant(null);
      setDeleteTenantPwd("");
      setBanner({ type: "success", message: `Workspace '${deletingTenant.tenantId}' removed.` });
      onRefresh();
    } catch (err: unknown) {
      setBanner({ type: "error", message: getApiErrorMessage(err, "Failed to remove workspace.") });
    } finally {
      setIsDeletingTenant(false);
    }
  };

  const handleRequestDeleteOrgOtp = async () => {
    setIsSendingDeleteOtp(true);
    setDeleteOrgModalMsg(null);
    try {
      const res = await apiClient.post("/auth/organization/request-delete-otp");
      setDeleteOrgOtpSent(true);
      setDeleteOrgModalMsg({
        type: "success",
        text: res.data?.message || "6-digit deletion OTP sent to your registered email.",
      });
    } catch (err: unknown) {
      setDeleteOrgModalMsg({
        type: "error",
        text: getApiErrorMessage(err, "Failed to send deletion OTP."),
      });
    } finally {
      setIsSendingDeleteOtp(false);
    }
  };

  const handleDeleteOrganizationAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsDeletingOrg(true);
    setDeleteOrgModalMsg(null);
    try {
      await apiClient.delete("/auth/organization", {
        data: {
          password: deleteOrgPassword,
          confirmationText: deleteOrgConfirmText.trim(),
          otp: deleteOrgOtp.trim(),
        },
      });
      setIsDeleteOrgOpen(false);
      onAccountDeleted();
    } catch (err: unknown) {
      setDeleteOrgModalMsg({
        type: "error",
        text: getApiErrorMessage(err, "Failed to delete organization account."),
      });
      setIsDeletingOrg(false);
    }
  };

  const maxWorkspaces = orgProfile?.maxWorkspaces || 5;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            Organization &amp; Account Settings
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Manage your organization profile, copy Tenant IDs for B2B payments, edit/remove workspaces, or delete your account.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenWorkspaces}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1E293B] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition self-start sm:self-auto"
        >
          + Create New Workspace ({tenants.length}/{maxWorkspaces})
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-start gap-2 animate-pop ${
            banner.type === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
              : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
          }`}
        >
          {banner.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          )}
          <span>{banner.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Left: Organization Profile */}
        <div className="p-4 sm:p-6 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 rounded-2xl shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Organization Profile</span>
            </h3>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 font-semibold">
              {orgProfile?.role || "OWNER"}
            </span>
          </div>

          <form onSubmit={handleSaveOrgProfile} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Organization Name
              </label>
              <input
                type="text"
                value={editOrgName}
                disabled={orgProfile?.isDemoAccount}
                onChange={(e) => setEditOrgName(e.target.value)}
                className="w-full bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Owner Name
              </label>
              <div className="relative">
                <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={editOwnerName}
                  disabled={orgProfile?.isDemoAccount}
                  onChange={(e) => setEditOwnerName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Registered Email
              </label>
              <div className="flex items-center gap-2 bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
                <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{orgProfile?.email || "Loading..."}</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700/80 space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-500 dark:text-slate-400">Organization ID:</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  {orgProfile?.organizationId || "—"}
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-500 dark:text-slate-400">Workspace Quota:</span>
                <span className="font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                  {tenants.length} / {maxWorkspaces} Used
                </span>
              </div>
            </div>

            {!orgProfile?.isDemoAccount && (
              <button
                type="submit"
                disabled={isSavingProfile}
                className="w-full py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs transition flex items-center justify-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSavingProfile ? "Saving..." : "Save Organization Profile"}</span>
              </button>
            )}
          </form>
        </div>

        {/* Right 2 Cols: Organization Tenants with Copyable Tenant ID + Edit + Remove */}
        <div className="lg:col-span-2 p-4 sm:p-6 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 rounded-2xl shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Database className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Your Workspaces &amp; Payment Tenant IDs</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Share a Workspace Tenant ID with another organization to receive B2B Inter-Tenant payments.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {tenants.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No workspaces found in your organization.
              </div>
            ) : (
              tenants.map((t) => (
                <div
                  key={t.tenantId}
                  className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-[#0F172A] hover:bg-slate-50/80 dark:hover:bg-[#1E293B]/50 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{t.name}</span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                          t.status === "SUSPENDED"
                            ? "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800"
                            : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800"
                        }`}
                      >
                        {t.status}
                      </span>
                      {t.tenantId === currentTenant && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 font-semibold">
                          ACTIVE
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-semibold">
                        ID: {t.tenantId}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(t.tenantId, t.tenantId)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10px] font-semibold transition"
                        title="Copy Tenant ID"
                      >
                        {copiedId === t.tenantId ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === t.tenantId ? "Copied" : "Copy ID"}</span>
                      </button>
                      <span>• {normalizeHomeState(t.homeState)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditTenant(t)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      disabled={tenants.length <= 1}
                      onClick={() => {
                        setDeletingTenant(t);
                        setDeleteTenantPwd("");
                      }}
                      title={tenants.length <= 1 ? "At least 1 workspace must remain in your organization" : "Remove workspace"}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/80 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/40 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-rose-700 dark:text-rose-300 transition flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{tenants.length <= 1 ? "Locked (1 Min)" : "Remove"}</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Danger Zone: Delete Entire Organization Account */}
      <div className="p-4 sm:p-6 bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/60 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-rose-900 dark:text-rose-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span>Danger Zone — Delete Organization Account</span>
          </h3>
          <p className="text-xs text-rose-700/90 dark:text-rose-300/80">
            Permanently deletes your organization, user credentials, and all {tenants.length} isolated tenant database vault(s). This cannot be undone.
          </p>
        </div>

        <button
          type="button"
          disabled={orgProfile?.isDemoAccount}
          onClick={() => {
            setDeleteOrgConfirmText("");
            setDeleteOrgPassword("");
            setDeleteOrgOtp("");
            setDeleteOrgOtpSent(false);
            setDeleteOrgModalMsg(null);
            setIsDeleteOrgOpen(true);
          }}
          className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold transition flex items-center gap-2 shrink-0 shadow-sm"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{orgProfile?.isDemoAccount ? "Demo Account Protected" : "Delete Organization Account"}</span>
        </button>
      </div>

      {/* Modal 1: Quick Edit Tenant */}
      {editingTenant && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[999] p-4 animate-fade-in">
          <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl animate-pop">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Edit Workspace: <span className="font-mono text-blue-600">{editingTenant.tenantId}</span>
              </h3>
              <button type="button" onClick={() => setEditingTenant(null)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveTenant} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Workspace Name</label>
                <input
                  type="text"
                  required
                  value={tenantNameInput}
                  onChange={(e) => setTenantNameInput(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Registered State</label>
                <PremiumSelect
                  value={tenantStateInput}
                  onChange={setTenantStateInput}
                  options={WORKSPACE_HOME_STATE_OPTIONS}
                  icon={<MapPin className="w-3.5 h-3.5" />}
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Status</label>
                <div className="grid grid-cols-2 gap-2">
                  {(["ACTIVE", "SUSPENDED"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setTenantStatusInput(st)}
                      className={`py-2 rounded-xl border font-semibold transition ${
                        tenantStatusInput === st
                          ? "bg-blue-600 text-white border-blue-600"
                          : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTenant(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingTenant}
                  className="flex-1 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                >
                  {isUpdatingTenant ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Remove Individual Tenant */}
      {deletingTenant && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[999] p-4 animate-fade-in">
          <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-2xl animate-pop">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Remove Workspace <span className="font-mono text-rose-600">{deletingTenant.tenantId}</span>?
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              This permanently drops its isolated database <code className="font-mono">{deletingTenant.databaseName}</code>.
            </p>
            <form onSubmit={handleDeleteTenant} className="space-y-3 text-xs">
              {deletingTenant.isPasswordProtected && (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Workspace Password
                  </label>
                  <input
                    type="password"
                    required
                    value={deleteTenantPwd}
                    onChange={(e) => setDeleteTenantPwd(e.target.value)}
                    placeholder="Enter workspace password"
                    className="w-full bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                  />
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingTenant(null)}
                  className="flex-1 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeletingTenant}
                  className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                >
                  {isDeletingTenant ? "Removing..." : "Yes, Remove"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Delete Entire Organization Account */}
      {isDeleteOrgOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[999] p-4 animate-fade-in">
          <div className="bg-white dark:bg-[#0F172A] border border-rose-200 dark:border-rose-900 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl animate-pop">
            <div className="flex items-center gap-2.5 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              <h3 className="text-sm font-bold">Confirm Organization Account Deletion</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              This will permanently erase <strong>{orgProfile?.organizationName}</strong> and all{" "}
              <strong>{tenants.length}</strong> tenant database(s). Verify via <strong>Email OTP</strong>, type{" "}
              <strong>DELETE</strong>, and enter your password to proceed.
            </p>

            {deleteOrgModalMsg && (
              <div
                className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                  deleteOrgModalMsg.type === "success"
                    ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                    : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                }`}
              >
                <span>{deleteOrgModalMsg.text}</span>
              </div>
            )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700/80 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-slate-200">Step 1: Email OTP Verification</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {orgProfile?.email}
                </div>
              </div>
              <button
                type="button"
                onClick={handleRequestDeleteOrgOtp}
                disabled={isSendingDeleteOtp}
                className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold shrink-0 transition"
              >
                {isSendingDeleteOtp ? "Sending..." : deleteOrgOtpSent ? "Resend OTP" : "Send Deletion OTP"}
              </button>
            </div>

            <form onSubmit={handleDeleteOrganizationAccount} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Step 2: 6-Digit Email OTP
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={deleteOrgOtp}
                  onChange={(e) => setDeleteOrgOtp(e.target.value.replace(/\D/g, ""))}
                  placeholder="123456"
                  className="w-full text-center tracking-[0.4em] bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-mono font-bold"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Type DELETE to confirm
                </label>
                <input
                  type="text"
                  required
                  value={deleteOrgConfirmText}
                  onChange={(e) => setDeleteOrgConfirmText(e.target.value)}
                  placeholder="DELETE"
                  className="w-full bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Account Password
                </label>
                <input
                  type="password"
                  required
                  value={deleteOrgPassword}
                  onChange={(e) => setDeleteOrgPassword(e.target.value)}
                  placeholder="Enter your account password"
                  className="w-full bg-slate-50 dark:bg-[#1E293B]/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsDeleteOrgOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeletingOrg || deleteOrgOtp.trim().length < 6}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold"
                >
                  {isDeletingOrg ? "Deleting Account..." : "Verify OTP & Delete"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
