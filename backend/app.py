import io
import json
import os
import sqlite3
from datetime import datetime, timezone
from typing import Any

from flask import Flask, Response, g, jsonify, make_response, request, send_file

from backend.auth import (
    clear_session_cookie,
    create_password_reset_token,
    create_session,
    extract_raw_token,
    get_authenticated_user,
    hash_password,
    hash_token,
    make_auth_decorators,
    normalize_email,
    serialize_user,
    set_session_cookie,
    validate_email,
    validate_password,
    verify_password,
)
from backend.database import (
    ensure_initialized,
    get_connection,
    get_db_path,
    seed_synthetic_data,
)
from backend.forecasting import apply_censoring_correction, forecast_for_date, load_sales_dataframe
from backend.planner import (
    build_preparation_plan,
    evaluate_quantity_cost,
    get_shortage_penalty_setting,
)
from backend.reports import (
    generate_csv_report,
    generate_pdf_report,
    get_dataset_origin_summary,
)
from backend.validation import validate_and_ingest_csv


def _default_target_date(conn: sqlite3.Connection) -> str:
    row = conn.execute(
        "SELECT value FROM planner_settings WHERE key = 'target_date'"
    ).fetchone()
    if row and row["value"]:
        return str(row["value"])
    return "2026-12-15"


