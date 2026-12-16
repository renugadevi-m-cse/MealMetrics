import csv
import io
import os
import sqlite3
from datetime import datetime
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from backend.planner import build_preparation_plan


def _register_pdf_fonts() -> tuple[str, str, str]:
    """
    Register Unicode TrueType fonts supporting the Indian Rupee symbol (₹ / U+20B9).
    Falls back to built-in Helvetica if unavailable.
    """
    regular_candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    ]
    bold_candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    ]
    reg_path = next((p for p in regular_candidates if os.path.exists(p)), None)
    bold_path = next((p for p in bold_candidates if os.path.exists(p)), None)

    if reg_path:
        try:
            if "CanteenSans" not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont("CanteenSans", reg_path))
            if bold_path and "CanteenSans-Bold" not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont("CanteenSans-Bold", bold_path))
            bold_name = "CanteenSans-Bold" if bold_path else "CanteenSans"
            return "CanteenSans", bold_name, "CanteenSans"
        except Exception:
            pass
    return "Helvetica", "Helvetica-Bold", "Helvetica-Oblique"


def format_inr(amount: float) -> str:
    """Format a numeric amount in Indian Rupee en-IN grouping (e.g., ₹1,00,000.00)."""
    val = float(amount or 0.0)
    neg = val < 0
    abs_val = abs(val)
    whole_str, dec_str = f"{abs_val:.2f}".split(".")
    if len(whole_str) > 3:
        last3 = whole_str[-3:]
        rest = whole_str[:-3]
        groups = []
        while len(rest) > 2:
            groups.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.insert(0, rest)
        formatted_int = ",".join(groups) + "," + last3
    else:
        formatted_int = whole_str
    sign = "-" if neg else ""
    return f"{sign}₹{formatted_int}.{dec_str}"


def get_dataset_origin_summary(conn: sqlite3.Connection) -> dict[str, int]:
    rows = conn.execute(
        """
        SELECT data_origin, COUNT(*) AS cnt
        FROM sales_records
        GROUP BY data_origin
        """
    ).fetchall()
    counts = {r["data_origin"]: int(r["cnt"]) for r in rows}
    synthetic_cnt = counts.get("synthetic", 0)
    uploaded_cnt = counts.get("uploaded", 0)
    return {
        "synthetic_rows": synthetic_cnt,
        "uploaded_rows": uploaded_cnt,
        "total_rows": synthetic_cnt + uploaded_cnt,
    }


