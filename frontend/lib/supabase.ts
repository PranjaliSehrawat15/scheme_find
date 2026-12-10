import { createBrowserClient } from "@supabase/ssr";
import type { AuthTokenResponse } from "@supabase/supabase-js";
import {
  captureInitialResetSignal,
  clearRecoverySession,
  markRecoverySession,
} from "@/lib/auth-recovery";
import { resilientSupabaseFetch } from "@/lib/supabase-fetch";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const isConfigured =
  supabaseUrl &&
  supabaseUrl !== "https://your-project.supabase.co" &&
  supabaseAnonKey &&
  supabaseAnonKey !== "your-anon-key";

if (!isConfigured) {
  console.warn(
    "Supabase not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local"
  );
}

// Capture any reset-link URL params before GoTrueClient constructor mutates URL/storage.
if (typeof window !== "undefined") {
  captureInitialResetSignal();
}

// createBrowserClient from @supabase/ssr stores session in cookies so the
// middleware (which reads cookies server-side) can see the session immediately
// after sign-in and allow access to protected routes like /dashboard.
export const supabase = isConfigured
  ? createBrowserClient(supabaseUrl!, supabaseAnonKey!, {
      global: {
        fetch: resilientSupabaseFetch,
      },
    })
  : null;

if (supabase && typeof window !== "undefined") {
  supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      markRecoverySession();
    } else if (event === "SIGNED_OUT") {
      clearRecoverySession();
    }
  });
}

const inFlightCodeExchanges = new Map<string, Promise<AuthTokenResponse>>();

export function exchangeRecoveryCodeOnce(code: string): Promise<AuthTokenResponse> {
  if (!supabase) {
    return Promise.reject(new Error("Authentication service is not configured."));
  }
  const existing = inFlightCodeExchanges.get(code);
  if (existing) return existing;
  const exchangePromise = supabase.auth.exchangeCodeForSession(code);
  inFlightCodeExchanges.set(code, exchangePromise);
  return exchangePromise;
}
