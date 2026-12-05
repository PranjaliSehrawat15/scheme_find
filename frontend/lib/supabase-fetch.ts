/**
 * Shared fetch wrapper for Supabase clients that translates transient
 * network/DNS failures into structured HTTP 502 responses so `@supabase/auth-js`
 * preserves user sessions as retryable errors instead of emitting
 * `console.error(TypeError: Failed to fetch)` floods, while `@supabase/postgrest-js`
 * fails fast (unlike 503 which triggers a 7s retry loop).
 */
export async function resilientSupabaseFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (err) {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (
      signal?.aborted ||
      (err instanceof Error &&
        (err.name === "AbortError" || (err as { code?: string }).code === "ABORT_ERR"))
    ) {
      throw err;
    }

    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const isHead = method === "HEAD";

    return new Response(
      isHead
        ? null
        : JSON.stringify({
            error: "network_unavailable",
            message: "Unable to reach server. Please check your internet connection and try again.",
            msg: "Unable to reach server. Please check your internet connection and try again.",
          }),
      {
        status: 502,
        statusText: "Bad Gateway",
        headers: isHead ? undefined : { "Content-Type": "application/json" },
      }
    );
  }
}
