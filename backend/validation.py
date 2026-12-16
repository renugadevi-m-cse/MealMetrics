import csv
import io
import json
import sqlite3
import uuid
from datetime import datetime
from typing import Any

REQUIRED_COLUMNS = [
    "service_date",
    "meal_slot",
    "item_id",
    "units_prepared",
    "units_sold",
    "leftover_units",
    "price_band",
    "event_flag",
    "day_type",
]

VALID_MEAL_SLOTS = {"Breakfast", "Lunch", "Dinner"}
VALID_PRICE_BANDS = {"Budget", "Standard", "Premium"}
VALID_DAY_TYPES = {"Weekday", "Weekend", "Holiday"}


def _parse_int(val: Any, field_name: str) -> tuple[int | None, str | None]:
    if val is None or str(val).strip() == "":
        return None, f"Missing value for '{field_name}'"
    try:
        num_float = float(str(val).strip())
        if not num_float.is_integer():
            return None, f"'{field_name}' must be an integer, got '{val}'"
        num = int(num_float)
        if num < 0:
            return None, f"'{field_name}' cannot be negative, got {num}"
        return num, None
    except ValueError:
        return None, f"Invalid integer for '{field_name}': '{val}'"


def _parse_event_flag(val: Any) -> tuple[int | None, str | None]:
    if val is None or str(val).strip() == "":
        return None, "Missing value for 'event_flag'"
    s = str(val).strip().lower()
    if s in {"1", "1.0", "true", "yes", "y"}:
        return 1, None
    if s in {"0", "0.0", "false", "no", "n"}:
        return 0, None
    return None, f"Invalid event_flag '{val}' (expected 0 or 1)"


def _parse_date(val: Any) -> tuple[str | None, str | None]:
    if val is None or str(val).strip() == "":
        return None, "Missing value for 'service_date'"
    s = str(val).strip()
    try:
        dt = datetime.strptime(s, "%Y-%m-%d")
        return dt.strftime("%Y-%m-%d"), None
    except ValueError:
        return None, f"Invalid service_date '{s}' (expected YYYY-MM-DD)"


