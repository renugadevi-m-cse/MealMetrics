import os
import tempfile

from backend.app import create_app
from backend.auth import hash_password
from backend.database import get_connection


def _make_app():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    app = create_app(db_path=path)
    app.config["TESTING"] = True
    return app, path


def test_registration_password_hashing_and_duplicate_rejection():
    app, path = _make_app()
    client = app.test_client()
    try:
        # Invalid email
        bad_email = client.post(
            "/api/auth/register",
            json={
                "full_name": "Priya Nair",
                "email": "not-an-email",
                "password": "Password123",
                "confirm_password": "Password123",
            },
        )
        assert bad_email.status_code == 400

        # Weak password
        weak_pw = client.post(
            "/api/auth/register",
            json={
                "full_name": "Priya Nair",
                "email": "priya@canteen.edu",
                "password": "short",
                "confirm_password": "short",
            },
        )
        assert weak_pw.status_code == 400

        # Mismatched password
        mismatch = client.post(
            "/api/auth/register",
            json={
                "full_name": "Priya Nair",
                "email": "priya@canteen.edu",
                "password": "Password123",
                "confirm_password": "DifferentPassword123",
            },
        )
        assert mismatch.status_code == 400

        # Valid registration
        ok_res = client.post(
            "/api/auth/register",
            json={
                "full_name": "Priya Nair",
                "email": "Priya@Canteen.edu",
                "password": "Password123",
                "confirm_password": "Password123",
                "role": "admin",  # Server must ignore client-supplied role escalation
            },
        )
        assert ok_res.status_code == 201
        user = ok_res.get_json()["user"]
        assert user["email"] == "priya@canteen.edu"
        assert user["role"] == "manager"

        # Verify password is hashed in SQLite (never plaintext)
        conn = get_connection(path)
        try:
            row = conn.execute(
                "SELECT password_hash FROM users WHERE email = ?", ("priya@canteen.edu",)
            ).fetchone()
            assert row is not None
            assert row["password_hash"] != "Password123"
            assert row["password_hash"].startswith(("scrypt:", "pbkdf2:"))
        finally:
            conn.close()

        # Duplicate email rejected (case-insensitive)
        dup_res = client.post(
            "/api/auth/register",
            json={
                "full_name": "Priya Duplicate",
                "email": "priya@canteen.edu",
                "password": "Password123",
                "confirm_password": "Password123",
            },
        )
        assert dup_res.status_code == 409
    finally:
        os.unlink(path)


def test_login_remember_me_session_and_logout():
    app, path = _make_app()
    client = app.test_client()
    try:
        client.post(
            "/api/auth/register",
            json={
                "full_name": "Rohan Verma",
                "email": "rohan@canteen.edu",
                "password": "MySecurePass99",
                "confirm_password": "MySecurePass99",
            },
        )

        # Wrong password rejected
        bad_login = client.post(
            "/api/auth/login",
            json={"email": "rohan@canteen.edu", "password": "WrongPassword1"},
        )
        assert bad_login.status_code == 401

        # Valid login with remember_me=True
        login_res = client.post(
            "/api/auth/login",
            json={
                "email": "rohan@canteen.edu",
                "password": "MySecurePass99",
                "remember_me": True,
            },
        )
        assert login_res.status_code == 200
        login_data = login_res.get_json()
        assert login_data["remember_me"] is True
        assert login_data["user"]["full_name"] == "Rohan Verma"
        set_cookie_header = login_res.headers.get("Set-Cookie", "")
        assert "mealmetrics_session=" in set_cookie_header
        assert "HttpOnly" in set_cookie_header
        assert "Max-Age=2592000" in set_cookie_header

        # Authenticated /api/auth/me and /api/dashboard via cookie
        me_res = client.get("/api/auth/me")
        assert me_res.status_code == 200
        assert me_res.get_json()["authenticated"] is True

        dash_res = client.get("/api/dashboard")
        assert dash_res.status_code == 200

        # Cookie-authenticated mutation requires X-Requested-With header
        no_csrf = client.post(
            "/api/events",
            json={
                "title": "Blocked Without CSRF Header",
                "event_date": "2026-12-20",
                "meal_slot": "Lunch",
                "event_type": "Seminar",
            },
        )
        assert no_csrf.status_code == 403

        with_csrf = client.post(
            "/api/events",
            headers={"X-Requested-With": "MealMetrics"},
            json={
                "title": "Allowed With CSRF Header",
                "event_date": "2026-12-20",
                "meal_slot": "Lunch",
                "event_type": "Seminar",
            },
        )
        assert with_csrf.status_code == 201

        # Logout invalidates session
        logout_res = client.post(
            "/api/auth/logout",
            headers={"X-Requested-With": "MealMetrics"},
        )
        assert logout_res.status_code == 200

        after_me = client.get("/api/auth/me")
        assert after_me.status_code == 401
        after_dash = client.get("/api/dashboard")
        assert after_dash.status_code == 401
    finally:
        os.unlink(path)


