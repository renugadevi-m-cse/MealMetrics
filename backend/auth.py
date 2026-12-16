import hashlib
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from functools import wraps
from typing import Any, Callable
from urllib.parse import urlparse

from flask import Response, g, jsonify, request
from werkzeug.http import dump_cookie
from werkzeug.security import check_password_hash, generate_password_hash

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SESSION_COOKIE_NAME = "mealmetrics_session"
REMEMBER_ME_DAYS = 30
DEFAULT_SESSION_HOURS = 12
RESET_TOKEN_MINUTES = 15


def normalize_email(raw: Any) -> str:
    return str(raw or "").strip().lower()


def validate_email(email: str) -> bool:
    return bool(email) and len(email) <= 254 and bool(EMAIL_RE.match(email))


def validate_password(password: Any) -> tuple[bool, str | None]:
    if not isinstance(password, str) or not password.strip():
        return False, "Password is required."
    if len(password) < 8:
        return False, "Password must be at least 8 characters long."
    if len(password) > 128:
        return False, "Password cannot exceed 128 characters."
    return True, None


def hash_password(password: str) -> str:
    return generate_password_hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    if not password_hash or not isinstance(password, str):
        return False
    return check_password_hash(password_hash, password)


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def is_https_request() -> bool:
    if request.is_secure:
        return True
    forwarded_proto = request.headers.get("X-Forwarded-Proto", "")
    first_proto = forwarded_proto.split(",")[0].strip().lower()
    return first_proto == "https"


def set_session_cookie(response: Response, raw_token: str, remember_me: bool) -> Response:
    max_age = REMEMBER_ME_DAYS * 86400 if remember_me else None
    if is_https_request():
        cookie_val = dump_cookie(
            SESSION_COOKIE_NAME,
            raw_token,
            max_age=max_age,
            path="/",
            secure=True,
            httponly=True,
            samesite="None",
        )
        if "Partitioned" not in cookie_val:
            cookie_val = f"{cookie_val}; Partitioned"
        response.headers.add("Set-Cookie", cookie_val)
    else:
        response.set_cookie(
            SESSION_COOKIE_NAME,
            raw_token,
            max_age=max_age,
            path="/",
            secure=False,
            httponly=True,
            samesite="Lax",
        )
    return response


def clear_session_cookie(response: Response) -> Response:
    if is_https_request():
        cookie_val = dump_cookie(
            SESSION_COOKIE_NAME,
            "",
            max_age=0,
            expires=0,
            path="/",
            secure=True,
            httponly=True,
            samesite="None",
        )
        if "Partitioned" not in cookie_val:
            cookie_val = f"{cookie_val}; Partitioned"
        response.headers.add("Set-Cookie", cookie_val)
    else:
        response.set_cookie(
            SESSION_COOKIE_NAME,
            "",
            max_age=0,
            expires=0,
            path="/",
            secure=False,
            httponly=True,
            samesite="Lax",
        )
    return response


def create_session(
    conn: sqlite3.Connection, user_id: int, remember_me: bool = False
) -> tuple[str, str]:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_token(raw_token)
    now = _utc_now()
    delta = timedelta(days=REMEMBER_ME_DAYS) if remember_me else timedelta(hours=DEFAULT_SESSION_HOURS)
    expires_at = (now + delta).isoformat()
    conn.execute(
        """
        INSERT INTO auth_sessions (token_hash, user_id, remember_me, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (token_hash, user_id, 1 if remember_me else 0, now.isoformat(), expires_at),
    )
    conn.commit()
    return raw_token, expires_at


def extract_raw_token() -> tuple[str | None, str | None]:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        if token:
            return token, "bearer"
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_token:
        return cookie_token.strip(), "cookie"
    return None, None


def _verify_cookie_csrf() -> bool:
    if request.headers.get("X-Requested-With") != "MealMetrics":
        return False
    origin = request.headers.get("Origin")
    if origin:
        parsed_origin = urlparse(origin).netloc.lower()
        forwarded_host = request.headers.get("X-Forwarded-Host", "").split(",")[0].strip().lower()
        expected_host = forwarded_host or request.host.lower()
        if parsed_origin and expected_host and parsed_origin != expected_host:
            return False
    return True


def serialize_user(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "full_name": str(row["full_name"]),
        "email": str(row["email"]),
        "role": str(row["role"]),
        "created_at": str(row["created_at"]),
    }


def get_authenticated_user(conn: sqlite3.Connection) -> tuple[dict[str, Any] | None, str | None]:
    raw_token, auth_source = extract_raw_token()
    if not raw_token or not auth_source:
        return None, None

    if auth_source == "cookie" and request.method in ("POST", "PUT", "PATCH", "DELETE"):
        if not _verify_cookie_csrf():
            return None, "csrf_failed"

    token_hash = hash_token(raw_token)
    row = conn.execute(
        """
        SELECT
            s.token_hash,
            s.expires_at,
            s.remember_me,
            u.id,
            u.full_name,
            u.email,
            u.role,
            u.created_at
        FROM auth_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
        """,
        (token_hash,),
    ).fetchone()

    if not row:
        return None, None

    try:
        expires_at = datetime.fromisoformat(str(row["expires_at"]))
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
    except ValueError:
        conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (token_hash,))
        conn.commit()
        return None, None

    if expires_at <= _utc_now():
        conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (token_hash,))
        conn.commit()
        return None, None

    return serialize_user(row), auth_source


def make_auth_decorators(db_getter: Callable[[], sqlite3.Connection]):
    def require_auth(fn: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            conn = db_getter()
            try:
                user, err_reason = get_authenticated_user(conn)
            finally:
                conn.close()

            if err_reason == "csrf_failed":
                return jsonify({"error": "Invalid request origin or CSRF header."}), 403
            if not user:
                return jsonify({"error": "Authentication required."}), 401

            g.current_user = user
            return fn(*args, **kwargs)

        return wrapper

    def require_manager(fn: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(fn)
        @require_auth
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            user = getattr(g, "current_user", None)
            if not user or user.get("role") not in ("manager", "admin"):
                return jsonify({"error": "Manager privileges required for this operation."}), 403
            return fn(*args, **kwargs)

        return wrapper

    return require_auth, require_manager


def create_password_reset_token(conn: sqlite3.Connection, user_id: int) -> str:
    raw_token = secrets.token_urlsafe(24)
    token_hash = hash_token(raw_token)
    now = _utc_now()
    expires_at = (now + timedelta(minutes=RESET_TOKEN_MINUTES)).isoformat()

    conn.execute("UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0", (user_id,))
    conn.execute(
        """
        INSERT INTO password_resets (user_id, token_hash, expires_at, used, created_at)
        VALUES (?, ?, ?, 0, ?)
        """,
        (user_id, token_hash, expires_at, now.isoformat()),
    )
    conn.commit()
    return raw_token
