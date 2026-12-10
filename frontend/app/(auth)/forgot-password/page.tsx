"use client";

import { type FormEvent, useRef, useState } from "react";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAuthError, isOperationalAuthError } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const emailInputRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFieldError("");
    setSubmitError("");

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setFieldError("Please enter your email address.");
      emailInputRef.current?.focus();
      return;
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setFieldError("Please enter a valid email address.");
      emailInputRef.current?.focus();
      return;
    }
    if (!supabase) {
      setSubmitError("Authentication service is not configured.");
      return;
    }

    setBusy(true);
    try {
      const redirectTo = `${window.location.origin}/reset-password`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        trimmedEmail,
        { redirectTo },
      );
      // Surface only genuine connectivity/server errors to prevent account enumeration
      if (resetError && isOperationalAuthError(resetError)) {
        setSubmitError(formatAuthError(resetError));
        return;
      }
      setSentTo(trimmedEmail);
    } catch (err) {
      if (isOperationalAuthError(err)) {
        setSubmitError(formatAuthError(err));
      } else {
        setSentTo(trimmedEmail);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Forgot password"
      subtitle="Enter your email and we will send a reset link"
    >
      {sentTo ? (
        <div
          role="status"
          className="mt-8 space-y-4 rounded-2xl border border-verified-teal/25 bg-white p-5 shadow-sm"
        >
          <p className="text-sm font-semibold text-ink-navy">Check your email</p>
          <p className="text-xs leading-relaxed text-slate-blue">
            If an account exists for <span className="font-medium text-ink-navy">{sentTo}</span>, a password reset link has been sent. Please check your inbox and spam folder, or wait a minute before trying again.
          </p>
          <div className="flex items-center justify-between pt-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setSentTo("");
                setFieldError("");
                setSubmitError("");
              }}
              className="font-medium text-signal-orange hover:text-signal-orange-600"
            >
              Try a different email
            </button>
            <Link
              href="/login"
              className="font-semibold text-ink-navy hover:text-signal-orange"
            >
              Back to sign in
            </Link>
          </div>
        </div>
      ) : (
        <form noValidate className="mt-8 space-y-4" onSubmit={handleSubmit}>
          <Input
            ref={emailInputRef}
            label="Email"
            type="email"
            placeholder="you@example.com"
            autoComplete="email"
            value={email}
            error={fieldError || undefined}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldError) setFieldError("");
              if (submitError) setSubmitError("");
            }}
            required
          />

          {submitError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-600"
            >
              {submitError}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Sending reset link…" : "Send reset link"}
          </Button>
        </form>
      )}

      <p className="mt-8 text-center text-sm text-slate-blue">
        Remember your password?{" "}
        <Link
          href="/login"
          className="font-semibold text-signal-orange transition-colors hover:text-signal-orange-600"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
