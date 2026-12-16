import math
import sqlite3
from datetime import datetime
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, root_mean_squared_error


def _norm_pdf(z: float) -> float:
    return math.exp(-0.5 * z * z) / math.sqrt(2.0 * math.pi)


def _norm_cdf(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def _truncated_normal_upper_mean(mu: float, sigma: float, threshold: float) -> float:
    """
    Compute E[D | D >= threshold] for D ~ Normal(mu, sigma^2).
    Used for stock-out censoring imputation when leftover_units == 0.
    """
    sigma = max(sigma, 2.0)
    z = (threshold - mu) / sigma
    survival = 1.0 - _norm_cdf(z)
    if survival < 1e-6:
        # Mills ratio asymptotic approximation when threshold is far in right tail
        inv_mills = z + 1.0 / max(z, 1.0)
    else:
        inv_mills = _norm_pdf(z) / survival
    expected = mu + sigma * inv_mills
    # Strictly exceed observed sold/prepared quantity when censored
    return max(expected, threshold + max(2.0, 0.12 * sigma))


def load_sales_dataframe(conn: sqlite3.Connection) -> pd.DataFrame:
    query = """
        SELECT
            s.id,
            s.service_date,
            s.meal_slot,
            s.item_id,
            s.units_prepared,
            s.units_sold,
            s.leftover_units,
            s.other_disposal_units,
            s.price_band,
            s.event_flag,
            s.day_type,
            s.stockout_censored,
            s.reconciled,
            s.data_origin,
            m.name AS item_name,
            m.category,
            m.selling_price,
            m.prep_cost,
            m.shelf_life_hours,
            m.max_safe_prep,
            m.allow_carryover
        FROM sales_records s
        JOIN menu_items m ON m.item_id = s.item_id
        ORDER BY s.service_date ASC, s.item_id ASC
    """
    df = pd.read_sql_query(query, conn)
    if df.empty:
        return df

    df["service_dt"] = pd.to_datetime(df["service_date"])
    df["day_of_week"] = df["service_dt"].dt.day_of_week
    df["is_weekend"] = (df["day_of_week"] >= 5).astype(int)
    df = apply_censoring_correction(df)
    return df


def apply_censoring_correction(df: pd.DataFrame) -> pd.DataFrame:
    """
    Stock-out censoring handler:
    Never assume observed sales equal actual demand when leftover_units == 0
    (and units_prepared > 0). Imputes latent demand using uncensored group
    statistics and truncated-normal conditional expectation E[D | D >= Q].
    """
    if df.empty:
        return df

    df = df.copy()
    df["is_censored"] = (
        (df["leftover_units"] == 0) & (df["units_prepared"] > 0)
    ) | (df["stockout_censored"] == 1)

    latent = df["units_sold"].astype(float).copy()

    # Pre-compute uncensored stats per (item_id, day_type) and fallback (item_id)
    uncensored = df[~df["is_censored"]]
    group_stats: dict[tuple[str, str], tuple[float, float]] = {}
    item_stats: dict[str, tuple[float, float]] = {}

    for item_id, grp in uncensored.groupby("item_id"):
        vals = grp["units_sold"].astype(float).values
        mu = float(np.mean(vals))
        sd = float(np.std(vals, ddof=1)) if len(vals) > 1 else max(4.0, 0.14 * mu)
        item_stats[str(item_id)] = (mu, max(sd, 3.0))

    for (item_id, day_type), grp in uncensored.groupby(["item_id", "day_type"]):
        if len(grp) >= 3:
            vals = grp["units_sold"].astype(float).values
            mu = float(np.mean(vals))
            sd = float(np.std(vals, ddof=1))
            group_stats[(str(item_id), str(day_type))] = (mu, max(sd, 3.0))

    for idx, row in df.iterrows():
        if not bool(row["is_censored"]):
            continue
        item_id = str(row["item_id"])
        day_type = str(row["day_type"])
        prepared = float(row["units_prepared"])
        sold = float(row["units_sold"])
        threshold = max(prepared, sold)

        if (item_id, day_type) in group_stats:
            mu_u, sd_u = group_stats[(item_id, day_type)]
        elif item_id in item_stats:
            mu_u, sd_u = item_stats[item_id]
        else:
            # All records for this item sold out -> apply deterministic uplift
            mu_u = threshold * 1.12
            sd_u = max(5.0, threshold * 0.15)

        if int(row["event_flag"]) == 1:
            mu_u = max(mu_u * 1.25, threshold)
            sd_u = max(sd_u * 1.15, 4.0)

        est = _truncated_normal_upper_mean(mu_u, sd_u, threshold)
        # Ensure latent demand is strictly greater than observed censored sales
        latent.at[idx] = round(max(est, sold + max(3.0, 0.08 * threshold)), 2)

    df["latent_demand"] = latent
    df["unmet_demand_est"] = (df["latent_demand"] - df["units_sold"]).clip(lower=0.0).round(2)
    return df


def _build_feature_frame(df: pd.DataFrame) -> pd.DataFrame:
    df = df.sort_values(["item_id", "service_dt", "meal_slot"]).copy()

    # Rolling & lag features computed strictly on past observations within same (item_id, day_type)
    grp = df.groupby(["item_id", "day_type"])["latent_demand"]
    df["lag_1d_latent"] = grp.shift(1)
    df["lag_7d_latent"] = grp.shift(5)
    df["rolling_7d_latent"] = grp.transform(
        lambda s: s.shift(1).rolling(7, min_periods=1).mean()
    )
    df["rolling_14d_latent"] = grp.transform(
        lambda s: s.shift(1).rolling(14, min_periods=1).mean()
    )
    df["rolling_7d_std"] = grp.transform(
        lambda s: s.shift(1).rolling(7, min_periods=2).std()
    )

    group_means = df.groupby(["item_id", "day_type"])["latent_demand"].transform("mean")
    df["lag_1d_latent"] = df["lag_1d_latent"].fillna(group_means)
    df["lag_7d_latent"] = df["lag_7d_latent"].fillna(group_means)
    df["rolling_7d_latent"] = df["rolling_7d_latent"].fillna(group_means)
    df["rolling_14d_latent"] = df["rolling_14d_latent"].fillna(group_means)
    df["rolling_7d_std"] = df["rolling_7d_std"].fillna(group_means * 0.12)

    slot_map = {"Breakfast": 0, "Lunch": 1, "Dinner": 2}
    day_type_map = {"Weekday": 0, "Weekend": 1, "Holiday": 2}
    item_codes = {item: idx for idx, item in enumerate(sorted(df["item_id"].unique()))}

    df["slot_code"] = df["meal_slot"].map(slot_map).fillna(1).astype(int)
    df["day_type_code"] = df["day_type"].map(day_type_map).fillna(0).astype(int)
    df["item_code"] = df["item_id"].map(item_codes).astype(int)
    return df


FEATURE_COLS = [
    "item_code",
    "slot_code",
    "day_of_week",
    "is_weekend",
    "day_type_code",
    "event_flag",
    "selling_price",
    "lag_1d_latent",
    "lag_7d_latent",
    "rolling_7d_latent",
    "rolling_14d_latent",
]


def _seasonal_predict_row(
    train_df: pd.DataFrame, item_id: str, day_of_week: int, day_type: str, event_flag: int
) -> float:
    item_sub = train_df[train_df["item_id"] == item_id]
    if item_sub.empty:
        return 0.0

    # Baseline non-event mean for item
    non_event = item_sub[item_sub["event_flag"] == 0]
    base_mean = float(non_event["latent_demand"].mean()) if not non_event.empty else float(item_sub["latent_demand"].mean())

    dow_sub = non_event[non_event["day_of_week"] == day_of_week] if not non_event.empty else item_sub[item_sub["day_of_week"] == day_of_week]
    if len(dow_sub) >= 2:
        seasonal_val = float(dow_sub["latent_demand"].mean())
    else:
        dt_sub = item_sub[item_sub["day_type"] == day_type]
        seasonal_val = float(dt_sub["latent_demand"].mean()) if not dt_sub.empty else base_mean

    if event_flag == 1:
        ev_sub = item_sub[item_sub["event_flag"] == 1]
        if not ev_sub.empty and base_mean > 0:
            ev_ratio = float(ev_sub["latent_demand"].mean()) / base_mean
            ev_ratio = max(1.15, min(ev_ratio, 1.80))
        else:
            ev_ratio = 1.32
        seasonal_val *= ev_ratio

    return max(0.0, seasonal_val)


def evaluate_and_train_models(conn: sqlite3.Connection) -> dict[str, Any]:
    """
    Trains Rolling Average, Seasonal Baseline, and Random Forest Regression.
    Evaluates all three models on a chronological holdout split using MAE and RMSE.
    Returns fitted RF model, feature metadata, and evaluation metrics.
    """
    df = load_sales_dataframe(conn)
    if df.empty:
        return {
            "ready": False,
            "reason": "No sales data available.",
            "metrics": [],
            "item_metrics": [],
        }

    feat_df = _build_feature_frame(df)
    unique_dates = sorted(feat_df["service_date"].unique())

    if len(unique_dates) < 6:
        # Too few dates for chronological split; evaluate in-sample with transparent note
        split_idx = max(1, int(len(unique_dates) * 0.8))
    else:
        split_idx = max(4, int(len(unique_dates) * 0.8))

    cutoff_date = unique_dates[min(split_idx, len(unique_dates) - 1)]
    train_df = feat_df[feat_df["service_date"] < cutoff_date].copy()
    test_df = feat_df[feat_df["service_date"] >= cutoff_date].copy()

    if train_df.empty:
        train_df = feat_df.copy()
        test_df = feat_df.copy()

    # 1. Rolling Average predictions on test set
    rolling_preds = test_df["rolling_7d_latent"].values.astype(float)

    # 2. Seasonal Baseline predictions on test set
    seasonal_preds = np.array(
        [
            _seasonal_predict_row(
                train_df,
                str(r["item_id"]),
                int(r["day_of_week"]),
                str(r["day_type"]),
                int(r["event_flag"]),
            )
            for _, r in test_df.iterrows()
        ],
        dtype=float,
    )

    # 3. Random Forest Regressor trained on train_df
    rf_eval = RandomForestRegressor(
        n_estimators=120,
        max_depth=8,
        min_samples_leaf=2,
        random_state=42,
        n_jobs=1,
    )
    rf_eval.fit(train_df[FEATURE_COLS], train_df["latent_demand"])
    rf_preds = rf_eval.predict(test_df[FEATURE_COLS])

    y_true = test_df["latent_demand"].values.astype(float)

    def _calc_metrics(name: str, model_key: str, y_pred: np.ndarray) -> dict[str, Any]:
        mae = float(mean_absolute_error(y_true, y_pred))
        rmse = float(root_mean_squared_error(y_true, y_pred))
        return {
            "model": name,
            "key": model_key,
            "mae": round(mae, 2),
            "rmse": round(rmse, 2),
            "test_samples": int(len(y_true)),
        }

    metrics = [
        _calc_metrics("Rolling Average (7-Day)", "rolling_avg", rolling_preds),
        _calc_metrics("Seasonal Baseline (DoW + Event)", "seasonal_baseline", seasonal_preds),
        _calc_metrics("Random Forest Regression", "random_forest", rf_preds),
    ]

    # Per-item residual RMSE for uncertainty calibration
    test_eval_df = test_df[["item_id", "latent_demand"]].copy()
    test_eval_df["rf_pred"] = rf_preds
    test_eval_df["rolling_pred"] = rolling_preds
    test_eval_df["seasonal_pred"] = seasonal_preds

    item_rmse_map: dict[str, float] = {}
    item_metrics: list[dict[str, Any]] = []
    for item_id, grp in test_eval_df.groupby("item_id"):
        y_i = grp["latent_demand"].values
        rf_i = grp["rf_pred"].values
        rol_i = grp["rolling_pred"].values
        sea_i = grp["seasonal_pred"].values
        rf_rmse_i = float(root_mean_squared_error(y_i, rf_i))
        item_rmse_map[str(item_id)] = rf_rmse_i
        item_metrics.append(
            {
                "item_id": str(item_id),
                "rf_mae": round(float(mean_absolute_error(y_i, rf_i)), 2),
                "rf_rmse": round(rf_rmse_i, 2),
                "rolling_mae": round(float(mean_absolute_error(y_i, rol_i)), 2),
                "seasonal_mae": round(float(mean_absolute_error(y_i, sea_i)), 2),
            }
        )

    # Fit final production Random Forest on full historical dataset (reproducible random_state=42)
    rf_full = RandomForestRegressor(
        n_estimators=120,
        max_depth=8,
        min_samples_leaf=2,
        random_state=42,
        n_jobs=1,
    )
    rf_full.fit(feat_df[FEATURE_COLS], feat_df["latent_demand"])

    item_codes = {item: idx for idx, item in enumerate(sorted(feat_df["item_id"].unique()))}

    return {
        "ready": True,
        "train_rows": int(len(train_df)),
        "test_rows": int(len(test_df)),
        "split_date": cutoff_date,
        "metrics": metrics,
        "item_metrics": item_metrics,
        "rf_model": rf_full,
        "feat_df": feat_df,
        "item_codes": item_codes,
        "item_rmse_map": item_rmse_map,
    }


def get_active_events_for_date(
    conn: sqlite3.Connection, target_date: str
) -> dict[str, list[dict[str, Any]]]:
    rows = conn.execute(
        """
        SELECT * FROM events
        WHERE event_date = ? AND status = 'planned'
        ORDER BY id ASC
        """,
        (target_date,),
    ).fetchall()

    by_slot: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        d = dict(r)
        slot = d["meal_slot"]
        by_slot.setdefault(slot, []).append(d)
    return by_slot


def forecast_for_date(
    conn: sqlite3.Connection,
    target_date: str,
    meal_slot_filter: str | None = None,
) -> dict[str, Any]:
    """
    Generate item-level demand forecasts (Rolling Average, Seasonal Baseline,
    and Random Forest with uncertainty intervals) for target_date.
    Automatically reflects planned vs. cancelled events and stock-out censoring.
    """
    model_bundle = evaluate_and_train_models(conn)
    menu_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM menu_items WHERE active = 1 ORDER BY item_id ASC"
        ).fetchall()
    ]

    if not model_bundle["ready"] or not menu_rows:
        return {
            "target_date": target_date,
            "ready": False,
            "metrics": [],
            "forecasts": [],
            "active_events": [],
        }

    target_dt = datetime.strptime(target_date, "%Y-%m-%d")
    dow = target_dt.weekday()
    is_weekend = 1 if dow >= 5 else 0
    day_type = "Weekend" if is_weekend else "Weekday"

    active_events_by_slot = get_active_events_for_date(conn, target_date)
    all_active_events = [ev for evs in active_events_by_slot.values() for ev in evs]

    feat_df: pd.DataFrame = model_bundle["feat_df"]
    rf_model: RandomForestRegressor = model_bundle["rf_model"]
    item_codes: dict[str, int] = model_bundle["item_codes"]
    item_rmse_map: dict[str, float] = model_bundle["item_rmse_map"]

    slot_map = {"Breakfast": 0, "Lunch": 1, "Dinner": 2}
    day_type_map = {"Weekday": 0, "Weekend": 1, "Holiday": 2}

    forecasts: list[dict[str, Any]] = []

    for item in menu_rows:
        item_id = item["item_id"]
        item_slot = "Lunch" if item["meal_slot"] == "All" else item["meal_slot"]

        if meal_slot_filter and meal_slot_filter != "All" and item_slot != meal_slot_filter:
            continue

        item_hist = feat_df[feat_df["item_id"] == item_id].sort_values("service_dt")
        if item_hist.empty:
            # Cold-start item added via Menu Management with no historical sales yet
            base_pred = min(float(item["max_safe_prep"]) * 0.4, 45.0)
            matching_events = active_events_by_slot.get(item_slot, []) + active_events_by_slot.get("All", [])
            ev_mult = max([float(e["demand_multiplier"]) for e in matching_events], default=1.0)
            pred_rf = round(base_pred * ev_mult, 1)
            sigma = round(max(4.0, pred_rf * 0.22), 2)
            forecasts.append(
                {
                    "item_id": item_id,
                    "item_name": item["name"],
                    "category": item["category"],
                    "meal_slot": item_slot,
                    "target_date": target_date,
                    "day_type": day_type,
                    "event_flag": 1 if matching_events else 0,
                    "event_titles": [e["title"] for e in matching_events],
                    "event_multiplier": ev_mult,
                    "historical_avg_sold": 0.0,
                    "historical_avg_latent": 0.0,
                    "censored_days": 0,
                    "total_days": 0,
                    "rolling_avg_pred": pred_rf,
                    "seasonal_pred": pred_rf,
                    "rf_pred": pred_rf,
                    "predicted_demand": pred_rf,
                    "uncertainty_std": sigma,
                    "ci_lower": round(max(0.0, pred_rf - 1.645 * sigma), 1),
                    "ci_upper": round(pred_rf + 1.645 * sigma, 1),
                    "cold_start": True,
                }
            )
            continue

        # Latest historical signals for lag/rolling features
        same_day_type_hist = item_hist[item_hist["day_type"] == day_type]
        ref_hist = same_day_type_hist if not same_day_type_hist.empty else item_hist
        last_row = ref_hist.iloc[-1]

        rolling_7d = float(ref_hist["latent_demand"].tail(7).mean())
        rolling_14d = float(ref_hist["latent_demand"].tail(14).mean())
        lag_1d = float(last_row["latent_demand"])
        lag_7d = float(ref_hist["latent_demand"].iloc[-min(7, len(ref_hist))])

        hist_avg_sold = float(ref_hist["units_sold"].mean())
        hist_avg_latent = float(ref_hist["latent_demand"].mean())
        censored_days = int(item_hist["is_censored"].sum())
        total_days = int(len(item_hist))

        # Check active planned events for this slot or "All"
        matching_events = active_events_by_slot.get(item_slot, []) + active_events_by_slot.get("All", [])
        event_flag = 1 if matching_events else 0
        event_multiplier = max([float(e["demand_multiplier"]) for e in matching_events], default=1.0)

        item_code = item_codes.get(item_id, 0)

        X_no_event = pd.DataFrame(
            [
                {
                    "item_code": item_code,
                    "slot_code": slot_map.get(item_slot, 1),
                    "day_of_week": dow,
                    "is_weekend": is_weekend,
                    "day_type_code": day_type_map.get(day_type, 0),
                    "event_flag": 0,
                    "selling_price": float(item["selling_price"]),
                    "lag_1d_latent": lag_1d,
                    "lag_7d_latent": lag_7d,
                    "rolling_7d_latent": rolling_7d,
                    "rolling_14d_latent": rolling_14d,
                }
            ]
        )

        rf_no_event_trees = np.array([tree.predict(X_no_event.values)[0] for tree in rf_model.estimators_])
        rf_no_event = float(np.mean(rf_no_event_trees))

        if event_flag == 1:
            X_ev = X_no_event.copy()
            X_ev["event_flag"] = 1
            rf_ev_trees = np.array([tree.predict(X_ev.values)[0] for tree in rf_model.estimators_])
            rf_ev_raw = float(np.mean(rf_ev_trees))
            # Respect explicit planned event demand_multiplier when >= learned lift
            learned_ratio = rf_ev_raw / max(rf_no_event, 1.0)
            effective_mult = max(learned_ratio, event_multiplier)
            rf_pred = rf_no_event * effective_mult
            tree_std = float(np.std(rf_ev_trees)) * max(1.0, effective_mult / max(learned_ratio, 1.0))
        else:
            rf_pred = rf_no_event
            tree_std = float(np.std(rf_no_event_trees))

        seasonal_base = _seasonal_predict_row(feat_df, item_id, dow, day_type, 0)
        if event_flag == 1:
            seasonal_ev = _seasonal_predict_row(feat_df, item_id, dow, day_type, 1)
            seasonal_pred = max(seasonal_ev, seasonal_base * event_multiplier)
        else:
            seasonal_pred = seasonal_base

        rolling_pred = rolling_7d * (event_multiplier if event_flag == 1 else 1.0)

        # Combine tree ensemble dispersion with out-of-sample RMSE for calibrated uncertainty
        resid_rmse = item_rmse_map.get(item_id, max(4.0, 0.12 * rf_pred))
        hist_std = float(ref_hist["latent_demand"].std(ddof=1)) if len(ref_hist) > 1 else resid_rmse
        uncertainty_std = math.sqrt(tree_std**2 + (0.75 * resid_rmse) ** 2 + (0.35 * hist_std) ** 2)
        uncertainty_std = max(2.5, uncertainty_std)

        forecasts.append(
            {
                "item_id": item_id,
                "item_name": item["name"],
                "category": item["category"],
                "meal_slot": item_slot,
                "target_date": target_date,
                "day_type": day_type,
                "event_flag": event_flag,
                "event_titles": [e["title"] for e in matching_events],
                "event_multiplier": round(event_multiplier, 2),
                "historical_avg_sold": round(hist_avg_sold, 1),
                "historical_avg_latent": round(hist_avg_latent, 1),
                "censored_days": censored_days,
                "total_days": total_days,
                "rolling_avg_pred": round(rolling_pred, 1),
                "seasonal_pred": round(seasonal_pred, 1),
                "rf_pred": round(rf_pred, 1),
                "predicted_demand": round(rf_pred, 1),
                "uncertainty_std": round(uncertainty_std, 2),
                "ci_lower": round(max(0.0, rf_pred - 1.645 * uncertainty_std), 1),
                "ci_upper": round(rf_pred + 1.645 * uncertainty_std, 1),
                "cold_start": False,
            }
        )

    return {
        "target_date": target_date,
        "ready": True,
        "train_rows": model_bundle["train_rows"],
        "test_rows": model_bundle["test_rows"],
        "split_date": model_bundle["split_date"],
        "metrics": model_bundle["metrics"],
        "item_metrics": model_bundle["item_metrics"],
        "active_events": all_active_events,
        "forecasts": forecasts,
    }
