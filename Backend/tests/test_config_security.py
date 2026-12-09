"""Tests for configuration defaults, production secret validation, and auth hardening."""

from __future__ import annotations

from collections.abc import Iterator
import json
from types import SimpleNamespace

from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
import jwt
from pydantic import ValidationError
import pytest

import Backend.core.auth as auth_module
from Backend.config import Settings, get_settings
from Backend.main import create_app


_ISOLATED_ENV_VARS = (
    "ENVIRONMENT",
    "DEBUG",
    "ALLOWED_ORIGINS",
    "GROQ_API_KEY",
    "LLM_ENABLED",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_JWT_SECRET",
    "OCR_SPACE_API_KEY",
    "INTERNAL_API_SECRET",
)

_VALID_PROD_KWARGS = {
    "_env_file": None,
    "environment": "production",
    "debug": False,
    "allowed_origins": "https://schemefind.vercel.app",
    "supabase_url": "https://example.supabase.co",
    "supabase_service_role_key": "real_service_role_key_value",
    "internal_api_secret": "real_internal_secret_32_bytes!",
}


@pytest.fixture
def isolated_env(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Clear env vars that may come from host shell or local Backend/.env."""
    for key in _ISOLATED_ENV_VARS:
        monkeypatch.delenv(key, raising=False)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_settings_defaults_contain_no_hardcoded_urls_or_placeholders(
    isolated_env: None,
) -> None:
    settings = Settings(_env_file=None, groq_api_key="your_groq_api_key_here")

    assert settings.supabase_url == ""
    assert settings.supabase_service_role_key == ""
    assert settings.supabase_jwt_secret == ""
    assert settings.ocr_space_api_key == ""
    assert settings.internal_api_secret == ""
    assert settings.llm_active is False


@pytest.mark.parametrize(
    "missing_field",
    ["supabase_url", "supabase_service_role_key", "internal_api_secret"],
)
@pytest.mark.parametrize("bad_value", ["", "   ", "PLACEHOLDER_secret", " your_value "])
def test_production_requires_critical_secrets(
    isolated_env: None, missing_field: str, bad_value: str
) -> None:
    kwargs = {**_VALID_PROD_KWARGS, missing_field: bad_value}

    with pytest.raises(ValidationError):
        Settings(**kwargs)


@pytest.mark.parametrize(
    "bad_url",
    ["http://example.supabase.co", "https://", "ftp://example.supabase.co", "not-a-url"],
)
def test_production_rejects_insecure_or_invalid_supabase_url(
    isolated_env: None, bad_url: str
) -> None:
    kwargs = {**_VALID_PROD_KWARGS, "supabase_url": bad_url}

    with pytest.raises(ValidationError):
        Settings(**kwargs)


def test_production_normalizes_trailing_slash_on_supabase_url(
    isolated_env: None,
) -> None:
    settings = Settings(
        **{**_VALID_PROD_KWARGS, "supabase_url": "  https://example.supabase.co/  "}
    )
    assert settings.supabase_url == "https://example.supabase.co"


def test_production_rejects_placeholder_jwt_secret_and_short_internal_secret(
    isolated_env: None,
) -> None:
    with pytest.raises(ValidationError):
        Settings(**{**_VALID_PROD_KWARGS, "supabase_jwt_secret": "placeholder_jwt_secret"})

    with pytest.raises(ValidationError):
        Settings(**{**_VALID_PROD_KWARGS, "internal_api_secret": "too_short"})


@pytest.mark.parametrize(
    "bad_origins",
    [
        "",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://[::1]:3000",
        "localhost:3000",
        "ftp://schemefind.vercel.app",
    ],
)
def test_production_rejects_local_or_malformed_origins_and_debug_mode(
    isolated_env: None,
    bad_origins: str,
) -> None:
    with pytest.raises(ValidationError):
        Settings(**{**_VALID_PROD_KWARGS, "allowed_origins": bad_origins})

    with pytest.raises(ValidationError):
        Settings(**{**_VALID_PROD_KWARGS, "debug": True})


def test_production_accepts_valid_config_without_optional_keys(
    isolated_env: None,
) -> None:
    settings = Settings(**{**_VALID_PROD_KWARGS, "environment": " PRODUCTION "})

    assert settings.is_production is True
    assert settings.supabase_jwt_secret == ""
    assert settings.ocr_space_api_key == ""


def test_allowed_origins_rejects_wildcard(isolated_env: None) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, allowed_origins="*")


@pytest.mark.parametrize(
    "configured_secret,header_value",
    [
        ("", None),
        ("", ""),
        ("", "anything"),
        ("   ", "   "),
        ("placeholder_internal_api_secret", "placeholder_internal_api_secret"),
        ("top_secret_32_byte_value", None),
        ("top_secret_32_byte_value", "wrong_secret"),
        ("top_secret_32_byte_value", "héllo-non-ascii"),
    ],
)
def test_verify_internal_secret_fails_closed(
    monkeypatch: pytest.MonkeyPatch,
    configured_secret: str,
    header_value: str | None,
) -> None:
    monkeypatch.setattr(
        auth_module,
        "get_settings",
        lambda: SimpleNamespace(internal_api_secret=configured_secret),
    )

    with pytest.raises(HTTPException) as exc_info:
        auth_module.verify_internal_secret(header_value)
    assert exc_info.value.status_code == 401


def test_verify_internal_secret_accepts_matching_secret(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret = "top_secret_32_byte_value"
    monkeypatch.setattr(
        auth_module,
        "get_settings",
        lambda: SimpleNamespace(internal_api_secret=secret),
    )

    assert auth_module.verify_internal_secret(secret) is None


def test_decode_token_claims_requires_supabase_url_for_jwks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        auth_module,
        "get_settings",
        lambda: SimpleNamespace(supabase_url="", supabase_jwt_secret=""),
    )
    monkeypatch.setattr(auth_module, "_jwks_cache", None)
    monkeypatch.setattr(jwt, "get_unverified_header", lambda _t: {"alg": "ES256", "kid": "k1"})

    with pytest.raises(HTTPException) as exc_info:
        auth_module.decode_token_claims("Bearer dummy.token.value")
    assert exc_info.value.status_code == 500


def test_decode_token_claims_handles_invalid_jwk_key_and_kid_rotation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    private_key = ec.generate_private_key(ec.SECP256R1())
    jwk_dict = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(private_key.public_key()))
    jwk_dict["kid"] = "rotated-kid"
    token = jwt.encode(
        {"sub": "user-ec-1", "aud": "authenticated"},
        private_key,
        algorithm="ES256",
        headers={"kid": "rotated-kid"},
    )

    # First verify malformed/mismatched JWK turns jwt.InvalidKeyError into HTTP 401 (never 500).
    monkeypatch.setattr(
        auth_module,
        "get_settings",
        lambda: SimpleNamespace(
            supabase_url="https://mock.supabase.co", supabase_jwt_secret=""
        ),
    )
    bad_jwks = {"keys": [{"kid": "rotated-kid", "kty": "EC", "crv": "P-256", "x": "bad", "y": "bad"}]}
    monkeypatch.setattr(auth_module, "_get_jwks", lambda _url, force_refresh=False: bad_jwks)

    with pytest.raises(HTTPException) as exc_info:
        auth_module.decode_token_claims(f"Bearer {token}")
    assert exc_info.value.status_code == 401

    # Now verify stale cache triggers force_refresh=True once and succeeds with rotated key.
    calls: list[bool] = []

    def _fake_get_jwks(_url: str, force_refresh: bool = False) -> dict:
        calls.append(force_refresh)
        if not force_refresh:
            return {"keys": [{"kid": "old-kid", "kty": "EC"}]}
        return {"keys": [jwk_dict]}

    monkeypatch.setattr(auth_module, "_get_jwks", _fake_get_jwks)
    _, claims = auth_module.decode_token_claims(f"Bearer {token}")
    assert claims["sub"] == "user-ec-1"
    assert calls == [False, True]


async def test_admin_endpoint_rejects_user_metadata_and_allows_app_metadata(
    isolated_env: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jwt_secret = "test_admin_hs256_secret_at_least_32_bytes"
    monkeypatch.setattr("Backend.main.get_settings", lambda: Settings(_env_file=None))
    monkeypatch.setattr(
        auth_module,
        "get_settings",
        lambda: SimpleNamespace(
            supabase_jwt_secret=jwt_secret,
            supabase_url="https://mock.supabase.co",
        ),
    )

    app = create_app()
    user_meta_forged = jwt.encode(
        {
            "sub": "user-uuid",
            "email": "attacker@example.com",
            "user_metadata": {"is_admin": True},
            "aud": "authenticated",
        },
        jwt_secret,
        algorithm="HS256",
    )
    app_meta_admin = jwt.encode(
        {
            "sub": "admin-uuid",
            "email": "ops@example.com",
            "app_metadata": {"is_admin": True},
            "aud": "authenticated",
        },
        jwt_secret,
        algorithm="HS256",
    )

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        forged_resp = await client.post(
            "/api/admin/schemes",
            json={"scheme_id": "forged-1", "scheme_name": "Forged Scheme"},
            headers={"Authorization": f"Bearer {user_meta_forged}"},
        )
        assert forged_resp.status_code == 403

        admin_resp = await client.post(
            "/api/admin/schemes",
            json={
                "scheme_id": "admin-appmeta-1",
                "scheme_name": "Admin AppMeta Scheme",
                "scheme_category": "agriculture",
                "issuing_authority": "Admin Ministry",
                "eligibility_rules": {},
                "benefit_summary": "Summary",
                "benefit_value_estimate": "₹1000",
                "required_documents": [],
                "application_url": "https://example.gov.in",
            },
            headers={"Authorization": f"Bearer {app_meta_admin}"},
        )
        assert admin_resp.status_code == 200
        assert admin_resp.json()["status"] == "created"


async def test_cors_allows_delete_preflight_for_trusted_origin(
    isolated_env: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "Backend.main.get_settings",
        lambda: Settings(_env_file=None, allowed_origins="https://schemefind.example.com"),
    )

    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        allowed_resp = await client.options(
            "/api/user",
            headers={
                "Origin": "https://schemefind.example.com",
                "Access-Control-Request-Method": "DELETE",
                "Access-Control-Request-Headers": "Authorization, Content-Type",
            },
        )
        assert allowed_resp.status_code == 200
        assert allowed_resp.headers.get("access-control-allow-origin") == "https://schemefind.example.com"
        assert allowed_resp.headers.get("access-control-allow-credentials") == "true"
        allow_methods = {
            m.strip() for m in allowed_resp.headers.get("access-control-allow-methods", "").split(",")
        }
        assert allow_methods == {"GET", "POST", "DELETE", "OPTIONS"}

        disallowed_method_resp = await client.options(
            "/api/user",
            headers={
                "Origin": "https://schemefind.example.com",
                "Access-Control-Request-Method": "PUT",
            },
        )
        assert disallowed_method_resp.status_code == 400

        blocked_resp = await client.options(
            "/api/user",
            headers={
                "Origin": "https://evil.example.com",
                "Access-Control-Request-Method": "DELETE",
                "Access-Control-Request-Headers": "Authorization, Content-Type",
            },
        )
        assert blocked_resp.status_code == 400
        assert "access-control-allow-origin" not in blocked_resp.headers


async def test_delete_user_endpoint_and_cors_headers(
    isolated_env: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import Backend.core.supabase_client as sc

    jwt_secret = "test_delete_hs256_secret_at_least_32_bytes"
    settings_stub = Settings(
        _env_file=None,
        allowed_origins="https://schemefind.example.com",
        supabase_url="https://mock.supabase.co",
        supabase_service_role_key="mock_service_key",
        supabase_jwt_secret=jwt_secret,
    )
    monkeypatch.setattr("Backend.main.get_settings", lambda: settings_stub)
    monkeypatch.setattr(auth_module, "get_settings", lambda: settings_stub)

    app = create_app()
    user_token = jwt.encode(
        {"sub": "mocked_user_uuid", "email": "user@example.com", "aud": "authenticated"},
        jwt_secret,
        algorithm="HS256",
    )

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        unauth_resp = await client.delete(
            "/api/user",
            headers={"Origin": "https://schemefind.example.com"},
        )
        assert unauth_resp.status_code == 401
        assert "detail" in unauth_resp.json()
        assert unauth_resp.headers.get("access-control-allow-origin") == "https://schemefind.example.com"

        ok_resp = await client.delete(
            "/api/user",
            headers={
                "Origin": "https://schemefind.example.com",
                "Authorization": f"Bearer {user_token}",
            },
        )
        assert ok_resp.status_code == 200
        assert ok_resp.json()["status"] == "success"
        assert ok_resp.headers.get("access-control-allow-origin") == "https://schemefind.example.com"
        assert sc.get_service_role_client().deleted_user_ids == ["mocked_user_uuid"]

        # Verify backend 500 error shape (_error_payload's error_message) + CORS header on failure.
        def _fail_delete(_user_id: str) -> None:
            raise RuntimeError("boom")

        monkeypatch.setattr(sc.get_service_role_client().auth.admin, "delete_user", _fail_delete)
        err_resp = await client.delete(
            "/api/user",
            headers={
                "Origin": "https://schemefind.example.com",
                "Authorization": f"Bearer {user_token}",
            },
        )
        assert err_resp.status_code == 500
        assert "error_message" in err_resp.json()
        assert err_resp.headers.get("access-control-allow-origin") == "https://schemefind.example.com"


@pytest.mark.parametrize("bad_length", ["", "not-a-number", "-1", "+10", "1_000", "10 0"])
async def test_payload_size_middleware_rejects_invalid_content_length_with_400(
    isolated_env: None,
    monkeypatch: pytest.MonkeyPatch,
    bad_length: str,
) -> None:
    monkeypatch.setattr("Backend.main.get_settings", lambda: Settings(_env_file=None))
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/intake",
            content=b"{}",
            headers={"Content-Length": bad_length, "Content-Type": "application/json"},
        )
    assert resp.status_code == 400
    body = resp.json()
    assert body["processing_status"] == "error"
    assert body["error_code"] == "invalid_header"
    assert body["error_message"] == "Invalid Content-Length header."


async def test_payload_size_middleware_rejects_non_ascii_digits() -> None:
    from starlette.requests import Request
    from Backend.core.guardrails import PayloadSizeLimitMiddleware

    async def _unreachable_next(_request: Request):
        raise AssertionError("call_next should not run on invalid header")

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/intake",
        "headers": [(b"content-length", "١٢٣".encode("utf-8"))],
    }
    middleware = PayloadSizeLimitMiddleware(app=lambda s, r, se: None)
    resp = await middleware.dispatch(Request(scope), _unreachable_next)
    assert resp.status_code == 400


async def test_payload_size_middleware_enforces_route_limits_and_boundaries(
    isolated_env: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("Backend.main.get_settings", lambda: Settings(_env_file=None))
    app = create_app()
    transport = ASGITransport(app=app)
    two_mb = 2 * 1024 * 1024
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        zero_resp = await client.post(
            "/api/intake",
            content=b"",
            headers={"Content-Length": "0", "Content-Type": "application/json"},
        )
        assert zero_resp.status_code == 401

        exact_limit_resp = await client.post(
            "/api/intake",
            content=b"{}",
            headers={"Content-Length": str(two_mb), "Content-Type": "application/json"},
        )
        assert exact_limit_resp.status_code == 401

        over_limit_resp = await client.post(
            "/api/intake",
            content=b"{}",
            headers={"Content-Length": str(two_mb + 1), "Content-Type": "application/json"},
        )
        assert over_limit_resp.status_code == 413
        over_body = over_limit_resp.json()
        assert over_body["processing_status"] == "error"
        assert over_body["error_code"] == "payload_too_large"
        assert "2MB" in over_body["error_message"]

        # /api/documents/upload allows up to 11MB (for 10MB files + multipart headers).
        upload_5mb_resp = await client.post(
            "/api/documents/upload",
            content=b"{}",
            headers={"Content-Length": str(5 * 1024 * 1024)},
        )
        assert upload_5mb_resp.status_code == 401

        upload_over_resp = await client.post(
            "/api/documents/upload",
            content=b"{}",
            headers={"Content-Length": str(12 * 1024 * 1024)},
        )
        assert upload_over_resp.status_code == 413
        assert upload_over_resp.json()["error_code"] == "payload_too_large"