def generate_csv_report(
    conn: sqlite3.Connection,
    report_type: str,
    target_date: str,
    meal_slot: str = "All",
) -> tuple[str, str]:
    """Return (filename, csv_content with UTF-8 BOM) for forecasting, simulation, or analytics."""
    output = io.StringIO()
    output.write("\ufeff")
    writer = csv.writer(output)
    origin = get_dataset_origin_summary(conn)

    if report_type == "cost_simulation":
        plan = build_preparation_plan(conn, target_date, meal_slot)
        writer.writerow(["MealMetrics — Smart Canteen Food Waste Planner | Cost Simulation Report (INR)"])
        writer.writerow(["Predict Smarter. Prepare Better. Waste Less."])
        writer.writerow(
            [
                f"Target Date: {target_date}",
                f"Meal Slot: {meal_slot}",
                f"Shortage Penalty: {format_inr(plan['shortage_penalty'])}",
                f"Dataset Origin: {origin['synthetic_rows']} synthetic / {origin['uploaded_rows']} uploaded records",
            ]
        )
        writer.writerow([])
        writer.writerow(
            [
                "Policy",
                "Total Prep Qty",
                "Expected Sold",
                "Expected Leftover",
                "Expected Unmet",
                "Expected Waste Cost (₹)",
                "Expected Lost-Sales Cost (₹)",
                "Expected Total Cost (₹)",
            ]
        )
        for p in plan["policies"]:
            writer.writerow(
                [
                    p["policy"],
                    p["total_prep_qty"],
                    p["expected_sold"],
                    p["expected_leftover"],
                    p["expected_unmet"],
                    format_inr(p["expected_waste_cost"]),
                    format_inr(p["expected_lost_sales_cost"]),
                    format_inr(p["expected_total_cost"]),
                ]
            )
        return f"mealmetrics_cost_simulation_{target_date}.csv", output.getvalue()

    if report_type == "analytics":
        rows = conn.execute(
            """
            SELECT s.service_date, s.meal_slot, s.item_id, m.name AS item_name,
                   s.units_prepared, s.units_sold, s.leftover_units,
                   ROUND(s.leftover_units * m.prep_cost, 2) AS waste_cost_inr,
                   s.stockout_censored, s.reconciled, s.event_flag, s.day_type, s.data_origin
            FROM sales_records s
            JOIN menu_items m ON m.item_id = s.item_id
            ORDER BY s.service_date DESC, s.meal_slot ASC, s.item_id ASC
            """
        ).fetchall()
        writer.writerow(
            [
                "service_date",
                "meal_slot",
                "item_id",
                "item_name",
                "units_prepared",
                "units_sold",
                "leftover_units",
                "waste_cost_inr (₹)",
                "stockout_censored",
                "reconciled",
                "event_flag",
                "day_type",
                "data_origin",
            ]
        )
        for r in rows:
            row_list = list(r)
            row_list[7] = format_inr(float(row_list[7]))
            writer.writerow(row_list)
        return f"mealmetrics_analytics_history_{target_date}.csv", output.getvalue()

    # Default: forecasting & preparation plan
    plan = build_preparation_plan(conn, target_date, meal_slot)
    writer.writerow(["MealMetrics — Smart Canteen Food Waste Planner | Forecast & Preparation Plan (INR)"])
    writer.writerow(["Predict Smarter. Prepare Better. Waste Less."])
    writer.writerow(
        [
            f"Target Date: {target_date}",
            f"Meal Slot: {meal_slot}",
            f"Shortage Penalty: {format_inr(plan['shortage_penalty'])}",
            f"Dataset Origin: {origin['synthetic_rows']} synthetic / {origin['uploaded_rows']} uploaded records",
        ]
    )
    writer.writerow([])
    writer.writerow(
        [
            "Item ID",
            "Item Name",
            "Meal Slot",
            "Predicted Demand",
            "Uncertainty (SD)",
            "90% CI Lower",
            "90% CI Upper",
            "Recommended Prep Qty",
            "Final Qty (With Override)",
            "Max Safe Prep",
            "Shelf Life (h)",
            "Expected Waste Cost (₹)",
            "Expected Lost-Sales Cost (₹)",
            "Expected Total Cost (₹)",
            "Override Reason",
        ]
    )
    for item in plan["items"]:
        writer.writerow(
            [
                item["item_id"],
                item["item_name"],
                item["meal_slot"],
                item["predicted_demand"],
                item["uncertainty_std"],
                item["ci_lower"],
                item["ci_upper"],
                item["recommended_qty"],
                item["final_qty"],
                item["max_safe_prep"],
                item["shelf_life_hours"],
                format_inr(item["expected_waste_cost"]),
                format_inr(item["expected_lost_sales_cost"]),
                format_inr(item["expected_total_cost"]),
                item["override_reason"],
            ]
        )
    return f"mealmetrics_forecast_plan_{target_date}.csv", output.getvalue()