def validate_and_ingest_csv(
    conn: sqlite3.Connection,
    csv_text: str,
    filename: str = "upload.csv",
    replace_existing: bool = False,
) -> dict[str, Any]:
    """
    Validate CSV rows for missing fields, duplicates, invalid types,
    menu existence, and inventory reconciliation (Prepared = Sold + Leftover
    when no other disposal is documented).
    """
    stream = io.StringIO(csv_text.strip())
    reader = csv.DictReader(stream)

    if not reader.fieldnames:
        return {
            "ok": False,
            "error": "CSV file is empty or missing a header row.",
            "total_rows": 0,
            "accepted_rows": 0,
            "rejected_rows": 0,
            "errors": [],
        }

    normalized_headers = [h.strip() for h in reader.fieldnames if h is not None]
    missing_cols = [c for c in REQUIRED_COLUMNS if c not in normalized_headers]
    if missing_cols:
        return {
            "ok": False,
            "error": f"Missing required CSV columns: {', '.join(missing_cols)}",
            "total_rows": 0,
            "accepted_rows": 0,
            "rejected_rows": 0,
            "errors": [],
        }

    known_items = {
        row["item_id"]
        for row in conn.execute("SELECT item_id FROM menu_items").fetchall()
    }

    seen_keys: set[tuple[str, str, str]] = set()
    valid_records: list[tuple[Any, ...]] = []
    errors: list[dict[str, Any]] = []
    censored_count = 0
    reconciled_count = 0
    total_rows = 0

    has_disposal_col = "other_disposal_units" in normalized_headers

    for row_idx, raw_row in enumerate(reader, start=2):
        total_rows += 1
        row = {k.strip(): (v.strip() if isinstance(v, str) else v) for k, v in raw_row.items() if k}

        row_errors: list[str] = []

        service_date, err = _parse_date(row.get("service_date"))
        if err:
            row_errors.append(err)

        meal_slot = (row.get("meal_slot") or "").strip().title()
        if not meal_slot:
            row_errors.append("Missing value for 'meal_slot'")
        elif meal_slot not in VALID_MEAL_SLOTS:
            row_errors.append(
                f"Invalid meal_slot '{row.get('meal_slot')}' (expected Breakfast, Lunch, or Dinner)"
            )

        item_id = (row.get("item_id") or "").strip()
        if not item_id:
            row_errors.append("Missing value for 'item_id'")
        elif item_id not in known_items:
            row_errors.append(
                f"Unknown item_id '{item_id}' (add item in Menu Management first)"
            )

        units_prepared, err = _parse_int(row.get("units_prepared"), "units_prepared")
        if err:
            row_errors.append(err)

        units_sold, err = _parse_int(row.get("units_sold"), "units_sold")
        if err:
            row_errors.append(err)

        leftover_units, err = _parse_int(row.get("leftover_units"), "leftover_units")
        if err:
            row_errors.append(err)

        other_disposal = 0
        if has_disposal_col and str(row.get("other_disposal_units", "")).strip() != "":
            parsed_disp, err = _parse_int(
                row.get("other_disposal_units"), "other_disposal_units"
            )
            if err:
                row_errors.append(err)
            elif parsed_disp is not None:
                other_disposal = parsed_disp

        price_band = (row.get("price_band") or "").strip().title()
        if not price_band:
            row_errors.append("Missing value for 'price_band'")
        elif price_band not in VALID_PRICE_BANDS:
            row_errors.append(
                f"Invalid price_band '{row.get('price_band')}' (expected Budget, Standard, or Premium)"
            )

        event_flag, err = _parse_event_flag(row.get("event_flag"))
        if err:
            row_errors.append(err)

        day_type = (row.get("day_type") or "").strip().title()
        if not day_type:
            row_errors.append("Missing value for 'day_type'")
        elif day_type not in VALID_DAY_TYPES:
            row_errors.append(
                f"Invalid day_type '{row.get('day_type')}' (expected Weekday, Weekend, or Holiday)"
            )

        # Duplicate check inside CSV
        if service_date and meal_slot and item_id:
            key = (service_date, meal_slot, item_id)
            if key in seen_keys:
                row_errors.append(
                    f"Duplicate record for ({service_date}, {meal_slot}, {item_id}) in CSV"
                )
            else:
                seen_keys.add(key)

        # Inventory reconciliation check: Prepared = Sold + Leftover (+ documented other disposal)
        if (
            units_prepared is not None
            and units_sold is not None
            and leftover_units is not None
        ):
            if units_sold > units_prepared:
                row_errors.append(
                    f"units_sold ({units_sold}) cannot exceed units_prepared ({units_prepared})"
                )
            expected_total = units_sold + leftover_units + other_disposal
            if units_prepared != expected_total:
                if other_disposal == 0:
                    row_errors.append(
                        f"Inventory reconciliation failed: Prepared ({units_prepared}) != Sold ({units_sold}) + Leftover ({leftover_units})"
                    )
                else:
                    row_errors.append(
                        f"Inventory reconciliation failed: Prepared ({units_prepared}) != Sold ({units_sold}) + Leftover ({leftover_units}) + Disposal ({other_disposal})"
                    )

        if row_errors:
            errors.append(
                {
                    "row": row_idx,
                    "item_id": item_id or "—",
                    "service_date": row.get("service_date") or "—",
                    "messages": row_errors,
                }
            )
            continue

        assert units_prepared is not None
        assert units_sold is not None
        assert leftover_units is not None
        assert event_flag is not None
        assert service_date is not None

        stockout_censored = 1 if (leftover_units == 0 and units_prepared > 0) else 0
        if stockout_censored:
            censored_count += 1
        reconciled_count += 1

        valid_records.append(
            (
                service_date,
                meal_slot,
                item_id,
                units_prepared,
                units_sold,
                leftover_units,
                other_disposal,
                price_band,
                event_flag,
                day_type,
                stockout_censored,
                1,
                "uploaded",
            )
        )

    batch_id = f"BATCH-{uuid.uuid4().hex[:8].upper()}"
    now_iso = datetime.now().isoformat(timespec="seconds")

    if valid_records:
        if replace_existing:
            conn.execute("DELETE FROM sales_records")

        rows_with_batch = [(*r, batch_id) for r in valid_records]
        conn.executemany(
            """
            INSERT INTO sales_records (
                service_date, meal_slot, item_id, units_prepared, units_sold,
                leftover_units, other_disposal_units, price_band, event_flag,
                day_type, stockout_censored, reconciled, data_origin, upload_batch_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(service_date, meal_slot, item_id) DO UPDATE SET
                units_prepared = excluded.units_prepared,
                units_sold = excluded.units_sold,
                leftover_units = excluded.leftover_units,
                other_disposal_units = excluded.other_disposal_units,
                price_band = excluded.price_band,
                event_flag = excluded.event_flag,
                day_type = excluded.day_type,
                stockout_censored = excluded.stockout_censored,
                reconciled = excluded.reconciled,
                data_origin = excluded.data_origin,
                upload_batch_id = excluded.upload_batch_id
            """,
            rows_with_batch,
        )

    summary = {
        "batch_id": batch_id,
        "filename": filename,
        "uploaded_at": now_iso,
        "total_rows": total_rows,
        "accepted_rows": len(valid_records),
        "rejected_rows": len(errors),
        "censored_rows": censored_count,
        "reconciled_rows": reconciled_count,
        "errors": errors[:50],
    }

    conn.execute(
        """
        INSERT INTO upload_logs (
            batch_id, filename, uploaded_at, total_rows, accepted_rows,
            rejected_rows, censored_rows, reconciled_rows, summary_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            batch_id,
            filename,
            now_iso,
            total_rows,
            len(valid_records),
            len(errors),
            censored_count,
            reconciled_count,
            json.dumps(summary),
        ),
    )
    conn.commit()

    return {"ok": True, **summary}
