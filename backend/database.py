import os
import sqlite3
from datetime import date, datetime, timedelta
import numpy as np

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DB_PATH = os.path.join(BASE_DIR, "canteen_planner.db")

SYNTHETIC_END_DATE = date(2026, 12, 14)
SYNTHETIC_DAYS = 60


def get_db_path() -> str:
    env_path = os.environ.get("CANTEEN_DB_PATH")
    if env_path:
        return env_path
    if os.access(BASE_DIR, os.W_OK):
        return DEFAULT_DB_PATH
    return "/tmp/canteen_planner.db"


def get_connection(db_path: str | None = None) -> sqlite3.Connection:
    path = db_path or get_db_path()
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS menu_items (
            item_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            meal_slot TEXT NOT NULL,
            selling_price REAL NOT NULL CHECK (selling_price > 0),
            prep_cost REAL NOT NULL CHECK (prep_cost >= 0),
            default_shortage_penalty REAL NOT NULL DEFAULT 20.00 CHECK (default_shortage_penalty >= 0),
            shelf_life_hours REAL NOT NULL CHECK (shelf_life_hours > 0),
            storage_type TEXT NOT NULL DEFAULT 'Hot Hold',
            allow_carryover INTEGER NOT NULL DEFAULT 0,
            max_safe_prep INTEGER NOT NULL DEFAULT 250 CHECK (max_safe_prep > 0),
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sales_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            service_date TEXT NOT NULL,
            meal_slot TEXT NOT NULL,
            item_id TEXT NOT NULL,
            units_prepared INTEGER NOT NULL CHECK (units_prepared >= 0),
            units_sold INTEGER NOT NULL CHECK (units_sold >= 0),
            leftover_units INTEGER NOT NULL CHECK (leftover_units >= 0),
            other_disposal_units INTEGER NOT NULL DEFAULT 0 CHECK (other_disposal_units >= 0),
            price_band TEXT NOT NULL,
            event_flag INTEGER NOT NULL DEFAULT 0 CHECK (event_flag IN (0, 1)),
            day_type TEXT NOT NULL,
            stockout_censored INTEGER NOT NULL DEFAULT 0 CHECK (stockout_censored IN (0, 1)),
            reconciled INTEGER NOT NULL DEFAULT 1 CHECK (reconciled IN (0, 1)),
            data_origin TEXT NOT NULL DEFAULT 'synthetic',
            upload_batch_id TEXT,
            FOREIGN KEY (item_id) REFERENCES menu_items(item_id) ON DELETE CASCADE,
            UNIQUE(service_date, meal_slot, item_id)
        );

        CREATE INDEX IF NOT EXISTS idx_sales_date_slot
            ON sales_records(service_date, meal_slot);
        CREATE INDEX IF NOT EXISTS idx_sales_item
            ON sales_records(item_id, service_date);

        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            event_date TEXT NOT NULL,
            meal_slot TEXT NOT NULL,
            event_type TEXT NOT NULL,
            expected_attendance INTEGER NOT NULL DEFAULT 100 CHECK (expected_attendance >= 0),
            demand_multiplier REAL NOT NULL DEFAULT 1.35 CHECK (demand_multiplier >= 0.5 AND demand_multiplier <= 3.0),
            status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cancelled', 'completed')),
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS manager_overrides (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            target_date TEXT NOT NULL,
            meal_slot TEXT NOT NULL,
            item_id TEXT NOT NULL,
            recommended_qty INTEGER NOT NULL,
            override_qty INTEGER NOT NULL CHECK (override_qty >= 0),
            reason TEXT NOT NULL,
            manager_name TEXT NOT NULL DEFAULT 'Canteen Manager',
            expected_cost_diff REAL NOT NULL DEFAULT 0.0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (item_id) REFERENCES menu_items(item_id) ON DELETE CASCADE,
            UNIQUE(target_date, meal_slot, item_id)
        );

        CREATE TABLE IF NOT EXISTS planner_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS upload_logs (
            batch_id TEXT PRIMARY KEY,
            filename TEXT NOT NULL,
            uploaded_at TEXT NOT NULL,
            total_rows INTEGER NOT NULL,
            accepted_rows INTEGER NOT NULL,
            rejected_rows INTEGER NOT NULL,
            censored_rows INTEGER NOT NULL,
            reconciled_rows INTEGER NOT NULL,
            summary_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'manager' CHECK (role IN ('manager', 'viewer', 'admin')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS auth_sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            remember_me INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_auth_sessions_user
            ON auth_sessions(user_id);

        CREATE TABLE IF NOT EXISTS password_resets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            token_hash TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            used INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_password_resets_user
            ON password_resets(user_id);
        """
    )
    conn.commit()


def _price_band_for(price: float) -> str:
    if price < 60.0:
        return "Budget"
    if price <= 105.0:
        return "Standard"
    return "Premium"


def seed_synthetic_data(conn: sqlite3.Connection, force: bool = False) -> bool:
    """Seed deterministic synthetic canteen data (seed=42) when the DB is empty."""
    existing_items = conn.execute("SELECT COUNT(*) FROM menu_items").fetchone()[0]
    if existing_items > 0 and not force:
        return False

    if force:
        conn.executescript(
            """
            DELETE FROM manager_overrides;
            DELETE FROM sales_records;
            DELETE FROM events;
            DELETE FROM upload_logs;
            DELETE FROM menu_items;
            DELETE FROM planner_settings;
            """
        )

    now_iso = datetime(2026, 12, 14, 18, 0, 0).isoformat()

    menu_catalog = [
        # Best-selling item that frequently sells out early (AT-01 natural demonstration)
        # Prices & costs in Indian Rupees (INR ₹) realistic for campus/office canteens
        ("ITEM-101", "Grilled Herb Chicken Bowl", "Bowl", "Lunch", 120.00, 48.00, 30.00, 4.0, "Hot Hold", 0, 190),
        ("ITEM-102", "Vegetable Biryani Plate", "Main", "Lunch", 95.00, 34.00, 22.00, 4.0, "Hot Hold", 0, 180),
        ("ITEM-103", "Salmon Teriyaki Bento", "Main", "Dinner", 145.00, 62.00, 35.00, 3.5, "Hot Hold", 0, 130),
        ("ITEM-104", "Mediterranean Falafel Wrap", "Main", "Lunch", 85.00, 28.00, 20.00, 6.0, "Chilled", 0, 160),
        ("ITEM-105", "Steel-Cut Berry Oatmeal", "Breakfast", "Breakfast", 50.00, 16.00, 12.00, 3.0, "Hot Hold", 0, 150),
        ("ITEM-106", "Avocado Egg Brioche", "Breakfast", "Breakfast", 75.00, 26.00, 18.00, 3.5, "Hot Hold", 0, 140),
        ("ITEM-107", "Roasted Tomato Basil Soup", "Side", "Dinner", 60.00, 18.00, 14.00, 5.0, "Hot Hold", 0, 150),
        ("ITEM-108", "Cold-Pressed Citrus Cooler", "Beverage", "All", 45.00, 12.00, 10.00, 24.0, "Chilled", 1, 240),
    ]

    for row in menu_catalog:
        conn.execute(
            """
            INSERT INTO menu_items (
                item_id, name, category, meal_slot, selling_price, prep_cost,
                default_shortage_penalty, shelf_life_hours, storage_type,
                allow_carryover, max_safe_prep, active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (*row, now_iso),
        )

    rng = np.random.default_rng(42)

    # Item demand profiles: (base_weekday_mean, weekend_factor, std_dev, typical_prep_cap, stockout_bias)
    profiles = {
        "ITEM-101": (132.0, 0.42, 13.0, 122, True),   # Best seller often capped at 122 -> frequent stockout censoring
        "ITEM-102": (96.0, 0.45, 10.0, 108, False),
        "ITEM-103": (68.0, 0.58, 9.0, 74, False),
        "ITEM-104": (82.0, 0.48, 9.5, 92, False),
        "ITEM-105": (74.0, 0.52, 8.5, 86, False),
        "ITEM-106": (88.0, 0.55, 10.5, 84, True),    # Also sells out on busy mornings
        "ITEM-107": (62.0, 0.60, 8.0, 72, False),
        "ITEM-108": (110.0, 0.62, 12.0, 128, False),
    }

    # Historical events within the 60-day window
    historical_events = {
        (SYNTHETIC_END_DATE - timedelta(days=45)): ("Lunch", 1.38),
        (SYNTHETIC_END_DATE - timedelta(days=33)): ("Dinner", 1.32),
        (SYNTHETIC_END_DATE - timedelta(days=21)): ("Lunch", 1.42),
        (SYNTHETIC_END_DATE - timedelta(days=10)): ("Breakfast", 1.30),
        (SYNTHETIC_END_DATE - timedelta(days=4)): ("Lunch", 1.35),
    }

    start_date = SYNTHETIC_END_DATE - timedelta(days=SYNTHETIC_DAYS - 1)
    sales_rows = []

    for day_idx in range(SYNTHETIC_DAYS):
        cur_date = start_date + timedelta(days=day_idx)
        dow = cur_date.weekday()  # 0=Mon ... 6=Sun
        is_weekend = dow >= 5
        day_type = "Weekend" if is_weekend else "Weekday"

        # Subtle mid-week peak (Tue/Wed/Thu higher campus footfall)
        dow_factor = {0: 0.96, 1: 1.04, 2: 1.07, 3: 1.05, 4: 0.92, 5: 0.50, 6: 0.42}[dow]
        # Slight upward trend over the 60-day term
        trend_factor = 1.0 + 0.06 * (day_idx / SYNTHETIC_DAYS)

        event_info = historical_events.get(cur_date)

        for item in menu_catalog:
            item_id, _, _, default_slot, price, *_ = item
            base_mean, wknd_factor, std_dev, base_prep_cap, stockout_prone = profiles[item_id]
            slot = "Lunch" if default_slot == "All" else default_slot

            event_flag = 1 if (event_info and (event_info[0] == slot or default_slot == "All")) else 0
            event_mult = event_info[1] if event_flag else 1.0

            effective_dow_factor = wknd_factor if is_weekend else dow_factor
            true_demand = max(
                10,
                int(
                    round(
                        rng.normal(
                            base_mean * effective_dow_factor * trend_factor * event_mult,
                            std_dev * (0.7 if is_weekend else 1.0),
                        )
                    )
                ),
            )

            # Kitchen preparation heuristic before ML planner: static weekday/weekend rules
            if is_weekend:
                planned_prep = int(round(base_prep_cap * wknd_factor * 1.08))
            else:
                # Kitchen under-preps stockout-prone best sellers slightly, over-preps others
                noise = int(rng.integers(-4, 6))
                if stockout_prone:
                    planned_prep = max(20, base_prep_cap + noise + (12 if event_flag else 0))
                else:
                    planned_prep = max(20, int(round(base_prep_cap * 1.06)) + noise + (18 if event_flag else 0))

            units_sold = min(true_demand, planned_prep)
            leftover_units = planned_prep - units_sold
            stockout_censored = 1 if (leftover_units == 0 and planned_prep > 0) else 0

            sales_rows.append(
                (
                    cur_date.isoformat(),
                    slot,
                    item_id,
                    planned_prep,
                    units_sold,
                    leftover_units,
                    0,
                    _price_band_for(price),
                    event_flag,
                    day_type,
                    stockout_censored,
                    1,
                    "synthetic",
                    None,
                )
            )

    conn.executemany(
        """
        INSERT INTO sales_records (
            service_date, meal_slot, item_id, units_prepared, units_sold,
            leftover_units, other_disposal_units, price_band, event_flag,
            day_type, stockout_censored, reconciled, data_origin, upload_batch_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        sales_rows,
    )

    # Seed upcoming planned events so users can see event-driven forecasts and test AT-02
    upcoming_events = [
        (
            "Engineering Symposium Lunch",
            "2026-12-15",
            "Lunch",
            "Conference",
            180,
            1.40,
            "planned",
            "External symposium attendees booked for Lunch service.",
            now_iso,
            now_iso,
        ),
        (
            "Winter Research Poster Session",
            "2026-12-16",
            "Dinner",
            "Campus Fair",
            140,
            1.30,
            "planned",
            "Evening poster session with voucher meal tickets.",
            now_iso,
            now_iso,
        ),
    ]
    conn.executemany(
        """
        INSERT INTO events (
            title, event_date, meal_slot, event_type, expected_attendance,
            demand_multiplier, status, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        upcoming_events,
    )

    # Default planner settings (INR ₹)
    settings = [
        ("shortage_penalty", "25.00"),
        ("target_date", "2026-12-15"),
        ("currency", "INR"),
    ]
    conn.executemany(
        "INSERT OR REPLACE INTO planner_settings (key, value) VALUES (?, ?)",
        settings,
    )

    conn.commit()
    return True


def ensure_initialized(db_path: str | None = None) -> None:
    conn = get_connection(db_path)
    try:
        init_schema(conn)
        currency_row = conn.execute(
            "SELECT value FROM planner_settings WHERE key = 'currency'"
        ).fetchone()
        uploaded_cnt = conn.execute(
            "SELECT COUNT(*) FROM sales_records WHERE data_origin = 'uploaded'"
        ).fetchone()[0]
        if (not currency_row or currency_row["value"] != "INR") and uploaded_cnt == 0:
            seed_synthetic_data(conn, force=True)
        else:
            seed_synthetic_data(conn, force=False)
    finally:
        conn.close()
