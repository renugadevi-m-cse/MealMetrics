import os
import tempfile

from backend.database import get_connection, init_schema, seed_synthetic_data
from backend.forecasting import evaluate_and_train_models, forecast_for_date, load_sales_dataframe


def _make_temp_db():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    conn = get_connection(path)
    init_schema(conn)
    seed_synthetic_data(conn, force=True)
    return conn, path


def test_at01_bestseller_sells_out_early_censoring_uplift():
    """
    AT-01: A best-selling item sells out early.
    Verifies stock-out censoring marks leftover_units == 0 rows as censored,
    estimates latent_demand > units_sold, and forecasts higher than naive observed sales average.
    """
    conn, path = _make_temp_db()
    try:
        df = load_sales_dataframe(conn)
        bestseller = df[df["item_id"] == "ITEM-101"]
        censored_rows = bestseller[bestseller["is_censored"]]

        assert len(censored_rows) > 0, "Best-selling ITEM-101 should have early sell-out days."
        assert (censored_rows["leftover_units"] == 0).all()
        assert (censored_rows["latent_demand"] > censored_rows["units_sold"]).all()

        # Forecast for a weekday with no event vs historical observed sales
        conn.execute("UPDATE events SET status = 'cancelled'")
        conn.commit()
        fc = forecast_for_date(conn, "2026-12-15")
        item_101_fc = next(f for f in fc["forecasts"] if f["item_id"] == "ITEM-101")

        assert item_101_fc["historical_avg_latent"] > item_101_fc["historical_avg_sold"]
        assert item_101_fc["predicted_demand"] > item_101_fc["historical_avg_sold"]
        assert item_101_fc["uncertainty_std"] > 0
        assert item_101_fc["ci_lower"] < item_101_fc["predicted_demand"] < item_101_fc["ci_upper"]
    finally:
        conn.close()
        os.unlink(path)


def test_models_evaluation_mae_rmse_and_reproducibility():
    conn, path = _make_temp_db()
    try:
        res1 = evaluate_and_train_models(conn)
        res2 = evaluate_and_train_models(conn)

        assert res1["ready"] is True
        assert len(res1["metrics"]) == 3
        model_keys = {m["key"] for m in res1["metrics"]}
        assert model_keys == {"rolling_avg", "seasonal_baseline", "random_forest"}

        for m1, m2 in zip(res1["metrics"], res2["metrics"]):
            assert m1["mae"] == m2["mae"]
            assert m1["rmse"] == m2["rmse"]
            assert m1["mae"] >= 0
            assert m1["rmse"] >= m1["mae"]
    finally:
        conn.close()
        os.unlink(path)