def generate_pdf_report(
    conn: sqlite3.Connection,
    target_date: str,
    meal_slot: str = "All",
) -> tuple[str, bytes]:
    """Generate a clean PDF summary report with Forecast, Model Metrics, and INR Cost Simulation."""
    plan = build_preparation_plan(conn, target_date, meal_slot)
    origin = get_dataset_origin_summary(conn)
    font_reg, font_bold, font_italic = _register_pdf_fonts()

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=landscape(letter),
        leftMargin=0.5 * inch,
        rightMargin=0.5 * inch,
        topMargin=0.5 * inch,
        bottomMargin=0.5 * inch,
    )

    styles = getSampleStyleSheet()
    for style_key in ("Title", "Heading2", "Normal", "Italic"):
        styles[style_key].fontName = (
            font_bold if style_key in ("Title", "Heading2") else font_italic if style_key == "Italic" else font_reg
        )

    elements: list[Any] = []

    elements.append(
        Paragraph("MealMetrics — Operational Report (INR ₹)", styles["Title"])
    )
    elements.append(
        Paragraph(
            "<b>Smart Canteen Food Waste Planner</b> · <i>Predict Smarter. Prepare Better. Waste Less.</i>",
            styles["Normal"],
        )
    )
    elements.append(Spacer(1, 6))
    meta_text = (
        f"Target Date: <b>{target_date}</b> | Meal Slot: <b>{meal_slot}</b> | "
        f"Shortage Penalty: <b>{format_inr(plan['shortage_penalty'])}/unit</b> | "
        f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}"
    )
    elements.append(Paragraph(meta_text, styles["Normal"]))
    origin_text = (
        f"Data Provenance: {origin['synthetic_rows']} synthetic baseline records, "
        f"{origin['uploaded_rows']} user-uploaded records. Stock-out censoring and "
        f"food-safety shelf-life constraints applied."
    )
    elements.append(Paragraph(origin_text, styles["Italic"]))
    elements.append(Spacer(1, 14))

    # 1. Model Accuracy Comparison
    elements.append(Paragraph("1. Demand Forecasting Model Evaluation (Chronological Holdout)", styles["Heading2"]))
    if plan["metrics"]:
        m_data = [["Model", "MAE (Portions)", "RMSE (Portions)", "Test Samples"]]
        for m in plan["metrics"]:
            m_data.append([m["model"], f"{m['mae']:.2f}", f"{m['rmse']:.2f}", str(m["test_samples"])])
        m_table = Table(m_data, colWidths=[3.2 * inch, 1.5 * inch, 1.5 * inch, 1.3 * inch])
        m_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#133A27")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), font_bold),
                    ("FONTNAME", (0, 1), (-1, -1), font_reg),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E5E0D5")),
                    ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#FAF8F3")]),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        elements.append(m_table)
        elements.append(Spacer(1, 14))

    # 2. Policy Cost Simulation
    elements.append(Paragraph("2. Preparation Policy Cost Comparison (INR ₹)", styles["Heading2"]))
    if plan["policies"]:
        p_data = [
            [
                "Policy",
                "Total Prep",
                "Exp. Sold",
                "Exp. Waste",
                "Exp. Unmet",
                "Waste Cost",
                "Lost-Sales Cost",
                "Total Cost",
            ]
        ]
        for p in plan["policies"]:
            p_data.append(
                [
                    p["policy"],
                    str(p["total_prep_qty"]),
                    f"{p['expected_sold']:.1f}",
                    f"{p['expected_leftover']:.1f}",
                    f"{p['expected_unmet']:.1f}",
                    format_inr(p["expected_waste_cost"]),
                    format_inr(p["expected_lost_sales_cost"]),
                    format_inr(p["expected_total_cost"]),
                ]
            )
        p_table = Table(
            p_data,
            colWidths=[2.5 * inch, 0.85 * inch, 0.85 * inch, 0.85 * inch, 0.85 * inch, 1.1 * inch, 1.25 * inch, 1.15 * inch],
        )
        p_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#133A27")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), font_bold),
                    ("FONTNAME", (0, 1), (-1, -1), font_reg),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E5E0D5")),
                    ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#FAF8F3")]),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        elements.append(p_table)
        elements.append(Spacer(1, 14))

    # 3. Item Preparation Plan
    elements.append(Paragraph("3. Item-Level Forecast & Preparation Plan (INR ₹)", styles["Heading2"]))
    if plan["items"]:
        i_data = [
            [
                "Item",
                "Slot",
                "Forecast (+/- SD)",
                "Rec. Qty",
                "Final Qty",
                "Max Safe",
                "Shelf Life",
                "Waste Cost",
                "Lost Cost",
                "Total Cost",
            ]
        ]
        for it in plan["items"]:
            i_data.append(
                [
                    f"{it['item_id']} {it['item_name'][:20]}",
                    it["meal_slot"],
                    f"{it['predicted_demand']:.1f} +/- {it['uncertainty_std']:.1f}",
                    str(it["recommended_qty"]),
                    str(it["final_qty"]),
                    str(it["max_safe_prep"]),
                    f"{it['shelf_life_hours']:g}h",
                    format_inr(it["expected_waste_cost"]),
                    format_inr(it["expected_lost_sales_cost"]),
                    format_inr(it["expected_total_cost"]),
                ]
            )
        i_table = Table(
            i_data,
            colWidths=[2.15 * inch, 0.7 * inch, 1.25 * inch, 0.65 * inch, 0.65 * inch, 0.7 * inch, 0.7 * inch, 0.9 * inch, 0.9 * inch, 0.9 * inch],
        )
        i_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F766E")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), font_bold),
                    ("FONTNAME", (0, 1), (-1, -1), font_reg),
                    ("FONTSIZE", (0, 0), (-1, -1), 8.0),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E5E0D5")),
                    ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#FAF8F3")]),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        elements.append(i_table)

    doc.build(elements)
    return f"mealmetrics_report_{target_date}.pdf", buf.getvalue()