def test_forgot_and_reset_password_flow():
    app, path = _make_app()
    client = app.test_client()
    try:
        client.post(
            "/api/auth/register",
            json={
                "full_name": "Ananya Iyer",
                "email": "ananya@canteen.edu",
                "password": "OldPassword123",
                "confirm_password": "OldPassword123",
            },
        )
        login_res = client.post(
            "/api/auth/login",
            json={"email": "ananya@canteen.edu", "password": "OldPassword123"},
        )
        old_token = login_res.get_json()["token"]

        # Mismatched name fails verification
        bad_forgot = client.post(
            "/api/auth/forgot-password",
            json={"email": "ananya@canteen.edu", "full_name": "Wrong Name"},
        )
        assert bad_forgot.status_code == 404

        # Matching email + full name issues reset token
        ok_forgot = client.post(
            "/api/auth/forgot-password",
            json={"email": "ananya@canteen.edu", "full_name": "Ananya Iyer"},
        )
        assert ok_forgot.status_code == 200
        reset_token = ok_forgot.get_json()["reset_token"]

        # Reset password
        reset_res = client.post(
            "/api/auth/reset-password",
            json={
                "email": "ananya@canteen.edu",
                "reset_token": reset_token,
                "new_password": "NewPassword456",
                "confirm_password": "NewPassword456",
            },
        )
        assert reset_res.status_code == 200

        # Old bearer session must be revoked
        revoked_check = client.get(
            "/api/dashboard", headers={"Authorization": f"Bearer {old_token}"}
        )
        assert revoked_check.status_code == 401

        # Old password fails, new password succeeds
        old_login = client.post(
            "/api/auth/login",
            json={"email": "ananya@canteen.edu", "password": "OldPassword123"},
        )
        assert old_login.status_code == 401

        new_login = client.post(
            "/api/auth/login",
            json={"email": "ananya@canteen.edu", "password": "NewPassword456"},
        )
        assert new_login.status_code == 200
    finally:
        os.unlink(path)


def test_protected_routes_and_manager_role_enforcement():
    app, path = _make_app()
    client = app.test_client()
    try:
        # All business GET routes reject unauthenticated access
        for endpoint in [
            "/api/dashboard",
            "/api/menu",
            "/api/datasets/summary",
            "/api/analytics",
            "/api/forecasting",
            "/api/planner",
            "/api/simulation",
            "/api/events",
            "/api/overrides",
            "/api/reports/export",
        ]:
            assert client.get(endpoint).status_code == 401, f"{endpoint} should require auth"

        # Unauthenticated mutations return 401
        assert client.post("/api/menu", json={}).status_code == 401
        assert client.post("/api/overrides", json={}).status_code == 401
        assert client.post("/api/events", json={}).status_code == 401

        # Insert a read-only viewer user to test 403 manager enforcement
        conn = get_connection(path)
        try:
            conn.execute(
                """
                INSERT INTO users (full_name, email, password_hash, role, created_at, updated_at)
                VALUES (?, ?, ?, 'viewer', '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z')
                """,
                ("Viewer User", "viewer@canteen.edu", hash_password("ViewerPass123")),
            )
            conn.commit()
        finally:
            conn.close()

        viewer_login = client.post(
            "/api/auth/login",
            json={"email": "viewer@canteen.edu", "password": "ViewerPass123"},
        )
        assert viewer_login.status_code == 200
        viewer_token = viewer_login.get_json()["token"]
        viewer_headers = {"Authorization": f"Bearer {viewer_token}"}

        # Viewer can read dashboard & data overview
        assert client.get("/api/dashboard", headers=viewer_headers).status_code == 200
        assert client.get("/api/datasets/summary", headers=viewer_headers).status_code == 200

        # Viewer cannot perform manager-only operations (403)
        assert (
            client.post("/api/menu", headers=viewer_headers, json={"item_id": "X"}).status_code
            == 403
        )
        assert (
            client.put(
                "/api/planner/settings",
                headers=viewer_headers,
                json={"shortage_penalty": 30},
            ).status_code
            == 403
        )
        assert (
            client.post("/api/overrides", headers=viewer_headers, json={}).status_code == 403
        )
        assert (
            client.post("/api/events", headers=viewer_headers, json={}).status_code == 403
        )
    finally:
        os.unlink(path)
