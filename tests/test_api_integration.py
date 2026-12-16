import os
import tempfile

from backend.app import create_app


def _create_test_client():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    app = create_app(db_path=path)
    app.config["TESTING"] = True
    client = app.test_client()

    reg_res = client.post(
        "/api/auth/register",
        json={
            "full_name": "Test Canteen Manager",
            "email": "manager@mealmetrics.test",
            "password": "StrongPassword123",
            "confirm_password": "StrongPassword123",
        },
    )
    assert reg_res.status_code == 201

    login_res = client.post(
        "/api/auth/login",
        json={
            "email": "manager@mealmetrics.test",
            "password": "StrongPassword123",
            "remember_me": False,
        },
    )
    assert login_res.status_code == 200
    token = login_res.get_json()["token"]
    client.environ_base["HTTP_AUTHORIZATION"] = f"Bearer {token}"
    return client, path


def test_at02_event_cancelled_updates_forecasts_and_recommendations():
    """
    AT-02: A planned event is cancelled and recommendations update.
    """
    client, path = _create_test_client()
    try:
        # Verify Data Overview summary exposes required metrics
        summary_res = client.get("/api/datasets/summary")
        assert summary_res.status_code == 200
        summary_data = summary_res.get_json()
        assert summary_data["stats"]["total_rows"] > 0
        assert summary_data["total_menu_items"] >= 8
        assert summary_data["data_status"] == "Operational"
        assert summary_data["last_updated_at"] is not None
        assert summary_data["historical_demand"]["avg_daily_sold"] > 0

        # 2026-12-15 has seeded planned event 'Engineering Symposium Lunch'
        res_before = client.get("/api/planner?target_date=2026-12-15&meal_slot=Lunch")
        assert res_before.status_code == 200
        before_data = res_before.get_json()
        assert len(before_data["active_events"]) >= 1
        event_id = before_data["active_events"][0]["id"]

        bestseller_before = next(
            i for i in before_data["items"] if i["item_id"] == "ITEM-101"
        )

        # Cancel the planned event
        cancel_res = client.post(f"/api/events/{event_id}/cancel")
        assert cancel_res.status_code == 200
        assert cancel_res.get_json()["event"]["status"] == "cancelled"

        res_after = client.get("/api/planner?target_date=2026-12-15&meal_slot=Lunch")
        assert res_after.status_code == 200
        after_data = res_after.get_json()
        assert len(after_data["active_events"]) == 0

        bestseller_after = next(
            i for i in after_data["items"] if i["item_id"] == "ITEM-101"
        )
        assert bestseller_after["predicted_demand"] < bestseller_before["predicted_demand"]
        assert bestseller_after["recommended_qty"] < bestseller_before["recommended_qty"]
    finally:
        os.unlink(path)


def test_menu_crud_override_and_exports():
    client, path = _create_test_client()
    try:
        # 1. Menu CRUD
        create_res = client.post(
            "/api/menu",
            json={
                "item_id": "ITEM-900",
                "name": "Quinoa Power Salad",
                "category": "Bowl",
                "meal_slot": "Lunch",
                "selling_price": 110.00,
                "prep_cost": 38.00,
                "shelf_life_hours": 3.5,
                "max_safe_prep": 90,
                "allow_carryover": True,  # Should be forced to 0 due to 3.5h <= 4h safety rule
            },
        )
        assert create_res.status_code == 201
        created = create_res.get_json()["item"]
        assert created["allow_carryover"] == 0

        # 2. Manager override within safety cap succeeds, above safety cap fails
        bad_ovr = client.post(
            "/api/overrides",
            json={
                "target_date": "2026-12-15",
                "meal_slot": "Lunch",
                "item_id": "ITEM-101",
                "override_qty": 999,
                "reason": "Exceeds holding limit",
            },
        )
        assert bad_ovr.status_code == 400

        good_ovr = client.post(
            "/api/overrides",
            json={
                "target_date": "2026-12-15",
                "meal_slot": "Lunch",
                "item_id": "ITEM-101",
                "override_qty": 155,
                "reason": "Department seminar confirmation",
            },
        )
        assert good_ovr.status_code == 201
        assert "expected_cost_diff" in good_ovr.get_json()

        # 3. Reports CSV & PDF with MealMetrics branding and INR formatting
        csv_res = client.get("/api/reports/export?format=csv&type=forecast&target_date=2026-12-15")
        assert csv_res.status_code == 200
        csv_text = csv_res.get_data(as_text=True)
        assert "MealMetrics" in csv_text
        assert "ITEM-101" in csv_text
        assert "₹" in csv_text
        assert "$" not in csv_text

        sim_csv = client.get("/api/reports/export?format=csv&type=cost_simulation&target_date=2026-12-15")
        assert sim_csv.status_code == 200
        sim_text = sim_csv.get_data(as_text=True)
        assert "MealMetrics" in sim_text
        assert "₹" in sim_text

        pdf_res = client.get("/api/reports/export?format=pdf&target_date=2026-12-15")
        assert pdf_res.status_code == 200
        assert pdf_res.data[:4] == b"%PDF"

        # 4. Delete custom menu item
        del_res = client.delete("/api/menu/ITEM-900")
        assert del_res.status_code == 200
    finally:
        os.unlink(path)


def test_inr_indian_grouping_formatter():
    from backend.reports import format_inr

    assert format_inr(1000) == "₹1,000.00"
    assert format_inr(123456.78) == "₹1,23,456.78"
    assert format_inr(-2500.5) == "-₹2,500.50"

