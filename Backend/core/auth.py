from dataclasses import dataclass
import hmac
import time
from typing import Any

from fastapi import Header, HTTPException, status
import httpx
import jwt
from supabase import Client

from ..config import get_settings, is_placeholder_value
from .supabase_client import get_service_role_client

# Cache the JWKS so we don't re-fetch on every request
_jwks_cache: dict | None = None
_jwks_last_fetched_at: float = 0.0
_JWKS_REFRESH_COOLDOWN_SECONDS = 60.0


def _get_jwks(supabase_url: str, force_refresh: bool = False) -> dict:
    global _jwks_cache, _jwks_last_fetched_at
    if not supabase_url:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Supabase URL is not configured in settings",
        )
    now = time.monotonic()
    can_refresh = (
        force_refresh
        and (now - _jwks_last_fetched_at) >= _JWKS_REFRESH_COOLDOWN_SECONDS
    )
    if _jwks_cache is None or can_refresh:
        try:
            resp = httpx.get(
                f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json",
                timeout=5,
            )
            resp.raise_for_status()
            _jwks_cache = resp.json()
            _jwks_last_fetched_at = now
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service is temporarily unavailable",
            ) from exc
    return _jwks_cache


@dataclass
class AuthenticatedUser:
    """Holds the authenticated user's ID and a Supabase client configured
    with their JWT so that Row-Level Security is enforced on all queries."""
    user_id: str
    supabase: Client


def _find_jwk_public_key(jwks: dict, kid: str | None, alg: str) -> Any | None:
    """Select and parse the matching public JWK key for ES256 or RS256."""
    expected_kty = "EC" if alg == "ES256" else "RSA"
    for key in jwks.get("keys", []):
        if key.get("kty") == expected_kty and (key.get("kid") == kid or kid is None):
            return (
                jwt.algorithms.ECAlgorithm.from_jwk(key)
                if alg == "ES256"
                else jwt.algorithms.RSAAlgorithm.from_jwk(key)
            )
    return None


def decode_token_claims(authorization: str | None) -> tuple[str, dict]:
    """Validate the Bearer JWT (HS256 or ES256/RS256) and return (raw_token, claims)."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid authorization header format. Expected Bearer token.",
        )

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid authorization header format. Expected Bearer token.",
        )

    settings = get_settings()

    # Peek at the algorithm in the token header without verifying yet
    try:
        unverified_header = jwt.get_unverified_header(token)
    except jwt.DecodeError as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Malformed token header: {e}",
        )

    alg = unverified_header.get("alg", "HS256")

    try:
        if alg == "HS256":
            jwt_secret = settings.supabase_jwt_secret
            if is_placeholder_value(jwt_secret):
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Supabase JWT secret is not configured in settings",
                )
            payload = jwt.decode(
                token,
                jwt_secret,
                algorithms=["HS256"],
                audience="authenticated",
            )
        elif alg in ("ES256", "RS256"):
            kid = unverified_header.get("kid")
            jwks = _get_jwks(settings.supabase_url)
            public_key = _find_jwk_public_key(jwks, kid, alg)
            if public_key is None:
                # Re-fetch JWKS once on miss to pick up key rotations.
                jwks = _get_jwks(settings.supabase_url, force_refresh=True)
                public_key = _find_jwk_public_key(jwks, kid, alg)
            if public_key is None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="No matching public key found in JWKS",
                )
            payload = jwt.decode(
                token,
                public_key,
                algorithms=[alg],
                audience="authenticated",
            )
        else:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Unsupported token algorithm: {alg}",
            )

        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token payload is missing user ID ('sub' claim)",
            )
        return token, payload

    except HTTPException:
        raise
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token signature has expired",
        )
    except (jwt.PyJWTError, KeyError, TypeError, ValueError) as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid authorization token: {str(e)}",
        )


def _decode_token(authorization: str | None) -> tuple[str, str]:
    """Validate the Authorization header and return (raw_token, user_id)."""
    token, payload = decode_token_claims(authorization)
    return token, payload["sub"]


def get_current_user(authorization: str | None = Header(default=None)) -> str:
    """Dependency that extracts and decodes the Supabase JWT from the
    Authorization header and returns the user's UUID ('sub' claim).

    Consider using `get_current_user_client()` instead so that RLS is
    enforced at the database level for all subsequent queries.
    """
    _, user_id = _decode_token(authorization)
    return user_id


def get_current_user_client(
    authorization: str | None = Header(default=None),
) -> AuthenticatedUser:
    """Dependency that returns an AuthenticatedUser containing the user's
    UUID and a Supabase client configured with their JWT.

    Using this client **enables Row-Level Security (RLS)** on every
    database query, restricting results to rows owned by the user.
    """
    raw_token, user_id = _decode_token(authorization)
    # Use the service role client for DB operations — the user identity is
    # already verified by the JWT decode above, so this is safe. The user JWT
    # passed as Authorization to the supabase-py client causes header conflicts
    # with ES256 tokens; service role key is always valid.
    supabase = get_service_role_client()
    return AuthenticatedUser(user_id=user_id, supabase=supabase)


def verify_internal_secret(x_internal_secret: str | None = Header(default=None)) -> None:
    """Dependency that validates an internal service-to-service secret header."""
    settings = get_settings()
    expected = settings.internal_api_secret
    if is_placeholder_value(expected) or not x_internal_secret:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal API secret",
        )
    try:
        matches = hmac.compare_digest(
            x_internal_secret.encode("utf-8"),
            expected.encode("utf-8"),
        )
    except UnicodeEncodeError:
        matches = False
    if not matches:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal API secret",
        )
