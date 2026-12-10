"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell } from "@/components/auth/auth-shell";
import { useAuth } from "@/hooks/useAuth";
import { sanitizeRedirectPath } from "@/lib/auth-recovery";
import Link from "next/link";

export default function LoginPage() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const rawRedirect =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("redirect")
        : null;
    const redirectPath = sanitizeRedirectPath(rawRedirect, "/dashboard");
    const result = await signIn(email.trim(), password, redirectPath);
    setBusy(false);
    if (result.error) {
      const lower = result.error.toLowerCase();
      if (lower.includes("email not confirmed")) {
        setError("Please verify your email address before signing in.");
      } else if (lower.includes("invalid login credentials") || lower.includes("invalid_grant")) {
        setError("Incorrect email or password.");
      } else {
        setError(result.error);
      }
    }
  }

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to check your schemes"
      mobileSubtitle="Sign in to SchemeFind"
    >
      <form className="mt-8 space-y-4" onSubmit={handleSubmit}>
        <Input
          label="Email"
          type="email"
          placeholder="you@example.com"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <div>
          <Input
            label="Password"
            type="password"
            placeholder="Enter your password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <div className="mt-1.5 flex justify-end">
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-signal-orange transition-colors hover:text-signal-orange-600"
            >
              Forgot password?
            </Link>
          </div>
        </div>

        {error && (
          <div role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 leading-relaxed">
            {error}
          </div>
        )}

        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      <p className="mt-8 text-center text-sm text-slate-blue">
        Don&apos;t have an account?{" "}
        <Link href="/register" className="font-semibold text-signal-orange transition-colors hover:text-signal-orange-600">Create one</Link>
      </p>
    </AuthShell>
  );
}
