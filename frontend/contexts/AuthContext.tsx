"use client";

import { createContext, useEffect, useState, useCallback, useRef, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import {
  clearRecoverySession,
  getInitialResetSignal,
  isProtectedRoute,
  isRecoverySessionActive,
  markRecoverySession,
  sanitizeRedirectPath,
  subscribeRecoveryState,
} from "@/lib/auth-recovery";
import type { User, Session } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";

const CONFIG_ERR = "Supabase not configured. Contact the administrator.";
const NETWORK_ERR =
  "Unable to connect to the authentication service. Please check your internet connection and try again, or contact the administrator if the issue persists.";

function isPkceAuthError(authErr: {
  message?: unknown;
  name?: unknown;
  code?: unknown;
}, lowerMsg: string): boolean {
  return (
    authErr.name === "AuthPKCECodeVerifierMissingError" ||
    authErr.name === "AuthPKCEGrantCodeExchangeError" ||
    authErr.code === "pkce_code_verifier_not_found" ||
    lowerMsg.includes("code verifier")
  );
}

export function isOperationalAuthError(err: unknown): boolean {
  return formatAuthError(err) === NETWORK_ERR;
}

export function formatAuthError(err: unknown): string {
  if (!err || typeof err !== "object") return NETWORK_ERR;
  const authErr = err as {
    message?: unknown;
    name?: unknown;
    status?: unknown;
    code?: unknown;
  };
  const msg = typeof authErr.message === "string" ? authErr.message.trim() : "";
  const lower = msg.toLowerCase();

  if (isPkceAuthError(authErr, lower)) {
    if (
      authErr.name === "AuthPKCECodeVerifierMissingError" ||
      authErr.code === "pkce_code_verifier_not_found" ||
      lower.includes("code verifier")
    ) {
      return "This reset link could not be verified in this browser. Please open the link in the same browser where you requested it, or request a new reset link.";
    }
    return "This password reset link is invalid or has expired.";
  }

  if (
    !msg ||
    msg === "{}" ||
    authErr.name === "AuthRetryableFetchError" ||
    authErr.status === 0 ||
    (typeof authErr.status === "number" && authErr.status >= 500) ||
    lower.includes("failed to fetch") ||
    lower.includes("network_unavailable")
  ) {
    return NETWORK_ERR;
  }

  if (
    authErr.code === "over_email_send_rate_limit" ||
    lower.includes("email rate limit")
  ) {
    return "Too many email requests were sent recently. Please wait a while before trying again.";
  }

  if (
    authErr.status === 429 ||
    lower.includes("rate limit") ||
    lower.includes("too many requests")
  ) {
    return "Too many requests were made recently. Please wait a while before trying again.";
  }

  return msg;
}

type SignOutOptions = {
  redirect?: boolean;
};

type AuthState = {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  signIn: (email: string, password: string, redirectPath?: string) => Promise<{ error?: string }>;
  signUp: (
    email: string,
    password: string,
    fullName: string,
    profileData?: Record<string, any>
  ) => Promise<{ error?: string; data?: { user: User | null; session: Session | null } }>;
  signOut: (redirectPath?: string, options?: SignOutOptions) => Promise<void>;
};

export const AuthContext = createContext<AuthState>({
  user: null,
  session: null,
  loading: true,
  isPasswordRecovery: false,
  signIn: async () => ({ error: undefined }),
  signUp: async () => ({ error: undefined, data: undefined }),
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const router = useRouter();
  const inFlightSyncRef = useRef<string | null>(null);

  const ensureUserProfile = useCallback(async (currentUser: User) => {
    if (!supabase || inFlightSyncRef.current === currentUser.id) return;
    inFlightSyncRef.current = currentUser.id;
    try {
      // Server-side check: confirm session validity and prevent stale/forged identity injection
      const { data: { user: verifiedUser }, error: userErr } = await supabase.auth.getUser();
      if (userErr || !verifiedUser || verifiedUser.id !== currentUser.id) {
        const errMsg = userErr?.message?.toLowerCase() ?? "";
        const isNetworkUnavailable =
          userErr?.name === "AuthRetryableFetchError" ||
          errMsg.includes("failed to fetch") ||
          errMsg.includes("unable to reach");
        if (!isNetworkUnavailable) {
          console.warn("User session verification failed for self-healing.");
        }
        return;
      }

      // Check if profile exists and has all fields filled
      const { data: profile, error } = await supabase
        .from("citizen_profiles")
        .select("*")
        .eq("user_id", verifiedUser.id)
        .eq("is_current", true)
        .maybeSingle();

      const isProfileIncomplete = !profile ||
        !profile.state ||
        !profile.district ||
        profile.annual_income === null ||
        !profile.occupation ||
        !profile.social_category ||
        profile.age === null;

      if (isProfileIncomplete && !error) {
        const meta = verifiedUser.user_metadata;
        if (meta && (meta.full_name || meta.state)) {
          const payload = {
            user_id: verifiedUser.id,
            full_name: meta.full_name || profile?.full_name || "",
            age: meta.age !== undefined ? parseInt(meta.age) : (profile?.age || 0),
            gender: meta.gender || profile?.gender || "other",
            state: meta.state || profile?.state || "",
            district: meta.district || profile?.district || "",
            annual_income: meta.annual_income !== undefined ? parseFloat(meta.annual_income) : (profile?.annual_income || 0),
            occupation: meta.occupation || profile?.occupation || "other",
            social_category: meta.social_category || profile?.social_category || "general",
            disability_status: meta.disability_status || profile?.disability_status || "none",
            family_size: meta.family_size !== undefined ? parseInt(meta.family_size) : (profile?.family_size || 1),
            has_bpl_card: meta.has_bpl_card === true || meta.has_bpl_card === "true" || !!profile?.has_bpl_card,
            land_owned_acres: meta.land_owned_acres !== undefined ? parseFloat(meta.land_owned_acres) : (profile?.land_owned_acres || 0),
            education_level: meta.education_level || profile?.education_level || "other",
            is_current: true,
          };
          await supabase.from("citizen_profiles").upsert(payload, { onConflict: "user_id" });
        }
      }
    } catch (e) {
      console.warn("Error in ensureUserProfile self-healing:", e);
    } finally {
      inFlightSyncRef.current = null;
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    const unsubscribeRecovery = subscribeRecoveryState((active) => {
      if (isMounted) setIsPasswordRecovery(active);
    });

    const getMisroutedHashTarget = (): string | null => {
      if (typeof window === "undefined") return null;
      const pathname = window.location.pathname;
      if (pathname === "/reset-password") return null;
      const initial = getInitialResetSignal();
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const hasHashRecovery =
        hashParams.get("type") === "recovery" ||
        (initial?.pathname === pathname && initial?.hashType === "recovery");
      if (hasHashRecovery && window.location.hash) {
        return `/reset-password${window.location.hash}`;
      }
      return null;
    };

    const redirectMisroutedRecoveryIfNeeded = (
      isExplicitRecoveryEvent: boolean,
      hasVerifiedSession: boolean,
    ) => {
      if (typeof window === "undefined") return;
      const pathname = window.location.pathname;
      if (pathname === "/reset-password") return;

      const hashTarget = getMisroutedHashTarget();
      if (hashTarget) {
        window.location.replace(hashTarget);
        return;
      }

      if (isExplicitRecoveryEvent) {
        window.location.replace("/reset-password");
        return;
      }

      const initial = getInitialResetSignal();
      const landedWithCode = initial?.pathname === pathname && Boolean(initial?.code);
      if (hasVerifiedSession && isRecoverySessionActive() && (isProtectedRoute(pathname) || landedWithCode)) {
        window.location.replace("/reset-password");
      }
    };

    const initialHashTarget = getMisroutedHashTarget();
    if (initialHashTarget) {
      window.location.replace(initialHashTarget);
      return () => {
        isMounted = false;
        unsubscribeRecovery();
      };
    }

    // Safety fallback timeout: Ensures loading never hangs indefinitely on unreachable networks
    const safetyTimer = setTimeout(() => {
      if (isMounted) {
        console.warn("Auth initialization safety timer triggered.");
        setLoading(false);
      }
    }, 8000);

    const checkSession = async () => {
      if (!supabase) {
        if (isMounted) setLoading(false);
        return;
      }

      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          console.warn("getSession notice:", error.message);
        }
        if (isMounted) {
          if (data?.session) {
            const recoveryActive = isRecoverySessionActive();
            setSession(data.session);
            setUser(data.session.user ?? null);
            setIsPasswordRecovery(recoveryActive);
            setLoading(false);
            if (recoveryActive) {
              redirectMisroutedRecoveryIfNeeded(false, true);
            } else if (data.session.user) {
              // Self-heal profile in the background without blocking the UI
              void ensureUserProfile(data.session.user);
            }
          } else {
            clearRecoverySession();
            setSession(null);
            setUser(null);
            setIsPasswordRecovery(false);
            setLoading(false);
          }
        }
      } catch (e) {
        console.warn("checkSession error:", e);
      } finally {
        if (isMounted) {
          setLoading(false);
          clearTimeout(safetyTimer);
        }
      }
    };

    checkSession();

    if (!supabase) {
      return () => {
        isMounted = false;
        clearTimeout(safetyTimer);
        unsubscribeRecovery();
      };
    }

    const { data: listener } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!isMounted) return;
      if (event === "PASSWORD_RECOVERY") {
        markRecoverySession();
        setIsPasswordRecovery(true);
        if (session) redirectMisroutedRecoveryIfNeeded(true, true);
      } else if (event === "SIGNED_OUT" || !session) {
        clearRecoverySession();
        setIsPasswordRecovery(false);
      } else {
        setIsPasswordRecovery(isRecoverySessionActive());
      }

      if (session) {
        setSession(session);
        setUser(session.user ?? null);
        setLoading(false);
        if (session.user && event !== "PASSWORD_RECOVERY" && !isRecoverySessionActive()) {
          void ensureUserProfile(session.user);
        }
      } else {
        setSession(null);
        setUser(null);
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      unsubscribeRecovery();
      listener?.subscription.unsubscribe();
    };
  }, [ensureUserProfile]);

  const signIn = useCallback(async (email: string, password: string, redirectPath?: string): Promise<{ error?: string }> => {
    if (!supabase) return { error: CONFIG_ERR };
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { error: formatAuthError(error) };
      clearRecoverySession();
      setIsPasswordRecovery(false);
      const target = sanitizeRedirectPath(redirectPath, "/dashboard");
      router.refresh();
      if (typeof window !== "undefined") {
        window.location.href = target;
      } else {
        router.push(target);
      }
      return {};
    } catch (e) {
      return { error: formatAuthError(e) };
    }
  }, [router]);

  const signUp = useCallback(async (
    email: string,
    password: string,
    fullName: string,
    profileData?: Record<string, any>
  ): Promise<{ error?: string; data?: { user: User | null; session: Session | null } }> => {
    if (!supabase) return { error: CONFIG_ERR };
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
            ...profileData,
          },
        },
      });
      if (error) return { error: formatAuthError(error) };
      if (data?.session) {
        clearRecoverySession();
        setIsPasswordRecovery(false);
      }
      return { data };
    } catch (e) {
      return { error: formatAuthError(e) };
    }
  }, []);

  const signOut = useCallback(async (redirectPath?: string, options?: SignOutOptions) => {
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
    } catch {
      /* ignore server signOut network errors; still clear local session state */
    } finally {
      setUser(null);
      setSession(null);
      setIsPasswordRecovery(false);
      clearRecoverySession();

      // Clear Supabase client-side cookies after server revocation to prevent middleware auto-login
      if (typeof document !== "undefined") {
        document.cookie.split(";").forEach((cookie) => {
          const eqPos = cookie.indexOf("=");
          const name = eqPos > -1 ? cookie.substring(0, eqPos).trim() : cookie.trim();
          if (name.startsWith("sb-")) {
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
          }
        });
      }
    }

    if (options?.redirect === false) return;
    const target = sanitizeRedirectPath(redirectPath, "/");
    if (typeof window !== "undefined") {
      window.location.href = target;
    } else {
      router.push(target);
    }
  }, [router]);

  return (
    <AuthContext.Provider value={{ user, session, loading, isPasswordRecovery, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
