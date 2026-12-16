import math
import sqlite3
from typing import Any

import numpy as np

from backend.forecasting import forecast_for_date


def _discrete_demand_pmf(mu: float, sigma: float) -> tuple[np.ndarray, np.ndarray]:
    """
    Build a deterministic discrete probability mass function over integer demand
    d = 0, 1, ..., D_max from truncated Normal(mu, sigma^2) >= 0.
    """
    mu = max(0.0, float(mu))
    sigma = max(1.5, float(sigma))
    d_max = max(10, int(math.ceil(mu + 4.5 * sigma)))
    d_vals = np.arange(0, d_max + 1, dtype=float)

    sqrt2 = math.sqrt(2.0)

    def cdf(x: float) -> float:
        return 0.5 * (1.0 + math.erf((x - mu) / (sigma * sqrt2)))

    probs = np.zeros(len(d_vals), dtype=float)
    # Mass at 0 absorbs (-inf, 0.5]
    probs[0] = cdf(0.5)
    for k in range(1, len(d_vals)):
        probs[k] = max(0.0, cdf(k + 0.5) - cdf(k - 0.5))

    total = float(probs.sum())
    if total <= 0:
        probs[min(int(round(mu)), d_max)] = 1.0
    else:
        probs /= total

    return d_vals, probs


def evaluate_quantity_cost(
    prep_qty: int,
    mu: float,
    sigma: float,
    selling_price: float,
    prep_cost: float,
    shortage_penalty: float,
    allow_carryover: bool = False,
) -> dict[str, float]:
    """
    Compute exact deterministic expected sold, leftover, unmet demand,
    waste cost, lost-sales cost, and total cost for a preparation quantity Q.
    """
    q = max(0, int(prep_qty))
    d_vals, probs = _discrete_demand_pmf(mu, sigma)

    sold_vec = np.minimum(d_vals, q)
    leftover_vec = np.maximum(0.0, q - d_vals)
    unmet_vec = np.maximum(0.0, d_vals - q)

    exp_sold = float(np.sum(sold_vec * probs))
    exp_leftover = float(np.sum(leftover_vec * probs))
    exp_unmet = float(np.sum(unmet_vec * probs))

    # Food safety constraint: perishable items with allow_carryover=False have 0 salvage
    salvage_per_unit = (0.35 * prep_cost) if allow_carryover else 0.0
    unit_overage_cost = max(0.05, prep_cost - salvage_per_unit)
    lost_margin = max(0.0, selling_price - prep_cost)
    unit_underage_cost = max(0.05, lost_margin + shortage_penalty)

    exp_waste_cost = exp_leftover * unit_overage_cost
    exp_lost_sales_cost = exp_unmet * unit_underage_cost
    exp_total_cost = exp_waste_cost + exp_lost_sales_cost
    exp_prep_spend = q * prep_cost
    exp_revenue = exp_sold * selling_price

    return {
        "prep_qty": q,
        "expected_sold": round(exp_sold, 2),
        "expected_leftover": round(exp_leftover, 2),
        "expected_unmet": round(exp_unmet, 2),
        "expected_waste_cost": round(exp_waste_cost, 2),
        "expected_lost_sales_cost": round(exp_lost_sales_cost, 2),
        "expected_total_cost": round(exp_total_cost, 2),
        "expected_prep_spend": round(exp_prep_spend, 2),
        "expected_revenue": round(exp_revenue, 2),
    }


def optimize_prep_quantity(
    mu: float,
    sigma: float,
    selling_price: float,
    prep_cost: float,
    shortage_penalty: float,
    max_safe_prep: int,
    allow_carryover: bool = False,
) -> dict[str, Any]:
    """
    Find optimal integer preparation quantity Q* minimizing expected overage + underage cost,
    strictly respecting the food-safety max_safe_prep shelf-life/holding limit.
    """
    d_vals, probs = _discrete_demand_pmf(mu, sigma)
    cum_probs = np.cumsum(probs)

    salvage_per_unit = (0.35 * prep_cost) if allow_carryover else 0.0
    unit_overage_cost = max(0.05, prep_cost - salvage_per_unit)
    lost_margin = max(0.0, selling_price - prep_cost)
    unit_underage_cost = max(0.05, lost_margin + shortage_penalty)

    critical_fractile = unit_underage_cost / (unit_underage_cost + unit_overage_cost)

    # Smallest Q where CDF(Q) >= critical_fractile
    idx = int(np.searchsorted(cum_probs, critical_fractile, side="left"))
    idx = min(idx, len(d_vals) - 1)
    unconstrained_q = int(d_vals[idx])

    food_safety_capped = unconstrained_q > max_safe_prep
    recommended_q = min(unconstrained_q, int(max_safe_prep))

    return {
        "recommended_qty": recommended_q,
        "unconstrained_qty": unconstrained_q,
        "critical_fractile": round(critical_fractile, 4),
        "food_safety_capped": food_safety_capped,
        "unit_overage_cost": round(unit_overage_cost, 2),
        "unit_underage_cost": round(unit_underage_cost, 2),
    }


