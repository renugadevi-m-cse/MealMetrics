import os
import tempfile

from backend.database import get_connection, init_schema, seed_synthetic_data
from backend.planner import build_preparation_plan, optimize_prep_quantity


def _make_temp_db():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    conn = get_connection(path)
    init_schema(conn)
    seed_synthetic_data(conn, force=True)
    return conn, path


def test_food_safety_shelf_life_cap_enforced():
    opt = optimize_prep_quantity(
        mu=240.0,
        sigma=20.0,
        selling_price=120.0,
        prep_cost=40.0,
        shortage_penalty=80.0,
        max_safe_prep=150,
        allow_carryover=False,
    )
    assert opt["unconstrained_qty"] > 150
    assert opt["recommended_qty"] == 150
    assert opt["food_safety_capped"] is True


def test_at03_shortage_penalty_changes_prep_quantity_and_cost():
    """
    AT-03: Changing shortage penalty affects preparation quantity and expected cost.
    """
    conn, path = _make_temp_db()
    try:
        low_plan = build_preparation_plan(
            conn, "2026-12-15", meal_slot="All", shortage_penalty_override=2.00
        )
        high_plan = build_preparation_plan(
            conn, "2026-12-15", meal_slot="All", shortage_penalty_override=120.00
        )

        low_total_prep = sum(i["recommended_qty"] for i in low_plan["items"])
        high_total_prep = sum(i["recommended_qty"] for i in high_plan["items"])

        low_policy = next(p for p in low_plan["policies"] if p["key"] == "safety_adjusted")
        high_policy = next(p for p in high_plan["policies"] if p["key"] == "safety_adjusted")

        assert high_total_prep > low_total_prep, (
            "Higher shortage penalty must increase optimal preparation quantities."
        )
        assert high_policy["expected_total_cost"] != low_policy["expected_total_cost"]
        assert high_policy["expected_waste_cost"] > low_policy["expected_waste_cost"]
    finally:
        conn.close()
        os.unlink(path)


def test_three_policy_cost_simulation_outputs():
    conn, path = _make_temp_db()
    try:
        plan = build_preparation_plan(conn, "2026-12-15", meal_slot="All")
        assert len(plan["policies"]) == 3
        keys = [p["key"] for p in plan["policies"]]
        assert keys == ["historical_baseline", "ml_forecast", "safety_adjusted"]
        for p in plan["policies"]:
            assert abs((p["expected_waste_cost"] + p["expected_lost_sales_cost"]) - p["expected_total_cost"]) < 0.05
    finally:
        conn.close()
        os.unlink(path)
