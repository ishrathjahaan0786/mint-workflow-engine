import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRight, Eye, EyeOff } from "lucide-react";
import { MintLogo } from "../components/MintLogo";
import { useAuth } from "../hooks/useAuth";
import { ApiError } from "../api/client";

const DEMO_WORKSPACES = [
  {
    label: "Tenant Alpha (Admin)",
    tenant_id: "11111111-1111-4111-8111-111111111111",
    email: "admin@alpha.local",
    note: "Preview seed account",
    passwordHint: "AlphaDemo@123",
  },
  {
    label: "Tenant Beta (Admin)",
    tenant_id: "22222222-2222-4222-8222-222222222222",
    email: "admin@beta.local",
    note: "Preview seed account",
    passwordHint: "BetaDemo@123",
  },
];

export function LoginPage() {
  const { user, login, sessionExpired, clearSessionNotice } = useAuth();
  const navigate = useNavigate();

  const [tenantId, setTenantId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    clearSessionNotice();

    if (!tenantId.trim() || !email.trim() || !password) {
      setError("Enter your tenant ID, email address, and password.");
      return;
    }

    setSubmitting(true);
    try {
      await login({
        tenant_id: tenantId.trim(),
        email: email.trim(),
        password,
      });
      navigate("/", { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError("Unable to reach the MINT API server.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#F7F8F4]">
      {/* Brand story panel */}
      <div className="hidden lg:flex lg:col-span-5 xl:col-span-6 bg-[#102B25] text-white p-12 flex-col justify-between relative overflow-hidden">
        <div
          className="absolute inset-0 pointer-events-none opacity-25"
          style={{
            backgroundImage:
              "radial-gradient(circle at 18% 20%, #70DDB0 0%, transparent 42%), radial-gradient(circle at 82% 85%, #1E5A4B 0%, transparent 48%)",
          }}
        />
        <div className="relative z-10">
          <MintLogo variant="light" />
        </div>

        <div className="relative z-10 max-w-lg">
          <p className="text-sm font-medium text-[#70DDB0] mb-4">
            Turn events into outcomes
          </p>
          <h1 className="text-4xl font-semibold tracking-[-0.025em] leading-[1.15] text-white">
            From the first signal to the final outcome.
          </h1>
          <p className="text-[15px] leading-relaxed text-[#B8CCC5] mt-5">
            Connect signed business events, deterministic condition routing,
            outbound HTTPS automations, and human approvals inside one
            tenant-isolated workspace.
          </p>

          <div className="mt-10 pt-8 border-t border-[#1E443B] grid grid-cols-3 gap-6 text-xs">
            <div>
              <p className="font-mono text-[#70DDB0] tabular-nums">01</p>
              <p className="text-white font-medium mt-1">Event-driven</p>
              <p className="text-[#8EB0A5] mt-0.5 leading-relaxed">
                HMAC webhooks &amp; idempotent runs
              </p>
            </div>
            <div>
              <p className="font-mono text-[#70DDB0] tabular-nums">02</p>
              <p className="text-white font-medium mt-1">Visual graphs</p>
              <p className="text-[#8EB0A5] mt-0.5 leading-relaxed">
                Versioned drafts with backend validation
              </p>
            </div>
            <div>
              <p className="font-mono text-[#70DDB0] tabular-nums">03</p>
              <p className="text-white font-medium mt-1">Human control</p>
              <p className="text-[#8EB0A5] mt-0.5 leading-relaxed">
                Pause for review, approve or reject
              </p>
            </div>
          </div>
        </div>

        <p className="relative z-10 text-xs text-[#8EB0A5]">
          MINT Workflow Engine · Multi-tenant automation platform
        </p>
      </div>

      {/* Sign in form */}
      <div className="lg:col-span-7 xl:col-span-6 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md mint-enter">
          <div className="lg:hidden mb-8">
            <MintLogo variant="dark" />
          </div>

          <h2 className="text-2xl font-semibold tracking-[-0.02em] text-[#15241F]">
            Sign in to your workspace
          </h2>
          <p className="text-sm text-[#5F6D67] mt-1.5">
            Authenticate with your tenant ID and account credentials.
          </p>

          {sessionExpired && (
            <div className="mt-5 p-3.5 rounded-lg bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-sm flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>Your session expired. Sign in again to continue.</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 p-3.5 rounded-lg bg-[#FEE4E2] border border-[#FECDCA] text-[#B42318] text-sm flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="tenant-id"
                className="block text-sm font-medium text-[#15241F] mb-1.5"
              >
                Tenant ID
              </label>
              <input
                id="tenant-id"
                type="text"
                autoComplete="organization"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                className="w-full h-10 px-3 rounded-lg bg-white border border-[#CBD3CC] text-sm font-mono text-[#15241F] placeholder:text-[#8A9791] focus:border-[#153D32] focus:outline-none focus:ring-2 focus:ring-[#153D32]/15"
              />
            </div>

            <div>
              <label
                htmlFor="email"
                className="block text-sm font-medium text-[#15241F] mb-1.5"
              >
                Email address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@company.com"
                className="w-full h-10 px-3 rounded-lg bg-white border border-[#CBD3CC] text-sm text-[#15241F] placeholder:text-[#8A9791] focus:border-[#153D32] focus:outline-none focus:ring-2 focus:ring-[#153D32]/15"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-sm font-medium text-[#15241F] mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full h-10 pl-3 pr-10 rounded-lg bg-white border border-[#CBD3CC] text-sm text-[#15241F] placeholder:text-[#8A9791] focus:border-[#153D32] focus:outline-none focus:ring-2 focus:ring-[#153D32]/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#5F6D67] hover:text-[#15241F]"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-10 mt-2 inline-flex items-center justify-center gap-2 rounded-lg bg-[#153D32] hover:bg-[#1B4B3E] text-white text-sm font-medium transition-colors disabled:opacity-60"
            >
              <span>{submitting ? "Signing in..." : "Sign in"}</span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {/* Fill helpers matching backend/scripts/seed.py — still authenticates via real API */}
          <div className="mt-8 pt-6 border-t border-[#E2E6E1]">
            <p className="text-xs font-medium text-[#5F6D67] mb-3">
              Fill seeded demo credentials (authenticates via real API)
            </p>
            <div className="flex flex-wrap gap-2">
              {DEMO_WORKSPACES.map((ws) => (
                <button
                  key={ws.tenant_id}
                  type="button"
                  onClick={() => {
                    setTenantId(ws.tenant_id);
                    setEmail(ws.email);
                    setPassword(ws.passwordHint);
                    setError(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-[#153D32] bg-white border border-[#E2E6E1] rounded-lg hover:border-[#153D32] transition-colors whitespace-nowrap"
                >
                  {ws.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#5F6D67] mt-2.5 leading-relaxed">
              Local preview seed accounts:{" "}
              <span className="font-mono">admin@alpha.local</span> /{" "}
              <span className="font-mono">AlphaDemo@123</span> and{" "}
              <span className="font-mono">admin@beta.local</span> /{" "}
              <span className="font-mono">BetaDemo@123</span>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
