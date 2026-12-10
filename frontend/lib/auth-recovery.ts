export const RECOVERY_COOKIE_NAME = "sf_password_recovery";

const PROTECTED_ROUTES = [
  "/dashboard",
  "/documents",
  "/chat",
  "/notifications",
  "/settings",
  "/profile",
];

const PROTECTED_SET = new Set(PROTECTED_ROUTES);

export function isProtectedRoute(pathname: string): boolean {
  if (PROTECTED_SET.has(pathname)) return true;
  for (const route of PROTECTED_SET) {
    if (pathname.startsWith(route + "/")) return true;
  }
  return false;
}

export type InitialResetUrlSignal = {
  pathname: string;
  code: string | null;
  hashType: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  errorCode: string | null;
};

let initialResetSignal: InitialResetUrlSignal | null = null;
let recoverySessionVerified = false;
const recoveryListeners = new Set<(active: boolean) => void>();

function notifyRecoveryListeners(active: boolean): void {
  for (const listener of recoveryListeners) {
    listener(active);
  }
}

export function subscribeRecoveryState(listener: (active: boolean) => void): () => void {
  recoveryListeners.add(listener);
  return () => {
    recoveryListeners.delete(listener);
  };
}

/**
 * Validates that a post-login redirect target is an internal relative path
 * (rejecting protocol-relative URLs, backslashes, and ASCII control characters).
 */
export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, "https://schemefind.invalid");
    if (parsed.origin !== "https://schemefind.invalid" || !parsed.pathname.startsWith("/")) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Captures URL query/hash recovery parameters before Supabase's GoTrueClient
 * constructor runs `_initialize()` and potentially mutates `window.location`.
 */
export function captureInitialResetSignal(): void {
  if (typeof window === "undefined" || initialResetSignal !== null) return;
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  initialResetSignal = {
    pathname: window.location.pathname,
    code: searchParams.get("code"),
    hashType: hashParams.get("type"),
    accessToken: hashParams.get("access_token"),
    refreshToken: hashParams.get("refresh_token"),
    errorCode:
      searchParams.get("error_code") ||
      hashParams.get("error_code") ||
      searchParams.get("error") ||
      hashParams.get("error"),
  };
}

export function getInitialResetSignal(): InitialResetUrlSignal | null {
  return initialResetSignal;
}

export function setRecoveryCookie(): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${RECOVERY_COOKIE_NAME}=1; max-age=900; path=/; SameSite=Lax${secure}`;
}

export function clearRecoveryCookie(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${RECOVERY_COOKIE_NAME}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; SameSite=Lax`;
}

export function hasRecoveryCookie(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie
    .split(";")
    .some((part) => part.trim() === `${RECOVERY_COOKIE_NAME}=1`);
}

export function markRecoverySession(): void {
  recoverySessionVerified = true;
  setRecoveryCookie();
  notifyRecoveryListeners(true);
}

export function clearRecoverySession(): void {
  recoverySessionVerified = false;
  clearRecoveryCookie();
  notifyRecoveryListeners(false);
}

export function isRecoverySessionActive(): boolean {
  return recoverySessionVerified || hasRecoveryCookie();
}