def create_app(db_path: str | None = None) -> Flask:
    app = Flask(__name__)
    app.config["DB_PATH"] = db_path or get_db_path()

    ensure_initialized(app.config["DB_PATH"])

    def db() -> sqlite3.Connection:
        return get_connection(app.config["DB_PATH"])

    require_auth, require_manager = make_auth_decorators(db)

    @app.after_request
    def apply_security_headers(response: Response) -> Response:
        if request.path.startswith("/api/auth"):
            response.headers["Cache-Control"] = "no-store"
        response.headers.add("Vary", "Cookie")
        response.headers.add("Vary", "Authorization")
        return response

    @app.get("/api/health")
    def health() -> Any:
        return jsonify({"status": "ok", "service": "mealmetrics", "project": "Smart Canteen Food Waste Planner"})

    # ------------------------------------------------------------------
    # 0. Authentication & Session Management
    # ------------------------------------------------------------------
    @app.post("/api/auth/register")
    def register() -> Any:
        payload = request.get_json(silent=True) or {}
        full_name = str(payload.get("full_name") or "").strip()
        email = normalize_email(payload.get("email"))
        password = payload.get("password")
        confirm_password = payload.get("confirm_password")

        if len(full_name) < 2 or len(full_name) > 100:
            return jsonify({"error": "Full name must be between 2 and 100 characters."}), 400
        if not validate_email(email):
            return jsonify({"error": "Please provide a valid email address."}), 400

        valid_pw, pw_err = validate_password(password)
        if not valid_pw:
            return jsonify({"error": pw_err}), 400

        if confirm_password is not None and password != confirm_password:
            return jsonify({"error": "Passwords do not match."}), 400

        now_iso = datetime.now(timezone.utc).isoformat()
        pw_hash = hash_password(str(password))

        conn = db()
        try:
            existing = conn.execute(
                "SELECT id FROM users WHERE email = ?", (email,)
            ).fetchone()
            if existing:
                return jsonify({"error": "An account with this email address already exists."}), 409

            cur = conn.execute(
                """
                INSERT INTO users (full_name, email, password_hash, role, created_at, updated_at)
                VALUES (?, ?, ?, 'manager', ?, ?)
                """,
                (full_name, email, pw_hash, now_iso, now_iso),
            )
            conn.commit()
            user_row = conn.execute(
                "SELECT id, full_name, email, role, created_at FROM users WHERE id = ?",
                (cur.lastrowid,),
            ).fetchone()
            return jsonify(
                {
                    "ok": True,
                    "user": serialize_user(user_row),
                    "message": "Account created successfully. You can now sign in.",
                }
            ), 201
        finally:
            conn.close()

    @app.post("/api/auth/login")
    def login() -> Any:
        payload = request.get_json(silent=True) or {}
        email = normalize_email(payload.get("email"))
        password = payload.get("password")
        remember_me = bool(payload.get("remember_me", False))

        if not validate_email(email) or not isinstance(password, str) or not password:
            return jsonify({"error": "Email and password are required."}), 400

        conn = db()
        try:
            user_row = conn.execute(
                "SELECT * FROM users WHERE email = ?", (email,)
            ).fetchone()
            if not user_row or not verify_password(str(user_row["password_hash"]), password):
                return jsonify({"error": "Invalid email address or password."}), 401

            raw_token, expires_at = create_session(conn, int(user_row["id"]), remember_me=remember_me)
            resp = make_response(
                jsonify(
                    {
                        "ok": True,
                        "user": serialize_user(user_row),
                        "token": raw_token,
                        "expires_at": expires_at,
                        "remember_me": remember_me,
                    }
                ),
                200,
            )
            return set_session_cookie(resp, raw_token, remember_me=remember_me)
        finally:
            conn.close()

    @app.post("/api/auth/logout")
    def logout() -> Any:
        raw_token, auth_source = extract_raw_token()
        conn = db()
        try:
            if auth_source == "cookie":
                # Verify custom header on cookie-authenticated logout
                if request.headers.get("X-Requested-With") != "MealMetrics":
                    return jsonify({"error": "Invalid request header."}), 403
            if raw_token:
                conn.execute(
                    "DELETE FROM auth_sessions WHERE token_hash = ?",
                    (hash_token(raw_token),),
                )
                conn.commit()
        finally:
            conn.close()

        resp = make_response(jsonify({"ok": True}), 200)
        return clear_session_cookie(resp)

    @app.get("/api/auth/me")
    def auth_me() -> Any:
        conn = db()
        try:
            user, _ = get_authenticated_user(conn)
            if not user:
                return jsonify({"authenticated": False, "user": None}), 401
            return jsonify({"authenticated": True, "user": user}), 200
        finally:
            conn.close()

    @app.post("/api/auth/forgot-password")
    def forgot_password() -> Any:
        payload = request.get_json(silent=True) or {}
        email = normalize_email(payload.get("email"))
        full_name = str(payload.get("full_name") or "").strip()

        if not validate_email(email) or not full_name:
            return jsonify({"error": "Registered email address and full name are required."}), 400

        conn = db()
        try:
            user_row = conn.execute(
                "SELECT id, full_name, email FROM users WHERE email = ?", (email,)
            ).fetchone()
            if not user_row or str(user_row["full_name"]).strip().lower() != full_name.lower():
                return jsonify({"error": "No account matched that email address and full name."}), 404

            reset_token = create_password_reset_token(conn, int(user_row["id"]))
            return jsonify(
                {
                    "ok": True,
                    "reset_token": reset_token,
                    "expires_in_minutes": 15,
                    "message": "Account verified. Enter your new password below.",
                }
            ), 200
        finally:
            conn.close()

    @app.post("/api/auth/reset-password")
    def reset_password() -> Any:
        payload = request.get_json(silent=True) or {}
        email = normalize_email(payload.get("email"))
        reset_token = str(payload.get("reset_token") or "").strip()
        new_password = payload.get("new_password")
        confirm_password = payload.get("confirm_password")

        if not validate_email(email) or not reset_token:
            return jsonify({"error": "Email and reset verification token are required."}), 400

        valid_pw, pw_err = validate_password(new_password)
        if not valid_pw:
            return jsonify({"error": pw_err}), 400
        if confirm_password is not None and new_password != confirm_password:
            return jsonify({"error": "Passwords do not match."}), 400

        token_hash = hash_token(reset_token)
        now_utc = datetime.now(timezone.utc)
        conn = db()
        try:
            user_row = conn.execute(
                "SELECT id FROM users WHERE email = ?", (email,)
            ).fetchone()
            if not user_row:
                return jsonify({"error": "Invalid or expired reset request."}), 400

            reset_row = conn.execute(
                """
                SELECT id, expires_at
                FROM password_resets
                WHERE user_id = ? AND token_hash = ? AND used = 0
                ORDER BY id DESC LIMIT 1
                """,
                (int(user_row["id"]), token_hash),
            ).fetchone()
            if not reset_row:
                return jsonify({"error": "Invalid or expired reset token."}), 400

            expires_at = datetime.fromisoformat(str(reset_row["expires_at"]))
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at <= now_utc:
                conn.execute("UPDATE password_resets SET used = 1 WHERE id = ?", (int(reset_row["id"]),))
                conn.commit()
                return jsonify({"error": "Reset token has expired. Please request a new recovery code."}), 400

            new_hash = hash_password(str(new_password))
            conn.execute(
                "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
                (new_hash, now_utc.isoformat(), int(user_row["id"])),
            )
            conn.execute("UPDATE password_resets SET used = 1 WHERE id = ?", (int(reset_row["id"]),))
            conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (int(user_row["id"]),))
            conn.commit()
            return jsonify(
                {
                    "ok": True,
                    "message": "Your password has been updated. Please sign in with your new password.",
                }
            ), 200
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 1. Dashboard Overview
    # ------------------------------------------------------------------
    @app.get("/api/dashboard")
    @require_auth
    def get_dashboard() -> Any:
        conn = db()
        try:
            target_date = request.args.get("target_date") or _default_target_date(conn)
            meal_slot = request.args.get("meal_slot", "All")
            shortage_penalty = get_shortage_penalty_setting(conn)

            total_menu_items = int(
                conn.execute("SELECT COUNT(*) FROM menu_items WHERE active = 1").fetchone()[0]
            )
            origin = get_dataset_origin_summary(conn)
            df = load_sales_dataframe(conn)

            plan = build_preparation_plan(conn, target_date, meal_slot)
            predicted_demand_total = round(
                sum(float(i["predicted_demand"]) for i in plan["items"]), 1
            )
            recommended_prep_total = int(
                sum(int(i["final_qty"]) for i in plan["items"])
            )

            if df.empty:
                return jsonify(
                    {
                        "total_menu_items": total_menu_items,
                        "target_date": target_date,
                        "latest_service_date": None,
                        "shortage_penalty": shortage_penalty,
                        "dataset_origin": origin,
                        "summary": {
                            "predicted_demand": predicted_demand_total,
                            "recommended_prep": recommended_prep_total,
                            "prepared_qty": 0,
                            "sold_qty": 0,
                            "leftover_qty": 0,
                            "waste_cost": 0.0,
                            "lost_sales_cost": 0.0,
                            "censored_stockout_events": 0,
                        },
                        "stockout_alerts": [],
                        "recent_daily_trend": [],
                        "active_events": plan["active_events"],
                    }
                )

            if meal_slot != "All":
                slot_df = df[df["meal_slot"] == meal_slot].copy()
            else:
                slot_df = df.copy()

            if slot_df.empty:
                slot_df = df.copy()

            latest_date = str(slot_df["service_date"].max())
            # Aggregate last 7 service days for operational KPIs and latest day snapshot
            unique_dates = sorted(slot_df["service_date"].unique())
            recent_7_dates = set(unique_dates[-7:])
            recent_df = slot_df[slot_df["service_date"].isin(recent_7_dates)].copy()
            latest_df = slot_df[slot_df["service_date"] == latest_date].copy()

            # Compute realized waste & censoring-estimated lost sales
            latest_df["waste_cost"] = latest_df["leftover_units"] * latest_df["prep_cost"]
            latest_df["lost_sales_cost"] = (
                latest_df["unmet_demand_est"]
                * ((latest_df["selling_price"] - latest_df["prep_cost"]).clip(lower=0.0) + shortage_penalty)
            )

            recent_df["waste_cost"] = recent_df["leftover_units"] * recent_df["prep_cost"]
            recent_df["lost_sales_cost"] = (
                recent_df["unmet_demand_est"]
                * ((recent_df["selling_price"] - recent_df["prep_cost"]).clip(lower=0.0) + shortage_penalty)
            )

            # Stock-out alerts: items that sold out recently OR have high predicted stockout risk
            censored_recent = recent_df[recent_df["is_censored"]]
            alerts: list[dict[str, Any]] = []
            for item_id, grp in censored_recent.groupby("item_id"):
                latest_hit = grp.sort_values("service_date").iloc[-1]
                alerts.append(
                    {
                        "item_id": str(item_id),
                        "item_name": str(latest_hit["item_name"]),
                        "meal_slot": str(latest_hit["meal_slot"]),
                        "last_stockout_date": str(latest_hit["service_date"]),
                        "stockout_days_7d": int(len(grp)),
                        "observed_sold": int(latest_hit["units_sold"]),
                        "estimated_latent_demand": round(float(latest_hit["latent_demand"]), 1),
                        "unmet_demand_est": round(float(latest_hit["unmet_demand_est"]), 1),
                        "est_lost_sales_cost": round(float(latest_hit["lost_sales_cost"]), 2),
                    }
                )
            alerts.sort(key=lambda x: (-x["stockout_days_7d"], -x["est_lost_sales_cost"]))

            # 14-day daily chart series
            last_14_dates = set(unique_dates[-14:])
            trend_df = slot_df[slot_df["service_date"].isin(last_14_dates)]
            daily_grp = (
                trend_df.groupby("service_date", as_index=False)
                .agg(
                    prepared=("units_prepared", "sum"),
                    sold=("units_sold", "sum"),
                    leftover=("leftover_units", "sum"),
                    latent_demand=("latent_demand", "sum"),
                )
                .sort_values("service_date")
            )
            recent_daily_trend = [
                {
                    "date": str(r["service_date"]),
                    "prepared": int(r["prepared"]),
                    "sold": int(r["sold"]),
                    "leftover": int(r["leftover"]),
                    "latent_demand": round(float(r["latent_demand"]), 1),
                }
                for _, r in daily_grp.iterrows()
            ]

            return jsonify(
                {
                    "total_menu_items": total_menu_items,
                    "target_date": target_date,
                    "latest_service_date": latest_date,
                    "shortage_penalty": shortage_penalty,
                    "dataset_origin": origin,
                    "summary": {
                        "predicted_demand": predicted_demand_total,
                        "recommended_prep": recommended_prep_total,
                        "prepared_qty": int(latest_df["units_prepared"].sum()),
                        "sold_qty": int(latest_df["units_sold"].sum()),
                        "leftover_qty": int(latest_df["leftover_units"].sum()),
                        "waste_cost": round(float(latest_df["waste_cost"].sum()), 2),
                        "lost_sales_cost": round(float(latest_df["lost_sales_cost"].sum()), 2),
                        "window_7d_prepared": int(recent_df["units_prepared"].sum()),
                        "window_7d_sold": int(recent_df["units_sold"].sum()),
                        "window_7d_leftover": int(recent_df["units_leftover"].sum())
                        if "units_leftover" in recent_df
                        else int(recent_df["leftover_units"].sum()),
                        "window_7d_waste_cost": round(float(recent_df["waste_cost"].sum()), 2),
                        "window_7d_lost_sales_cost": round(float(recent_df["lost_sales_cost"].sum()), 2),
                        "censored_stockout_events": int(censored_recent.shape[0]),
                    },
                    "stockout_alerts": alerts,
                    "recent_daily_trend": recent_daily_trend,
                    "active_events": plan["active_events"],
                    "policies": plan["policies"],
                }
            )
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 2. Menu Management
    # ------------------------------------------------------------------
    @app.get("/api/menu")
    @require_auth
    def list_menu() -> Any:
        conn = db()
        try:
            rows = conn.execute(
                "SELECT * FROM menu_items WHERE active = 1 ORDER BY item_id ASC"
            ).fetchall()
            return jsonify({"items": [dict(r) for r in rows]})
        finally:
            conn.close()

    @app.post("/api/menu")
    @require_manager
    def create_menu_item() -> Any:
        payload = request.get_json(silent=True) or {}
        required = ["item_id", "name", "category", "meal_slot", "selling_price", "prep_cost", "shelf_life_hours"]
        missing = [f for f in required if payload.get(f) in (None, "")]
        if missing:
            return jsonify({"error": f"Missing required fields: {', '.join(missing)}"}), 400

        try:
            selling_price = float(payload["selling_price"])
            prep_cost = float(payload["prep_cost"])
            shelf_life_hours = float(payload["shelf_life_hours"])
            shortage_penalty = float(payload.get("default_shortage_penalty", 20.00))
            max_safe_prep = int(payload.get("max_safe_prep", 200))
        except (TypeError, ValueError):
            return jsonify({"error": "Numeric fields must be valid numbers."}), 400

        if selling_price <= 0 or prep_cost < 0 or shelf_life_hours <= 0 or max_safe_prep <= 0:
            return jsonify({"error": "Prices, shelf life, and max safe prep must be positive."}), 400

        # Food safety rule: <= 4h items cannot carry over
        allow_carryover = 1 if (shelf_life_hours > 4.0 and bool(payload.get("allow_carryover", False))) else 0
        storage_type = str(payload.get("storage_type") or ("Chilled" if shelf_life_hours > 6 else "Hot Hold"))
        item_id = str(payload["item_id"]).strip().upper()
        now_iso = datetime.now().isoformat(timespec="seconds")

        conn = db()
        try:
            existing = conn.execute("SELECT item_id FROM menu_items WHERE item_id = ?", (item_id,)).fetchone()
            if existing:
                return jsonify({"error": f"Menu item '{item_id}' already exists."}), 409

            conn.execute(
                """
                INSERT INTO menu_items (
                    item_id, name, category, meal_slot, selling_price, prep_cost,
                    default_shortage_penalty, shelf_life_hours, storage_type,
                    allow_carryover, max_safe_prep, active, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    item_id,
                    str(payload["name"]).strip(),
                    str(payload["category"]).strip(),
                    str(payload["meal_slot"]).strip(),
                    selling_price,
                    prep_cost,
                    shortage_penalty,
                    shelf_life_hours,
                    storage_type,
                    allow_carryover,
                    max_safe_prep,
                    now_iso,
                ),
            )
            conn.commit()
            created = conn.execute("SELECT * FROM menu_items WHERE item_id = ?", (item_id,)).fetchone()
            return jsonify({"item": dict(created)}), 201
        finally:
            conn.close()

    @app.put("/api/menu/<item_id>")
    @require_manager
    def update_menu_item(item_id: str) -> Any:
        payload = request.get_json(silent=True) or {}
        conn = db()
        try:
            existing = conn.execute("SELECT * FROM menu_items WHERE item_id = ?", (item_id,)).fetchone()
            if not existing:
                return jsonify({"error": f"Menu item '{item_id}' not found."}), 404

            cur = dict(existing)
            try:
                selling_price = float(payload.get("selling_price", cur["selling_price"]))
                prep_cost = float(payload.get("prep_cost", cur["prep_cost"]))
                shelf_life_hours = float(payload.get("shelf_life_hours", cur["shelf_life_hours"]))
                shortage_penalty = float(payload.get("default_shortage_penalty", cur["default_shortage_penalty"]))
                max_safe_prep = int(payload.get("max_safe_prep", cur["max_safe_prep"]))
            except (TypeError, ValueError):
                return jsonify({"error": "Numeric fields must be valid numbers."}), 400

            if selling_price <= 0 or prep_cost < 0 or shelf_life_hours <= 0 or max_safe_prep <= 0:
                return jsonify({"error": "Invalid numeric values for menu item."}), 400

            req_carry = payload.get("allow_carryover", bool(cur["allow_carryover"]))
            allow_carryover = 1 if (shelf_life_hours > 4.0 and bool(req_carry)) else 0

            conn.execute(
                """
                UPDATE menu_items SET
                    name = ?, category = ?, meal_slot = ?, selling_price = ?,
                    prep_cost = ?, default_shortage_penalty = ?, shelf_life_hours = ?,
                    storage_type = ?, allow_carryover = ?, max_safe_prep = ?
                WHERE item_id = ?
                """,
                (
                    str(payload.get("name", cur["name"])).strip(),
                    str(payload.get("category", cur["category"])).strip(),
                    str(payload.get("meal_slot", cur["meal_slot"])).strip(),
                    selling_price,
                    prep_cost,
                    shortage_penalty,
                    shelf_life_hours,
                    str(payload.get("storage_type", cur["storage_type"])).strip(),
                    allow_carryover,
                    max_safe_prep,
                    item_id,
                ),
            )
            conn.commit()
            updated = conn.execute("SELECT * FROM menu_items WHERE item_id = ?", (item_id,)).fetchone()
            return jsonify({"item": dict(updated)})
        finally:
            conn.close()

    @app.delete("/api/menu/<item_id>")
    @require_manager
    def delete_menu_item(item_id: str) -> Any:
        conn = db()
        try:
            existing = conn.execute("SELECT * FROM menu_items WHERE item_id = ?", (item_id,)).fetchone()
            if not existing:
                return jsonify({"error": f"Menu item '{item_id}' not found."}), 404
            conn.execute("DELETE FROM menu_items WHERE item_id = ?", (item_id,))
            conn.commit()
            return jsonify({"deleted": True, "item_id": item_id})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 3. Data Overview & Dataset Processing
    # ------------------------------------------------------------------
    @app.get("/api/datasets/summary")
    @require_auth
    def dataset_summary() -> Any:
        conn = db()
        try:
            origin = get_dataset_origin_summary(conn)
            total_menu_items = int(
                conn.execute("SELECT COUNT(*) FROM menu_items WHERE active = 1").fetchone()[0]
            )
            stats = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_rows,
                    SUM(stockout_censored) AS censored_rows,
                    SUM(reconciled) AS reconciled_rows,
                    MIN(service_date) AS min_date,
                    MAX(service_date) AS max_date
                FROM sales_records
                """
            ).fetchone()
            uploads = conn.execute(
                "SELECT * FROM upload_logs ORDER BY uploaded_at DESC LIMIT 15"
            ).fetchall()
            latest_upload_row = conn.execute(
                "SELECT MAX(uploaded_at) AS latest_upload FROM upload_logs"
            ).fetchone()
            latest_event_row = conn.execute(
                "SELECT MAX(updated_at) AS latest_event FROM events"
            ).fetchone()
            recent_records = conn.execute(
                """
                SELECT s.*, m.name AS item_name
                FROM sales_records s
                JOIN menu_items m ON m.item_id = s.item_id
                ORDER BY s.service_date DESC, s.meal_slot ASC, s.item_id ASC
                LIMIT 40
                """
            ).fetchall()

            df = load_sales_dataframe(conn)
            if df.empty:
                historical_demand = {
                    "active_days": 0,
                    "total_prepared": 0,
                    "total_sold": 0,
                    "total_leftover": 0,
                    "avg_daily_sold": 0.0,
                    "avg_daily_latent": 0.0,
                }
            else:
                daily_totals = df.groupby("service_date", as_index=False).agg(
                    units_sold=("units_sold", "sum"),
                    latent_demand=("latent_demand", "sum"),
                )
                historical_demand = {
                    "active_days": int(df["service_date"].nunique()),
                    "total_prepared": int(df["units_prepared"].sum()),
                    "total_sold": int(df["units_sold"].sum()),
                    "total_leftover": int(df["leftover_units"].sum()),
                    "avg_daily_sold": round(float(daily_totals["units_sold"].mean()), 1),
                    "avg_daily_latent": round(float(daily_totals["latent_demand"].mean()), 1),
                }

            candidates = [
                str(latest_upload_row["latest_upload"]) if latest_upload_row and latest_upload_row["latest_upload"] else None,
                str(latest_event_row["latest_event"]) if latest_event_row and latest_event_row["latest_event"] else None,
                str(stats["max_date"]) if stats["max_date"] else None,
            ]
            last_updated_at = max((c for c in candidates if c), default=None)
            total_rows = int(stats["total_rows"] or 0)

            return jsonify(
                {
                    "origin": origin,
                    "total_menu_items": total_menu_items,
                    "last_updated_at": last_updated_at,
                    "data_status": "Operational" if total_rows > 0 else "Empty",
                    "historical_demand": historical_demand,
                    "stats": {
                        "total_rows": total_rows,
                        "censored_rows": int(stats["censored_rows"] or 0),
                        "reconciled_rows": int(stats["reconciled_rows"] or 0),
                        "min_date": stats["min_date"],
                        "max_date": stats["max_date"],
                    },
                    "upload_logs": [
                        {**dict(u), "summary": json.loads(u["summary_json"])} for u in uploads
                    ],
                    "recent_records": [dict(r) for r in recent_records],
                }
            )
        finally:
            conn.close()

    @app.post("/api/datasets/upload")
    @require_manager
    def upload_dataset() -> Any:
        replace_existing = False
        filename = "upload.csv"
        csv_text = ""

        if request.files and "file" in request.files:
            file_storage = request.files["file"]
            filename = file_storage.filename or "upload.csv"
            csv_text = file_storage.read().decode("utf-8-sig", errors="replace")
            replace_existing = request.form.get("replace_existing", "false").lower() == "true"
        else:
            payload = request.get_json(silent=True) or {}
            csv_text = str(payload.get("csv_text") or "")
            filename = str(payload.get("filename") or "inline_upload.csv")
            replace_existing = bool(payload.get("replace_existing", False))

        if not csv_text.strip():
            return jsonify({"ok": False, "error": "No CSV content provided."}), 400

        conn = db()
        try:
            result = validate_and_ingest_csv(
                conn, csv_text, filename=filename, replace_existing=replace_existing
            )
            status_code = 200 if result["ok"] else 400
            return jsonify(result), status_code
        finally:
            conn.close()

    @app.get("/api/datasets/template")
    @require_auth
    def download_csv_template() -> Any:
        sample = (
            "service_date,meal_slot,item_id,units_prepared,units_sold,leftover_units,price_band,event_flag,day_type\n"
            "2026-12-15,Lunch,ITEM-101,140,140,0,Premium,1,Weekday\n"
            "2026-12-15,Lunch,ITEM-102,110,98,12,Standard,1,Weekday\n"
            "2026-12-15,Dinner,ITEM-103,75,68,7,Premium,0,Weekday\n"
            "2026-12-15,Breakfast,ITEM-105,80,74,6,Budget,0,Weekday\n"
        )
        return Response(
            sample,
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment; filename=canteen_dataset_template.csv"},
        )

    @app.post("/api/datasets/reset-synthetic")
    @require_manager
    def reset_synthetic() -> Any:
        conn = db()
        try:
            seed_synthetic_data(conn, force=True)
            return jsonify({"ok": True, "message": "Restored synthetic baseline dataset."})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 4. Data Analytics
    # ------------------------------------------------------------------
    @app.get("/api/analytics")
    @require_auth
    def get_analytics() -> Any:
        conn = db()
        try:
            meal_slot = request.args.get("meal_slot", "All")
            item_id = request.args.get("item_id", "All")
            df = load_sales_dataframe(conn)

            if df.empty:
                return jsonify(
                    {"daily": [], "weekly": [], "monthly": [], "item_wise": [], "origin": get_dataset_origin_summary(conn)}
                )

            if meal_slot != "All":
                df = df[df["meal_slot"] == meal_slot]
            if item_id != "All":
                df = df[df["item_id"] == item_id]

            if df.empty:
                return jsonify(
                    {"daily": [], "weekly": [], "monthly": [], "item_wise": [], "origin": get_dataset_origin_summary(conn)}
                )

            df = df.copy()
            df["waste_cost"] = df["leftover_units"] * df["prep_cost"]

            daily_grp = (
                df.groupby("service_date", as_index=False)
                .agg(
                    prepared=("units_prepared", "sum"),
                    sold=("units_sold", "sum"),
                    leftover=("leftover_units", "sum"),
                    latent_demand=("latent_demand", "sum"),
                    waste_cost=("waste_cost", "sum"),
                )
                .sort_values("service_date")
            )

            df["week"] = df["service_dt"].dt.strftime("%Y-W%W")
            weekly_grp = (
                df.groupby("week", as_index=False)
                .agg(
                    prepared=("units_prepared", "sum"),
                    sold=("units_sold", "sum"),
                    leftover=("leftover_units", "sum"),
                    latent_demand=("latent_demand", "sum"),
                    waste_cost=("waste_cost", "sum"),
                )
                .sort_values("week")
            )

            df["month"] = df["service_dt"].dt.strftime("%Y-%m")
            monthly_grp = (
                df.groupby("month", as_index=False)
                .agg(
                    prepared=("units_prepared", "sum"),
                    sold=("units_sold", "sum"),
                    leftover=("leftover_units", "sum"),
                    latent_demand=("latent_demand", "sum"),
                    waste_cost=("waste_cost", "sum"),
                )
                .sort_values("month")
            )

            item_grp = (
                df.groupby(["item_id", "item_name", "meal_slot"], as_index=False)
                .agg(
                    prepared=("units_prepared", "sum"),
                    sold=("units_sold", "sum"),
                    leftover=("leftover_units", "sum"),
                    latent_demand=("latent_demand", "sum"),
                    censored_days=("is_censored", "sum"),
                    waste_cost=("waste_cost", "sum"),
                )
                .sort_values("latent_demand", ascending=False)
            )

            def _serialize(gdf: Any, key_col: str) -> list[dict[str, Any]]:
                return [
                    {
                        "period": str(r[key_col]),
                        "prepared": int(r["prepared"]),
                        "sold": int(r["sold"]),
                        "leftover": int(r["leftover"]),
                        "latent_demand": round(float(r["latent_demand"]), 1),
                        "waste_cost": round(float(r["waste_cost"]), 2),
                    }
                    for _, r in gdf.iterrows()
                ]

            return jsonify(
                {
                    "daily": _serialize(daily_grp, "service_date"),
                    "weekly": _serialize(weekly_grp, "week"),
                    "monthly": _serialize(monthly_grp, "month"),
                    "item_wise": [
                        {
                            "item_id": str(r["item_id"]),
                            "item_name": str(r["item_name"]),
                            "meal_slot": str(r["meal_slot"]),
                            "prepared": int(r["prepared"]),
                            "sold": int(r["sold"]),
                            "leftover": int(r["leftover"]),
                            "latent_demand": round(float(r["latent_demand"]), 1),
                            "censored_days": int(r["censored_days"]),
                            "waste_cost": round(float(r["waste_cost"]), 2),
                        }
                        for _, r in item_grp.iterrows()
                    ],
                    "origin": get_dataset_origin_summary(conn),
                }
            )
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 5. Demand Forecasting
    # ------------------------------------------------------------------
    @app.get("/api/forecasting")
    @require_auth
    def get_forecasting() -> Any:
        conn = db()
        try:
            target_date = request.args.get("target_date") or _default_target_date(conn)
            meal_slot = request.args.get("meal_slot", "All")
            res = forecast_for_date(conn, target_date, meal_slot_filter=meal_slot)
            res["origin"] = get_dataset_origin_summary(conn)
            return jsonify(res)
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 6. Preparation Planner & Manager Overrides
    # ------------------------------------------------------------------
    @app.get("/api/planner")
    @require_auth
    def get_planner() -> Any:
        conn = db()
        try:
            target_date = request.args.get("target_date") or _default_target_date(conn)
            meal_slot = request.args.get("meal_slot", "All")
            penalty_arg = request.args.get("shortage_penalty")
            penalty_override = float(penalty_arg) if penalty_arg not in (None, "") else None
            plan = build_preparation_plan(
                conn, target_date, meal_slot=meal_slot, shortage_penalty_override=penalty_override
            )
            plan["origin"] = get_dataset_origin_summary(conn)
            return jsonify(plan)
        finally:
            conn.close()

    @app.put("/api/planner/settings")
    @require_manager
    def update_planner_settings() -> Any:
        payload = request.get_json(silent=True) or {}
        conn = db()
        try:
            if "shortage_penalty" in payload:
                try:
                    val = float(payload["shortage_penalty"])
                except (TypeError, ValueError):
                    return jsonify({"error": "shortage_penalty must be a number."}), 400
                if val < 0:
                    return jsonify({"error": "shortage_penalty cannot be negative."}), 400
                conn.execute(
                    "INSERT OR REPLACE INTO planner_settings (key, value) VALUES ('shortage_penalty', ?)",
                    (f"{val:.2f}",),
                )
            if "target_date" in payload and payload["target_date"]:
                conn.execute(
                    "INSERT OR REPLACE INTO planner_settings (key, value) VALUES ('target_date', ?)",
                    (str(payload["target_date"]),),
                )
            conn.commit()
            return jsonify(
                {
                    "ok": True,
                    "shortage_penalty": get_shortage_penalty_setting(conn),
                    "target_date": _default_target_date(conn),
                }
            )
        finally:
            conn.close()

    @app.get("/api/overrides")
    @require_auth
    def list_overrides() -> Any:
        conn = db()
        try:
            target_date = request.args.get("target_date")
            if target_date:
                rows = conn.execute(
                    """
                    SELECT o.*, m.name AS item_name
                    FROM manager_overrides o
                    JOIN menu_items m ON m.item_id = o.item_id
                    WHERE o.target_date = ?
                    ORDER BY o.updated_at DESC
                    """,
                    (target_date,),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT o.*, m.name AS item_name
                    FROM manager_overrides o
                    JOIN menu_items m ON m.item_id = o.item_id
                    ORDER BY o.updated_at DESC LIMIT 50
                    """
                ).fetchall()
            return jsonify({"overrides": [dict(r) for r in rows]})
        finally:
            conn.close()

    @app.post("/api/overrides/preview")
    @require_manager
    def preview_override() -> Any:
        payload = request.get_json(silent=True) or {}
        target_date = str(payload.get("target_date") or "")
        item_id = str(payload.get("item_id") or "")
        meal_slot = str(payload.get("meal_slot") or "Lunch")
        try:
            override_qty = int(payload.get("override_qty"))
        except (TypeError, ValueError):
            return jsonify({"error": "override_qty must be an integer."}), 400

        conn = db()
        try:
            plan = build_preparation_plan(conn, target_date, meal_slot="All")
            item_row = next(
                (i for i in plan["items"] if i["item_id"] == item_id and i["meal_slot"] == meal_slot),
                None,
            )
            if not item_row:
                return jsonify({"error": "Item not found in preparation plan."}), 404

            exceeds_safety = override_qty > item_row["max_safe_prep"]
            eval_ovr = evaluate_quantity_cost(
                override_qty,
                item_row["predicted_demand"],
                item_row["uncertainty_std"],
                item_row["selling_price"],
                item_row["prep_cost"],
                item_row["shortage_penalty"],
                item_row["allow_carryover"],
            )
            cost_diff = round(
                eval_ovr["expected_total_cost"] - item_row["recommended_expected_total_cost"], 2
            )
            waste_diff = round(
                eval_ovr["expected_waste_cost"] - item_row["recommended_expected_waste_cost"], 2
            )
            lost_diff = round(
                eval_ovr["expected_lost_sales_cost"] - item_row["recommended_expected_lost_sales_cost"], 2
            )
            return jsonify(
                {
                    "recommended_qty": item_row["recommended_qty"],
                    "override_qty": override_qty,
                    "max_safe_prep": item_row["max_safe_prep"],
                    "exceeds_safety_cap": exceeds_safety,
                    "expected_waste_cost": eval_ovr["expected_waste_cost"],
                    "expected_lost_sales_cost": eval_ovr["expected_lost_sales_cost"],
                    "expected_total_cost": eval_ovr["expected_total_cost"],
                    "waste_cost_diff": waste_diff,
                    "lost_sales_cost_diff": lost_diff,
                    "expected_cost_diff": cost_diff,
                }
            )
        finally:
            conn.close()

    @app.post("/api/overrides")
    @require_manager
    def save_override() -> Any:
        payload = request.get_json(silent=True) or {}
        target_date = str(payload.get("target_date") or "").strip()
        meal_slot = str(payload.get("meal_slot") or "").strip()
        item_id = str(payload.get("item_id") or "").strip()
        reason = str(payload.get("reason") or "").strip()
        current_user = getattr(g, "current_user", None) or {}
        manager_name = str(payload.get("manager_name") or current_user.get("full_name") or "Canteen Manager").strip()

        if not target_date or not meal_slot or not item_id or not reason:
            return jsonify({"error": "target_date, meal_slot, item_id, and reason are required."}), 400

        try:
            override_qty = int(payload.get("override_qty"))
        except (TypeError, ValueError):
            return jsonify({"error": "override_qty must be a valid integer."}), 400

        if override_qty < 0:
            return jsonify({"error": "override_qty cannot be negative."}), 400

        conn = db()
        try:
            plan = build_preparation_plan(conn, target_date, meal_slot="All")
            item_row = next(
                (i for i in plan["items"] if i["item_id"] == item_id and i["meal_slot"] == meal_slot),
                None,
            )
            if not item_row:
                return jsonify({"error": "Target item/slot not found in plan."}), 404

            # Enforce food safety holding capacity limit
            if override_qty > item_row["max_safe_prep"]:
                return jsonify(
                    {
                        "error": f"Food safety constraint violated: override ({override_qty}) exceeds max safe holding capacity ({item_row['max_safe_prep']}) for {item_row['item_name']}."
                    }
                ), 400

            eval_ovr = evaluate_quantity_cost(
                override_qty,
                item_row["predicted_demand"],
                item_row["uncertainty_std"],
                item_row["selling_price"],
                item_row["prep_cost"],
                item_row["shortage_penalty"],
                item_row["allow_carryover"],
            )
            cost_diff = round(
                eval_ovr["expected_total_cost"] - item_row["recommended_expected_total_cost"], 2
            )
            now_iso = datetime.now().isoformat(timespec="seconds")

            conn.execute(
                """
                INSERT INTO manager_overrides (
                    target_date, meal_slot, item_id, recommended_qty, override_qty,
                    reason, manager_name, expected_cost_diff, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(target_date, meal_slot, item_id) DO UPDATE SET
                    recommended_qty = excluded.recommended_qty,
                    override_qty = excluded.override_qty,
                    reason = excluded.reason,
                    manager_name = excluded.manager_name,
                    expected_cost_diff = excluded.expected_cost_diff,
                    updated_at = excluded.updated_at
                """,
                (
                    target_date,
                    meal_slot,
                    item_id,
                    item_row["recommended_qty"],
                    override_qty,
                    reason,
                    manager_name,
                    cost_diff,
                    now_iso,
                    now_iso,
                ),
            )
            conn.commit()
            return jsonify({"ok": True, "expected_cost_diff": cost_diff}), 201
        finally:
            conn.close()

    @app.delete("/api/overrides")
    @require_manager
    def delete_override() -> Any:
        target_date = request.args.get("target_date")
        meal_slot = request.args.get("meal_slot")
        item_id = request.args.get("item_id")
        if not target_date or not meal_slot or not item_id:
            return jsonify({"error": "target_date, meal_slot, and item_id are required."}), 400
        conn = db()
        try:
            conn.execute(
                "DELETE FROM manager_overrides WHERE target_date = ? AND meal_slot = ? AND item_id = ?",
                (target_date, meal_slot, item_id),
            )
            conn.commit()
            return jsonify({"ok": True})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 7. Cost Simulation
    # ------------------------------------------------------------------
    @app.get("/api/simulation")
    @require_auth
    def get_simulation() -> Any:
        conn = db()
        try:
            target_date = request.args.get("target_date") or _default_target_date(conn)
            meal_slot = request.args.get("meal_slot", "All")
            penalty_arg = request.args.get("shortage_penalty")
            penalty_override = float(penalty_arg) if penalty_arg not in (None, "") else None
            plan = build_preparation_plan(
                conn, target_date, meal_slot=meal_slot, shortage_penalty_override=penalty_override
            )
            return jsonify(
                {
                    "ready": plan["ready"],
                    "target_date": plan["target_date"],
                    "meal_slot": plan["meal_slot"],
                    "shortage_penalty": plan["shortage_penalty"],
                    "policies": plan["policies"],
                    "items": plan["items"],
                    "active_events": plan["active_events"],
                    "origin": get_dataset_origin_summary(conn),
                }
            )
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 8. Event Management
    # ------------------------------------------------------------------
    @app.get("/api/events")
    @require_auth
    def list_events() -> Any:
        conn = db()
        try:
            rows = conn.execute(
                "SELECT * FROM events ORDER BY event_date DESC, id DESC"
            ).fetchall()
            return jsonify({"events": [dict(r) for r in rows]})
        finally:
            conn.close()

    @app.post("/api/events")
    @require_manager
    def create_event() -> Any:
        payload = request.get_json(silent=True) or {}
        required = ["title", "event_date", "meal_slot", "event_type"]
        missing = [f for f in required if not str(payload.get(f) or "").strip()]
        if missing:
            return jsonify({"error": f"Missing required fields: {', '.join(missing)}"}), 400

        try:
            datetime.strptime(str(payload["event_date"]).strip(), "%Y-%m-%d")
        except ValueError:
            return jsonify({"error": "Invalid event_date (expected YYYY-MM-DD)."}), 400

        try:
            expected_attendance = int(payload.get("expected_attendance", 120))
            demand_multiplier = float(payload.get("demand_multiplier", 1.35))
        except (TypeError, ValueError):
            return jsonify({"error": "Attendance and demand multiplier must be numeric."}), 400

        if not (0.5 <= demand_multiplier <= 3.0):
            return jsonify({"error": "demand_multiplier must be between 0.5 and 3.0."}), 400

        now_iso = datetime.now().isoformat(timespec="seconds")
        conn = db()
        try:
            cur = conn.execute(
                """
                INSERT INTO events (
                    title, event_date, meal_slot, event_type, expected_attendance,
                    demand_multiplier, status, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(payload["title"]).strip(),
                    str(payload["event_date"]).strip(),
                    str(payload["meal_slot"]).strip(),
                    str(payload["event_type"]).strip(),
                    expected_attendance,
                    demand_multiplier,
                    str(payload.get("status") or "planned").strip(),
                    str(payload.get("notes") or "").strip(),
                    now_iso,
                    now_iso,
                ),
            )
            conn.commit()
            ev = conn.execute("SELECT * FROM events WHERE id = ?", (cur.lastrowid,)).fetchone()
            return jsonify({"event": dict(ev)}), 201
        finally:
            conn.close()

    @app.put("/api/events/<int:event_id>")
    @require_manager
    def update_event(event_id: int) -> Any:
        payload = request.get_json(silent=True) or {}
        conn = db()
        try:
            existing = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
            if not existing:
                return jsonify({"error": "Event not found."}), 404
            cur = dict(existing)

            new_date = str(payload.get("event_date", cur["event_date"])).strip()
            try:
                datetime.strptime(new_date, "%Y-%m-%d")
            except ValueError:
                return jsonify({"error": "Invalid event_date (expected YYYY-MM-DD)."}), 400

            try:
                attendance = int(payload.get("expected_attendance", cur["expected_attendance"]))
                multiplier = float(payload.get("demand_multiplier", cur["demand_multiplier"]))
            except (TypeError, ValueError):
                return jsonify({"error": "Attendance and multiplier must be numeric."}), 400

            status = str(payload.get("status", cur["status"])).strip()
            if status not in {"planned", "cancelled", "completed"}:
                return jsonify({"error": "Invalid event status."}), 400

            now_iso = datetime.now().isoformat(timespec="seconds")
            conn.execute(
                """
                UPDATE events SET
                    title = ?, event_date = ?, meal_slot = ?, event_type = ?,
                    expected_attendance = ?, demand_multiplier = ?, status = ?,
                    notes = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    str(payload.get("title", cur["title"])).strip(),
                    new_date,
                    str(payload.get("meal_slot", cur["meal_slot"])).strip(),
                    str(payload.get("event_type", cur["event_type"])).strip(),
                    attendance,
                    multiplier,
                    status,
                    str(payload.get("notes", cur["notes"])).strip(),
                    now_iso,
                    event_id,
                ),
            )
            conn.commit()
            ev = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
            return jsonify({"event": dict(ev)})
        finally:
            conn.close()

    @app.post("/api/events/<int:event_id>/cancel")
    @require_manager
    def cancel_event(event_id: int) -> Any:
        conn = db()
        try:
            existing = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
            if not existing:
                return jsonify({"error": "Event not found."}), 404
            now_iso = datetime.now().isoformat(timespec="seconds")
            conn.execute(
                "UPDATE events SET status = 'cancelled', updated_at = ? WHERE id = ?",
                (now_iso, event_id),
            )
            conn.commit()
            ev = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
            return jsonify({"event": dict(ev)})
        finally:
            conn.close()

    @app.delete("/api/events/<int:event_id>")
    @require_manager
    def delete_event(event_id: int) -> Any:
        conn = db()
        try:
            conn.execute("DELETE FROM events WHERE id = ?", (event_id,))
            conn.commit()
            return jsonify({"deleted": True})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # 9. Reports Export (CSV & PDF)
    # ------------------------------------------------------------------
    @app.get("/api/reports/export")
    @require_auth
    def export_report() -> Any:
        fmt = request.args.get("format", "csv").lower()
        report_type = request.args.get("type", "forecast").lower()
        meal_slot = request.args.get("meal_slot", "All")

        conn = db()
        try:
            target_date = request.args.get("target_date") or _default_target_date(conn)
            if fmt == "pdf":
                filename, pdf_bytes = generate_pdf_report(conn, target_date, meal_slot)
                return send_file(
                    io.BytesIO(pdf_bytes),
                    mimetype="application/pdf",
                    as_attachment=True,
                    download_name=filename,
                )

            filename, csv_content = generate_csv_report(conn, report_type, target_date, meal_slot)
            return Response(
                csv_content,
                mimetype="text/csv",
                headers={"Content-Disposition": f"attachment; filename={filename}"},
            )
        finally:
            conn.close()

    return app


if __name__ == "__main__":
    port = int(os.environ.get("FLASK_PORT", "5001"))
    application = create_app()
    application.run(host="127.0.0.1", port=port, debug=False, threaded=True)
