"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAuthError } from "@/contexts/AuthContext";
import { useAuth } from "@/hooks/useAuth";
import {
  clearRecoverySession,
  getInitialResetSignal,
  isRecoverySessionActive,
  markRecoverySession,
} from "@/lib/auth-recovery";
import { exchangeRecoveryCodeOnce, supabase } from "@/lib/supabase";

type RecoveryStatus = "checking" | "ready" | "invalid" | "success";

const SAFE_RESET_ERROR_MESSAGES: Record<string, string> = {
  otp_expired: "This password reset link has expired. Please request a new reset link.",
  access_denied: "This password reset link is invalid or has already been used.",
};

function mapResetUrlError(errorCode: string | null | undefined): string {
  if (errorCode && errorCode in SAFE_RESET_ERROR_MESSAGES) {
    return SAFE_RESET_ERROR_MESSAGES[errorCode];
  }
  return "This password reset link is invalid or has expired.";
}

function stripResetUrlParams(): void {
  window.history.replaceState(window.history.state, "", window.location.pathname);
}

export default function ResetPasswordPage() {
  const { signOut } = useAuth();
  const router = useRouter();
  const [status, setStatus] = useState<RecoveryStatus>("checking");
  const [linkError, setLinkError] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const newPasswordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let isMounted = true;

    if (!supabase) {
      setLinkError("Authentication service is not configured.");
      setStatus("invalid");
      return;
    }
    const client = supabase;

    const initial = getInitialResetSignal();
    const matchesInitialPath = initial?.pathname === window.location.pathname;
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));

    const urlErrorCode =
      (matchesInitialPath ? initial?.errorCode : null) ||
      searchParams.get("error_code") ||
      hashParams.get("error_code") ||
      searchParams.get("error") ||
      hashParams.get("error");
    if (urlErrorCode) {
      setLinkError(mapResetUrlError(urlErrorCode));
      setStatus("invalid");
      return;
    }

    const hashType = (matchesInitialPath ? initial?.hashType : null) ?? hashParams.get("type");
    const hashAccessToken =
      (matchesInitialPath ? initial?.accessToken : null) ?? hashParams.get("access_token");
    const hashRefreshToken =
      (matchesInitialPath ? initial?.refreshToken : null) ?? hashParams.get("refresh_token");
    const code = (matchesInitialPath ? initial?.code : null) ?? searchParams.get("code");
    const hasImplicitAttempt =
      hashType === "recovery" || Boolean(hashAccessToken) || Boolean(hashRefreshToken);

    const { data: listener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;
      if (event === "PASSWORD_RECOVERY" && nextSession) {
        markRecoverySession();
        setStatus((prev) => (prev === "checking" ? "ready" : prev));
      } else if (event === "SIGNED_OUT") {
        setStatus((prev) => {
          if (prev === "ready") {
            setLinkError("Your password reset session ended. Please request a new reset link.");
            return "invalid";
          }
          return prev;
        });
      }
    });

    async function verifyRecoverySession() {
      try {
        if (hasImplicitAttempt) {
          await client.auth.initialize();
          if (!isMounted) return;
          if (hashType !== "recovery" || !hashAccessToken || !hashRefreshToken) {
            stripResetUrlParams();
            setLinkError("This password reset link is invalid or has expired.");
            setStatus("invalid");
            return;
          }
          // Mark recovery BEFORE setSession so synchronous SIGNED_IN subscribers treat session as recovery
          markRecoverySession();
          let setSessionData: { session: unknown } | null = null;
          let setSessionError: unknown = null;
          try {
            const res = await client.auth.setSession({
              access_token: hashAccessToken,
              refresh_token: hashRefreshToken,
            });
            setSessionData = res.data;
            setSessionError = res.error;
          } catch (err) {
            clearRecoverySession();
            throw err;
          }
          stripResetUrlParams();
          if (!isMounted) {
            if (setSessionError || !setSessionData?.session) {
              clearRecoverySession();
            }
            return;
          }
          if (setSessionError || !setSessionData?.session) {
            clearRecoverySession();
            setLinkError(
              setSessionError
                ? formatAuthError(setSessionError)
                : "This password reset link is invalid or has expired.",
            );
            setStatus("invalid");
            return;
          }
          setStatus("ready");
          return;
        }

        if (code) {
          let needsManualExchange = true;
          if (matchesInitialPath && initial?.code === code) {
            const { error: initError } = await client.auth.initialize();
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (!isMounted) return;
            if (initError) {
              stripResetUrlParams();
              setLinkError(formatAuthError(initError));
              setStatus("invalid");
              return;
            }
            // Cross-browser PKCE visits have no code-verifier cookie, so initialize() skips exchange & leaves ?code=
            needsManualExchange = new URLSearchParams(window.location.search).get("code") === code;
          }

          if (needsManualExchange) {
            const { data: exchanged, error: exchangeError } = await exchangeRecoveryCodeOnce(code);
            stripResetUrlParams();
            if (!isMounted) return;
            if (exchangeError || !exchanged.session) {
              setLinkError(
                exchangeError
                  ? formatAuthError(exchangeError)
                  : "This password reset link is invalid or has expired.",
              );
              setStatus("invalid");
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (!isMounted) return;
          }

          const { data: sessionData } = await client.auth.getSession();
          if (!isMounted) return;
          if (!sessionData.session) {
            clearRecoverySession();
          }
          if (sessionData.session && isRecoverySessionActive()) {
            setStatus("ready");
            return;
          }
          setLinkError("This password reset link is invalid or has expired.");
          setStatus("invalid");
          return;
        }

        await client.auth.initialize();
        const { data: sessionData } = await client.auth.getSession();
        if (!isMounted) return;
        if (!sessionData.session) {
          clearRecoverySession();
        } else if (isRecoverySessionActive()) {
          setStatus("ready");
          return;
        }

        setLinkError("Open this page from the password reset link sent to your email.");
        setStatus("invalid");
      } catch (err) {
        if (!isMounted) return;
        setLinkError(formatAuthError(err));
        setStatus("invalid");
      }
    }

    void verifyRecoverySession();

    return () => {
      isMounted = false;
      listener?.subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || status !== "ready") return;
    setPasswordError("");
    setConfirmError("");
    setFormError("");

    if (newPassword.length < 6) {
      setPasswordError("Password must be at least 6 characters.");
      newPasswordRef.current?.focus();
      return;
    }
    if (newPassword !== confirmPassword) {
      setConfirmError("Passwords do not match.");
      confirmPasswordRef.current?.focus();
      return;
    }
    if (!supabase) {
      setFormError("Authentication service is not configured.");
      return;
    }

    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (updateError) {
        setFormError(formatAuthError(updateError));
        return;
      }

      // Clear recovery session & cookies immediately before rendering success UI
      await signOut(undefined, { redirect: false });
      setStatus("success");
      setNewPassword("");
      setConfirmPassword("");
      redirectTimerRef.current = setTimeout(() => {
        router.push("/login");
      }, 1500);
    } catch (err) {
      setFormError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Set a new password"
      subtitle="Choose a strong password for your SchemeFind account"
    >
      {status === "checking" && (
        <div className="mt-8 rounded-2xl border border-ink-navy/10 bg-white p-5 text-sm text-slate-blue shadow-sm">
          Verifying your reset link…
        </div>
      )}

      {status === "invalid" && (
        <div
          role="alert"
          className="mt-8 space-y-4 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700"
        >
          <p className="font-semibold">Unable to reset password</p>
          <p className="text-xs leading-relaxed">
            {linkError || "This password reset link is invalid or has expired."}
          </p>
          <Link
            href="/forgot-password"
            className="inline-block text-xs font-semibold text-signal-orange hover:text-signal-orange-600"
          >
            Request a new reset link →
          </Link>
        </div>
      )}

      {status === "ready" && (
        <form noValidate className="mt-8 space-y-4" onSubmit={handleSubmit}>
          <Input
            ref={newPasswordRef}
            label="New password"
            type="password"
            placeholder="At least 6 characters"
            autoComplete="new-password"
            value={newPassword}
            error={passwordError || undefined}
            onChange={(e) => {
              setNewPassword(e.target.value);
              if (passwordError) setPasswordError("");
              if (formError) setFormError("");
            }}
            required
          />
          <Input
            ref={confirmPasswordRef}
            label="Confirm new password"
            type="password"
            placeholder="Re-enter your new password"
            autoComplete="new-password"
            value={confirmPassword}
            error={confirmError || undefined}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (confirmError) setConfirmError("");
              if (formError) setFormError("");
            }}
            required
          />

          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-600"
            >
              {formError}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Updating password…" : "Update password"}
          </Button>
        </form>
      )}

      {status === "success" && (
        <div
          role="status"
          className="mt-8 space-y-2 rounded-2xl border border-verified-teal/25 bg-white p-5 text-sm shadow-sm"
        >
          <p className="font-semibold text-ink-navy">Password updated!</p>
          <p className="text-xs text-slate-blue">Redirecting you to sign in with your new password…</p>
        </div>
      )}

      <p className="mt-8 text-center text-sm text-slate-blue">
        Back to{" "}
        {status === "ready" ? (
          <button
            type="button"
            onClick={() => void signOut("/login")}
            className="font-semibold text-signal-orange transition-colors hover:text-signal-orange-600"
          >
            Sign in
          </button>
        ) : (
          <Link
            href="/login"
            className="font-semibold text-signal-orange transition-colors hover:text-signal-orange-600"
          >
            Sign in
          </Link>
        )}
      </p>
    </AuthShell>
  );
}