def get_shortage_penalty_setting(conn: sqlite3.Connection) -> float:
    row = conn.execute(
        "SELECT value FROM planner_settings WHERE key = 'shortage_penalty'"
    ).fetchone()
    if row:
        try:
            return max(0.0, float(row["value"]))
        except ValueError:
            pass
    return 25.00


def build_preparation_plan(
    conn: sqlite3.Connection,
    target_date: str,
    meal_slot: str = "All",
    shortage_penalty_override: float | None = None,
) -> dict[str, Any]:
    """
    Combines demand forecasts, food safety shelf-life limits, Newsvendor prep
    recommendations, manager overrides, and 3-policy cost simulation.
    """
    global_shortage_penalty = (
        max(0.0, float(shortage_penalty_override))
        if shortage_penalty_override is not None
        else get_shortage_penalty_setting(conn)
    )

    fc_bundle = forecast_for_date(conn, target_date, meal_slot_filter=meal_slot)
    if not fc_bundle["ready"]:
        return {
            "ready": False,
            "target_date": target_date,
            "meal_slot": meal_slot,
            "shortage_penalty": global_shortage_penalty,
            "items": [],
            "policies": [],
            "active_events": [],
        }

    menu_map = {
        row["item_id"]: dict(row)
        for row in conn.execute("SELECT * FROM menu_items WHERE active = 1").fetchall()
    }

    override_rows = conn.execute(
        """
        SELECT * FROM manager_overrides
        WHERE target_date = ?
        """,
        (target_date,),
    ).fetchall()
    override_map = {
        (r["item_id"], r["meal_slot"]): dict(r) for r in override_rows
    }

    items_plan: list[dict[str, Any]] = []

    policy_totals = {
        "historical_baseline": {
            "policy": "Historical Average Baseline",
            "key": "historical_baseline",
            "description": "Static baseline using historical observed average sales without censoring or uncertainty uplift.",
            "total_prep_qty": 0,
            "expected_sold": 0.0,
            "expected_leftover": 0.0,
            "expected_unmet": 0.0,
            "expected_waste_cost": 0.0,
            "expected_lost_sales_cost": 0.0,
            "expected_total_cost": 0.0,
            "expected_prep_spend": 0.0,
            "expected_revenue": 0.0,
        },
        "ml_forecast": {
            "policy": "ML Forecast Policy",
            "key": "ml_forecast",
            "description": "Prepares exact Random Forest point forecast (censoring-adjusted) capped by food safety limits.",
            "total_prep_qty": 0,
            "expected_sold": 0.0,
            "expected_leftover": 0.0,
            "expected_unmet": 0.0,
            "expected_waste_cost": 0.0,
            "expected_lost_sales_cost": 0.0,
            "expected_total_cost": 0.0,
            "expected_prep_spend": 0.0,
            "expected_revenue": 0.0,
        },
        "safety_adjusted": {
            "policy": "Safety-Adjusted Forecast Policy",
            "key": "safety_adjusted",
            "description": "Newsvendor optimal prep incorporating demand uncertainty, unit margins, shortage penalty, and shelf-life limits.",
            "total_prep_qty": 0,
            "expected_sold": 0.0,
            "expected_leftover": 0.0,
            "expected_unmet": 0.0,
            "expected_waste_cost": 0.0,
            "expected_lost_sales_cost": 0.0,
            "expected_total_cost": 0.0,
            "expected_prep_spend": 0.0,
            "expected_revenue": 0.0,
        },
    }

    for fc in fc_bundle["forecasts"]:
        item_id = fc["item_id"]
        menu_item = menu_map.get(item_id)
        if not menu_item:
            continue

        selling_price = float(menu_item["selling_price"])
        prep_cost = float(menu_item["prep_cost"])
        shelf_life_hours = float(menu_item["shelf_life_hours"])
        allow_carryover = bool(menu_item["allow_carryover"]) and shelf_life_hours > 4.0
        max_safe_prep = int(menu_item["max_safe_prep"])

        # Combine item baseline penalty with configurable global shortage penalty
        item_shortage_penalty = global_shortage_penalty

        mu = float(fc["predicted_demand"])
        sigma = float(fc["uncertainty_std"])

        opt = optimize_prep_quantity(
            mu=mu,
            sigma=sigma,
            selling_price=selling_price,
            prep_cost=prep_cost,
            shortage_penalty=item_shortage_penalty,
            max_safe_prep=max_safe_prep,
            allow_carryover=allow_carryover,
        )

        # 3 Policy Quantities for Simulation
        hist_base_qty = int(
            round(
                fc["historical_avg_sold"]
                if fc["historical_avg_sold"] > 0
                else mu * 0.9
            )
        )
        hist_base_qty = min(hist_base_qty, max_safe_prep)

        ml_point_qty = min(int(round(mu)), max_safe_prep)
        safety_qty = opt["recommended_qty"]

        eval_hist = evaluate_quantity_cost(
            hist_base_qty, mu, sigma, selling_price, prep_cost, item_shortage_penalty, allow_carryover
        )
        eval_ml = evaluate_quantity_cost(
            ml_point_qty, mu, sigma, selling_price, prep_cost, item_shortage_penalty, allow_carryover
        )
        eval_safe = evaluate_quantity_cost(
            safety_qty, mu, sigma, selling_price, prep_cost, item_shortage_penalty, allow_carryover
        )

        for key, ev in [
            ("historical_baseline", eval_hist),
            ("ml_forecast", eval_ml),
            ("safety_adjusted", eval_safe),
        ]:
            p = policy_totals[key]
            p["total_prep_qty"] += ev["prep_qty"]
            p["expected_sold"] += ev["expected_sold"]
            p["expected_leftover"] += ev["expected_leftover"]
            p["expected_unmet"] += ev["expected_unmet"]
            p["expected_waste_cost"] += ev["expected_waste_cost"]
            p["expected_lost_sales_cost"] += ev["expected_lost_sales_cost"]
            p["expected_total_cost"] += ev["expected_total_cost"]
            p["expected_prep_spend"] += ev["expected_prep_spend"]
            p["expected_revenue"] += ev["expected_revenue"]

        override_rec = override_map.get((item_id, fc["meal_slot"]))
        final_qty = safety_qty
        override_cost_diff = 0.0
        override_waste_diff = 0.0
        override_lost_sales_diff = 0.0
        override_reason = ""
        has_override = False

        if override_rec:
            has_override = True
            final_qty = int(override_rec["override_qty"])
            override_reason = override_rec["reason"]
            eval_ovr = evaluate_quantity_cost(
                final_qty, mu, sigma, selling_price, prep_cost, item_shortage_penalty, allow_carryover
            )
            override_cost_diff = round(
                eval_ovr["expected_total_cost"] - eval_safe["expected_total_cost"], 2
            )
            override_waste_diff = round(
                eval_ovr["expected_waste_cost"] - eval_safe["expected_waste_cost"], 2
            )
            override_lost_sales_diff = round(
                eval_ovr["expected_lost_sales_cost"] - eval_safe["expected_lost_sales_cost"], 2
            )
        else:
            eval_ovr = eval_safe

        shelf_life_rule = (
            f"Discard after {shelf_life_hours:g}h service (no carryover)"
            if not allow_carryover
            else f"Chilled carryover permitted up to {shelf_life_hours:g}h"
        )

        items_plan.append(
            {
                "item_id": item_id,
                "item_name": fc["item_name"],
                "category": fc["category"],
                "meal_slot": fc["meal_slot"],
                "selling_price": selling_price,
                "prep_cost": prep_cost,
                "shortage_penalty": item_shortage_penalty,
                "shelf_life_hours": shelf_life_hours,
                "storage_type": menu_item["storage_type"],
                "allow_carryover": allow_carryover,
                "max_safe_prep": max_safe_prep,
                "shelf_life_rule": shelf_life_rule,
                "predicted_demand": fc["predicted_demand"],
                "uncertainty_std": fc["uncertainty_std"],
                "ci_lower": fc["ci_lower"],
                "ci_upper": fc["ci_upper"],
                "historical_avg_sold": fc["historical_avg_sold"],
                "historical_avg_latent": fc["historical_avg_latent"],
                "censored_days": fc["censored_days"],
                "event_flag": fc["event_flag"],
                "event_titles": fc["event_titles"],
                "critical_fractile": opt["critical_fractile"],
                "recommended_qty": safety_qty,
                "unconstrained_qty": opt["unconstrained_qty"],
                "food_safety_capped": opt["food_safety_capped"],
                "historical_baseline_qty": hist_base_qty,
                "ml_forecast_qty": ml_point_qty,
                "final_qty": final_qty,
                "has_override": has_override,
                "override_reason": override_reason,
                "override_cost_diff": override_cost_diff,
                "override_waste_diff": override_waste_diff,
                "override_lost_sales_diff": override_lost_sales_diff,
                "expected_waste_cost": eval_ovr["expected_waste_cost"],
                "expected_lost_sales_cost": eval_ovr["expected_lost_sales_cost"],
                "expected_total_cost": eval_ovr["expected_total_cost"],
                "recommended_expected_waste_cost": eval_safe["expected_waste_cost"],
                "recommended_expected_lost_sales_cost": eval_safe["expected_lost_sales_cost"],
                "recommended_expected_total_cost": eval_safe["expected_total_cost"],
            }
        )

    policies_list = []
    for key in ["historical_baseline", "ml_forecast", "safety_adjusted"]:
        p = policy_totals[key]
        for fld in [
            "expected_sold",
            "expected_leftover",
            "expected_unmet",
            "expected_waste_cost",
            "expected_lost_sales_cost",
            "expected_total_cost",
            "expected_prep_spend",
            "expected_revenue",
        ]:
            p[fld] = round(p[fld], 2)
        policies_list.append(p)

    return {
        "ready": True,
        "target_date": target_date,
        "meal_slot": meal_slot,
        "shortage_penalty": round(global_shortage_penalty, 2),
        "active_events": fc_bundle["active_events"],
        "metrics": fc_bundle["metrics"],
        "items": items_plan,
        "policies": policies_list,
    }
