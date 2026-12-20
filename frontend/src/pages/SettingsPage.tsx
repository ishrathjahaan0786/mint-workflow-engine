import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Copy, KeyRound, ScrollText } from "lucide-react";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { formatDateTime } from "../utils/format";

const COMMON_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const AUDIT_PAGE_SIZE = 15;

export function SettingsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const isAdmin = user?.role === "admin";

  const tenantQuery = useQuery({
    queryKey: ["tenant", "info"],
    queryFn: () => api.tenant.get(),
  });

  const settingsQuery = useQuery({
    queryKey: ["tenant", "settings"],
    queryFn: () => api.settings.get(),
  });

  const [auditPage, setAuditPage] = useState(0);
  const auditLogsQuery = useQuery({
    queryKey: ["audit-logs", auditPage],
    queryFn: () =>
      api.auditLogs.list({
        skip: auditPage * AUDIT_PAGE_SIZE,
        limit: AUDIT_PAGE_SIZE,
      }),
  });

  const [rateLimitInput, setRateLimitInput] = useState("100");
  const [timezoneInput, setTimezoneInput] = useState("UTC");
  const [confirmRotateOpen, setConfirmRotateOpen] = useState(false);
  const [rotatedSecret, setRotatedSecret] = useState<string | null>(null);

  useEffect(() => {
    if (settingsQuery.data) {
      setRateLimitInput(String(settingsQuery.data.rate_limit_ceiling));
      if (settingsQuery.data.timezone) {
        setTimezoneInput(settingsQuery.data.timezone);
      }
    }
  }, [settingsQuery.data]);

  useEffect(() => {
    if (tenantQuery.data?.timezone && !settingsQuery.data?.timezone) {
      setTimezoneInput(tenantQuery.data.timezone);
    }
  }, [tenantQuery.data, settingsQuery.data]);

  const updateMutation = useMutation({
    mutationFn: () => {
      const parsed = Number(rateLimitInput);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
        throw new ApiError(400, "Rate limit must be an integer between 1 and 10,000");
      }
      const tz = timezoneInput.trim();
      if (!tz) {
        throw new ApiError(400, "Timezone cannot be empty");
      }
      return api.settings.update({
        rate_limit_ceiling: parsed,
        timezone: tz,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tenant", "settings"] });
      queryClient.invalidateQueries({ queryKey: ["tenant", "info"] });
      queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
      pushToast("success", "Tenant settings saved");
    },
    onError: (err) => {
      pushToast(
        "error",
        "Could not update settings",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const rotateMutation = useMutation({
    mutationFn: () => api.settings.rotateWebhookSecret(),
    onSuccess: (resp) => {
      setConfirmRotateOpen(false);
      setRotatedSecret(resp.webhook_signing_secret);
      queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
      pushToast("success", "Webhook signing secret rotated");
    },
    onError: (err) => {
      setConfirmRotateOpen(false);
      pushToast(
        "error",
        "Rotation failed",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const timezoneOptions = COMMON_TIMEZONES.includes(timezoneInput)
    ? COMMON_TIMEZONES
    : [timezoneInput, ...COMMON_TIMEZONES];

  const auditEntries = auditLogsQuery.data ?? [];

  return (
    <div className="space-y-8 max-w-4xl mint-enter">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#15241F]">
          Settings
        </h1>
        <p className="text-sm text-[#5F6D67] mt-1">
          Tenant configuration, webhook security, timezone preferences, and audit history.
        </p>
      </div>

      {/* Tenant & Account info */}
      <section className="bg-white border border-[#E2E6E1] rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <Building2 className="w-4 h-4 text-[#153D32]" />
          <h2 className="text-base font-semibold text-[#15241F]">
            Tenant &amp; account
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
          <div>
            <p className="text-xs text-[#5F6D67]">Organization</p>
            <p className="font-medium text-[#15241F] mt-0.5">
              {tenantQuery.data?.name ?? "—"}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#5F6D67]">Tenant slug</p>
            <p className="font-mono text-xs text-[#15241F] mt-0.5">
              {tenantQuery.data?.slug ?? "—"}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#5F6D67]">Current timezone</p>
            <p className="font-mono text-xs text-[#15241F] mt-0.5">
              {tenantQuery.data?.timezone ?? settingsQuery.data?.timezone ?? "UTC"}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#5F6D67]">Signed-in user</p>
            <p className="font-medium text-[#15241F] mt-0.5">{user?.name}</p>
          </div>
          <div>
            <p className="text-xs text-[#5F6D67]">Email &amp; role</p>
            <p className="text-[#15241F] mt-0.5 capitalize">
              {user?.email} · {user?.role}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#5F6D67]">Tenant ID</p>
            <p className="font-mono text-xs text-[#15241F] mt-0.5 break-all">
              {user?.tenant_id}
            </p>
          </div>
        </div>
      </section>

      {/* Rate limit ceiling & Timezone */}
      <section className="bg-white border border-[#E2E6E1] rounded-xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#15241F]">
              Runtime configuration
            </h2>
            <p className="text-xs text-[#5F6D67] mt-1">
              Inbound webhook rate limit ceiling and default IANA timezone for this tenant.
            </p>
          </div>
          {settingsQuery.data && (
            <span className="text-[11px] text-[#5F6D67] whitespace-nowrap tabular-nums">
              Updated {formatDateTime(settingsQuery.data.updated_at)}
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateMutation.mutate();
          }}
          className="flex flex-col md:flex-row md:items-end gap-4"
        >
          <div className="w-full md:w-56">
            <label
              htmlFor="rate-limit-input"
              className="block text-xs font-medium text-[#15241F] mb-1"
            >
              Requests per minute (1 – 10,000)
            </label>
            <input
              id="rate-limit-input"
              type="number"
              min={1}
              max={10000}
              disabled={!isAdmin || settingsQuery.isLoading}
              value={rateLimitInput}
              onChange={(e) => setRateLimitInput(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] font-mono text-sm tabular-nums disabled:bg-[#F7F8F4]"
            />
          </div>

          <div className="w-full md:w-64">
            <label
              htmlFor="timezone-select"
              className="block text-xs font-medium text-[#15241F] mb-1"
            >
              Tenant timezone (IANA)
            </label>
            <select
              id="timezone-select"
              disabled={!isAdmin || settingsQuery.isLoading}
              value={timezoneInput}
              onChange={(e) => setTimezoneInput(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-[#CBD3CC] bg-white font-mono text-xs disabled:bg-[#F7F8F4]"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          {isAdmin && (
            <button
              type="submit"
              disabled={updateMutation.isPending}
              className="h-10 px-4 text-sm font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-60 whitespace-nowrap"
            >
              {updateMutation.isPending ? "Saving..." : "Save settings"}
            </button>
          )}
        </form>
        {!isAdmin && (
          <p className="text-xs text-[#5F6D67]">
            Only tenant administrators can modify rate limits or timezone.
          </p>
        )}
      </section>

      {/* Webhook signing secret rotation */}
      <section className="bg-white border border-[#E2E6E1] rounded-xl p-6 space-y-4">
        <div className="flex items-start gap-3">
          <KeyRound className="w-5 h-5 text-[#153D32] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-[#15241F]">
              Webhook signing secret
            </h2>
            <p className="text-xs text-[#5F6D67] mt-1 leading-relaxed">
              Existing signing secrets are never returned by GET requests.
              Rotate to generate a new HMAC-SHA256 signing secret shown once.
            </p>
          </div>
        </div>

        {rotatedSecret && (
          <div className="p-4 rounded-lg bg-[#E8F7F0] border border-[#BEE5D3] space-y-2">
            <p className="text-xs font-semibold text-[#153D32]">
              New signing secret (copy now — shown once)
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={rotatedSecret}
                className="flex-1 h-9 px-3 rounded-md bg-white border border-[#BEE5D3] font-mono text-xs text-[#15241F]"
              />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(rotatedSecret);
                  pushToast("info", "Signing secret copied");
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md bg-[#153D32] text-white text-xs font-medium shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            </div>
          </div>
        )}

        {isAdmin ? (
          <button
            type="button"
            onClick={() => setConfirmRotateOpen(true)}
            className="px-4 py-2 text-sm font-medium text-[#B42318] bg-white border border-[#FECDCA] hover:bg-[#FEE4E2] rounded-lg transition-colors"
          >
            Rotate signing secret
          </button>
        ) : (
          <p className="text-xs text-[#5F6D67]">
            Only tenant administrators can rotate webhook signing secrets.
          </p>
        )}
      </section>

      {/* Tenant-scoped Audit Logs */}
      <section className="bg-white border border-[#E2E6E1] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E6E1] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ScrollText className="w-4 h-4 text-[#153D32]" />
            <div>
              <h2 className="text-base font-semibold text-[#15241F]">
                Audit logs
              </h2>
              <p className="text-xs text-[#5F6D67]">
                Tenant-scoped record of administrative and security events.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-[#5F6D67] tabular-nums">
            Page {auditPage + 1}
          </span>
        </div>

        {auditLogsQuery.isLoading ? (
          <div className="p-6 space-y-2.5">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-10 rounded-lg bg-[#F0F3EF] animate-pulse" />
            ))}
          </div>
        ) : auditLogsQuery.isError ? (
          <div className="p-6 text-xs text-[#B42318]">
            {auditLogsQuery.error instanceof ApiError
              ? auditLogsQuery.error.detail
              : "Unable to load audit logs."}
          </div>
        ) : auditEntries.length === 0 ? (
          <div className="p-6 text-sm text-[#5F6D67]">
            No audit log entries recorded for this tenant yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-[#5F6D67] border-b border-[#E2E6E1] bg-[#FAFBFA]">
                <tr>
                  <th className="py-2.5 px-6 font-medium">Timestamp</th>
                  <th className="py-2.5 px-4 font-medium">Action</th>
                  <th className="py-2.5 px-4 font-medium">Resource</th>
                  <th className="py-2.5 px-6 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6E1]">
                {auditEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-3 px-6 text-[#5F6D67] tabular-nums whitespace-nowrap">
                      {formatDateTime(entry.created_at)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[#15241F] whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-3 px-4 font-mono text-[#5F6D67] whitespace-nowrap">
                      {entry.resource_type}
                    </td>
                    <td className="py-3 px-6 font-mono text-[11px] text-[#5F6D67] max-w-xs truncate">
                      {Object.keys(entry.details ?? {}).length > 0
                        ? JSON.stringify(entry.details)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 px-6 py-3 border-t border-[#E2E6E1] bg-[#FAFBFA]">
          <button
            type="button"
            disabled={auditPage === 0}
            onClick={() => setAuditPage((p) => Math.max(0, p - 1))}
            className="px-3 py-1 rounded-md border border-[#E2E6E1] bg-white text-xs text-[#15241F] disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={auditEntries.length < AUDIT_PAGE_SIZE}
            onClick={() => setAuditPage((p) => p + 1)}
            className="px-3 py-1 rounded-md border border-[#E2E6E1] bg-white text-xs text-[#15241F] disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </section>

      <ConfirmDialog
        open={confirmRotateOpen}
        title="Rotate webhook signing secret?"
        description="Any external caller using the previous HMAC-SHA256 signing secret will immediately fail verification until updated."
        confirmLabel="Rotate secret"
        destructive
        loading={rotateMutation.isPending}
        onCancel={() => setConfirmRotateOpen(false)}
        onConfirm={() => rotateMutation.mutate()}
      />
    </div>
  );
}
