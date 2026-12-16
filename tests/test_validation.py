import tempfile
import os

from backend.database import get_connection, init_schema, seed_synthetic_data
from backend.validation import validate_and_ingest_csv


def _make_temp_db():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    conn = get_connection(path)
    init_schema(conn)
    seed_synthetic_data(conn, force=True)
    return conn, path


def test_csv_validation_rejects_missing_duplicate_and_unreconciled_rows():
    conn, path = _make_temp_db()
    try:
        csv_text = (
            "service_date,meal_slot,item_id,units_prepared,units_sold,leftover_units,price_band,event_flag,day_type\n"
            "2026-12-15,Lunch,ITEM-101,130,130,0,Premium,0,Weekday\n"
            "2026-12-15,Lunch,ITEM-101,130,120,10,Premium,0,Weekday\n"  # duplicate key
            "2026-12-15,Lunch,ITEM-102,100,80,10,Standard,0,Weekday\n"  # Prepared 100 != 80 + 10
            "2026-12-15,Dinner,,70,60,10,Premium,0,Weekday\n"           # missing item_id
            "bad-date,Breakfast,ITEM-105,60,50,10,Budget,0,Weekday\n"   # bad date
        )
        res = validate_and_ingest_csv(conn, csv_text, filename="test_mixed.csv")
        assert res["ok"] is True
        assert res["total_rows"] == 5
        assert res["accepted_rows"] == 1
        assert res["rejected_rows"] == 4
        assert res["censored_rows"] == 1
        assert res["reconciled_rows"] == 1

        error_msgs = " | ".join(
            msg for err in res["errors"] for msg in err["messages"]
        )
        assert "Duplicate record" in error_msgs
        assert "Inventory reconciliation failed" in error_msgs
        assert "Missing value for 'item_id'" in error_msgs
        assert "Invalid service_date" in error_msgs
    finally:
        conn.close()
        os.unlink(path)


def test_csv_reconciliation_with_documented_other_disposal():
    conn, path = _make_temp_db()
    try:
        csv_text = (
            "service_date,meal_slot,item_id,units_prepared,units_sold,leftover_units,other_disposal_units,price_band,event_flag,day_type\n"
            "2026-12-15,Lunch,ITEM-102,100,85,10,5,Standard,0,Weekday\n"
        )
        res = validate_and_ingest_csv(conn, csv_text, filename="disposal_ok.csv")
        assert res["ok"] is True
        assert res["accepted_rows"] == 1
        assert res["rejected_rows"] == 0
    finally:
        conn.close()
        os.unlink(path)
