# MealMetrics

> **Predict Smarter. Prepare Better. Waste Less.**  
> *Official Project Title: Smart Canteen Food Waste Planner*

An intelligent food demand forecasting, preparation planning, and waste optimization platform built with **React + TypeScript + Tailwind CSS + Recharts** on the frontend and **Python Flask + Pandas + NumPy + Scikit-learn + SQLite** on the backend, with full **Indian Rupee (INR ₹)** financial reporting.

## Architecture & Folder Structure

```text
├── backend/
│   ├── app.py             # Flask REST API (/api/*) & Report endpoints
│   ├── database.py        # SQLite schema, connection manager & deterministic INR synthetic seeder
│   ├── forecasting.py     # Stock-out censoring imputation, Rolling Avg, Seasonal Baseline & Random Forest
│   ├── planner.py         # Newsvendor optimization, food-safety caps, manager overrides & 3-policy cost simulation
│   ├── reports.py         # CSV & ReportLab PDF export generators (en-IN ₹ formatting)
│   └── validation.py      # CSV ingestion, missing/duplicate checks & inventory reconciliation
├── public/
│   └── favicon.svg        # MealMetrics brand mark
├── src/
│   ├── api/client.ts      # Typed frontend API client
│   ├── components/
│   │   ├── BrandLogo.tsx  # Custom MealMetrics SVG emblem
│   │   ├── Sidebar.tsx
│   │   ├── TopBar.tsx
│   │   ├── MetricCard.tsx
│   │   └── views/         # 9 operational dashboard views
│   ├── utils/currency.ts  # Intl.NumberFormat('en-IN', { currency: 'INR' }) utilities
│   ├── types/index.ts
│   └── App.tsx
├── tests/                 # Pytest unit & integration tests (incl. AT-01, AT-02, AT-03)
├── server.ts              # Express + Vite dev/prod host + Flask child-process & /api proxy on port 3000
├── requirements.txt       # Python dependencies
└── package.json           # Node.js dependencies and scripts
```

## Key Operational Safeguards

1. **Inventory Reconciliation**: Enforces `units_prepared = units_sold + leftover_units` when no other disposal is documented.
2. **Stock-Out Censoring Correction**: Rows where `leftover_units == 0` are never treated as true unconstrained demand. Truncated-normal upper-tail expectation estimates latent unmet demand before training forecasting models.
3. **Food Safety & Shelf-Life Limits**: Hot-hold items with `shelf_life_hours <= 4.0` cannot carry over across services, and preparation recommendations and manager overrides are strictly bounded by `max_safe_prep`.
4. **Reproducible Analytics**: Deterministic random seeds (`random_state=42`, `default_rng(42)`) and discrete probability integration ensure reproducible MAE, RMSE, and policy cost calculations.
5. **Synthetic Data Transparency**: Seeded baseline records are tagged `data_origin = 'synthetic'` and clearly distinguished from user-uploaded CSV records across the UI and exports.

## Setup Instructions

### 1. Python Backend Environment
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Frontend & Node.js Host
```bash
npm install
```

### 3. Run the Application (Port 3000)
```bash
npm run dev
```
This starts `server.ts` on `http://localhost:3000`, launches the Python Flask API on `127.0.0.1:5001`, and proxies all `/api/*` traffic seamlessly.

### 4. Run Automated Tests
```bash
.venv/bin/pytest -v
```
Tests verify CSV validation & reconciliation, **AT-01** (best-selling item early sell-out censoring), **AT-02** (planned event cancellation updating forecasts & recommendations), and **AT-03** (shortage penalty sensitivity affecting preparation quantities and expected costs).
