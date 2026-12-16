export type NavTab =
  | 'dashboard'
  | 'menu'
  | 'datasets'
  | 'analytics'
  | 'forecasting'
  | 'planner'
  | 'simulation'
  | 'events'
  | 'reports';

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  role: 'manager' | 'viewer' | 'admin';
  created_at: string;
}

export interface DatasetOrigin {
  synthetic_rows: number;
  uploaded_rows: number;
  total_rows: number;
}

export interface MenuItem {
  item_id: string;
  name: string;
  category: string;
  meal_slot: string;
  selling_price: number;
  prep_cost: number;
  default_shortage_penalty: number;
  shelf_life_hours: number;
  storage_type: string;
  allow_carryover: number;
  max_safe_prep: number;
  active: number;
  created_at: string;
}

export interface StockoutAlert {
  item_id: string;
  item_name: string;
  meal_slot: string;
  last_stockout_date: string;
  stockout_days_7d: number;
  observed_sold: number;
  estimated_latent_demand: number;
  unmet_demand_est: number;
  est_lost_sales_cost: number;
}

export interface CanteenEvent {
  id: number;
  title: string;
  event_date: string;
  meal_slot: string;
  event_type: string;
  expected_attendance: number;
  demand_multiplier: number;
  status: 'planned' | 'cancelled' | 'completed';
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface PolicySimulation {
  policy: string;
  key: 'historical_baseline' | 'ml_forecast' | 'safety_adjusted';
  description: string;
  total_prep_qty: number;
  expected_sold: number;
  expected_leftover: number;
  expected_unmet: number;
  expected_waste_cost: number;
  expected_lost_sales_cost: number;
  expected_total_cost: number;
  expected_prep_spend: number;
  expected_revenue: number;
}

export interface DashboardData {
  total_menu_items: number;
  target_date: string;
  latest_service_date: string | null;
  shortage_penalty: number;
  dataset_origin: DatasetOrigin;
  summary: {
    predicted_demand: number;
    recommended_prep: number;
    prepared_qty: number;
    sold_qty: number;
    leftover_qty: number;
    waste_cost: number;
    lost_sales_cost: number;
    window_7d_prepared?: number;
    window_7d_sold?: number;
    window_7d_leftover?: number;
    window_7d_waste_cost?: number;
    window_7d_lost_sales_cost?: number;
    censored_stockout_events: number;
  };
  stockout_alerts: StockoutAlert[];
  recent_daily_trend: Array<{
    date: string;
    prepared: number;
    sold: number;
    leftover: number;
    latent_demand: number;
  }>;
  active_events: CanteenEvent[];
  policies?: PolicySimulation[];
}

export interface ModelMetric {
  model: string;
  key: string;
  mae: number;
  rmse: number;
  test_samples: number;
}

export interface ItemForecast {
  item_id: string;
  item_name: string;
  category: string;
  meal_slot: string;
  target_date: string;
  day_type: string;
  event_flag: number;
  event_titles: string[];
  event_multiplier: number;
  historical_avg_sold: number;
  historical_avg_latent: number;
  censored_days: number;
  total_days: number;
  rolling_avg_pred: number;
  seasonal_pred: number;
  rf_pred: number;
  predicted_demand: number;
  uncertainty_std: number;
  ci_lower: number;
  ci_upper: number;
  cold_start: boolean;
}

export interface ForecastingResponse {
  target_date: string;
  ready: boolean;
  train_rows?: number;
  test_rows?: number;
  split_date?: string;
  metrics: ModelMetric[];
  item_metrics?: Array<{
    item_id: string;
    rf_mae: number;
    rf_rmse: number;
    rolling_mae: number;
    seasonal_mae: number;
  }>;
  active_events: CanteenEvent[];
  forecasts: ItemForecast[];
  origin: DatasetOrigin;
}

export interface PlannerItem {
  item_id: string;
  item_name: string;
  category: string;
  meal_slot: string;
  selling_price: number;
  prep_cost: number;
  shortage_penalty: number;
  shelf_life_hours: number;
  storage_type: string;
  allow_carryover: boolean;
  max_safe_prep: number;
  shelf_life_rule: string;
  predicted_demand: number;
  uncertainty_std: number;
  ci_lower: number;
  ci_upper: number;
  historical_avg_sold: number;
  historical_avg_latent: number;
  censored_days: number;
  event_flag: number;
  event_titles: string[];
  critical_fractile: number;
  recommended_qty: number;
  unconstrained_qty: number;
  food_safety_capped: boolean;
  historical_baseline_qty: number;
  ml_forecast_qty: number;
  final_qty: number;
  has_override: boolean;
  override_reason: string;
  override_cost_diff: number;
  override_waste_diff: number;
  override_lost_sales_diff: number;
  expected_waste_cost: number;
  expected_lost_sales_cost: number;
  expected_total_cost: number;
  recommended_expected_waste_cost: number;
  recommended_expected_lost_sales_cost: number;
  recommended_expected_total_cost: number;
}

export interface PlannerResponse {
  ready: boolean;
  target_date: string;
  meal_slot: string;
  shortage_penalty: number;
  active_events: CanteenEvent[];
  metrics: ModelMetric[];
  items: PlannerItem[];
  policies: PolicySimulation[];
  origin: DatasetOrigin;
}

export interface DatasetSummaryResponse {
  origin: DatasetOrigin;
  total_menu_items: number;
  last_updated_at: string | null;
  data_status: string;
  historical_demand: {
    active_days: number;
    total_prepared: number;
    total_sold: number;
    total_leftover: number;
    avg_daily_sold: number;
    avg_daily_latent: number;
  };
  stats: {
    total_rows: number;
    censored_rows: number;
    reconciled_rows: number;
    min_date: string | null;
    max_date: string | null;
  };
  upload_logs: Array<{
    batch_id: string;
    filename: string;
    uploaded_at: string;
    total_rows: number;
    accepted_rows: number;
    rejected_rows: number;
    censored_rows: number;
    reconciled_rows: number;
    summary: {
      errors: Array<{
        row: number;
        item_id: string;
        service_date: string;
        messages: string[];
      }>;
    };
  }>;
  recent_records: Array<{
    id: number;
    service_date: string;
    meal_slot: string;
    item_id: string;
    item_name: string;
    units_prepared: number;
    units_sold: number;
    leftover_units: number;
    other_disposal_units: number;
    price_band: string;
    event_flag: number;
    day_type: string;
    stockout_censored: number;
    reconciled: number;
    data_origin: string;
  }>;
}

export interface AnalyticsPeriodPoint {
  period: string;
  prepared: number;
  sold: number;
  leftover: number;
  latent_demand: number;
  waste_cost: number;
}

export interface AnalyticsResponse {
  daily: AnalyticsPeriodPoint[];
  weekly: AnalyticsPeriodPoint[];
  monthly: AnalyticsPeriodPoint[];
  item_wise: Array<{
    item_id: string;
    item_name: string;
    meal_slot: string;
    prepared: number;
    sold: number;
    leftover: number;
    latent_demand: number;
    censored_days: number;
    waste_cost: number;
  }>;
  origin: DatasetOrigin;
}
