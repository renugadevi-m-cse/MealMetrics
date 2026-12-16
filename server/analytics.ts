import type { DatabaseSync } from 'node:sqlite';

export interface SalesRow {
  id: number;
  service_date: string;
  meal_slot: string;
  item_id: string;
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
  item_name: string;
  category: string;
  selling_price: number;
  prep_cost: number;
  shelf_life_hours: number;
  max_safe_prep: number;
  allow_carryover: number;
  day_of_week: number;
  is_weekend: number;
  is_censored: boolean;
  latent_demand: number;
  unmet_demand_est: number;
}

export interface MenuItemRow {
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

export interface EventRow {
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

function erfApprox(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t);
  return sign * (1 - poly * Math.exp(-ax * ax));
}

function normPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

function normCdf(z: number): number {
  return 0.5 * (1 + erfApprox(z / Math.SQRT2));
}

function truncatedNormalUpperMean(mu: number, sigma: number, threshold: number): number {
  const s = Math.max(sigma, 2.0);
  const z = (threshold - mu) / s;
  const survival = 1 - normCdf(z);
  const invMills = survival < 1e-6 ? z + 1 / Math.max(z, 1.0) : normPdf(z) / survival;
  return Math.max(mu + s * invMills, threshold + Math.max(2.0, 0.12 * s));
}

function mean(vals: number[]): number {
  if (vals.length === 0) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function stdDev(vals: number[]): number {
  if (vals.length <= 1) return 0;
  const m = mean(vals);
  const sumSq = vals.reduce((acc, v) => acc + (v - m) ** 2, 0);
  return Math.sqrt(sumSq / (vals.length - 1));
}

function roundTo(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function getDatasetOriginSummary(db: DatabaseSync) {
  const rows = db
    .prepare('SELECT data_origin, COUNT(*) AS cnt FROM sales_records GROUP BY data_origin')
    .all() as Array<{ data_origin: string; cnt: number }>;
  let synthetic = 0;
  let uploaded = 0;
  for (const r of rows) {
    if (r.data_origin === 'synthetic') synthetic = Number(r.cnt);
    if (r.data_origin === 'uploaded') uploaded = Number(r.cnt);
  }
  return {
    synthetic_rows: synthetic,
    uploaded_rows: uploaded,
    total_rows: synthetic + uploaded,
  };
}

export function getShortagePenaltySetting(db: DatabaseSync): number {
  const row = db
    .prepare("SELECT value FROM planner_settings WHERE key = 'shortage_penalty'")
    .get() as { value: string } | undefined;
  if (row) {
    const parsed = Number(row.value);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 25.0;
}

export function defaultTargetDate(db: DatabaseSync): string {
  const row = db
    .prepare("SELECT value FROM planner_settings WHERE key = 'target_date'")
    .get() as { value: string } | undefined;
  return row?.value || '2026-12-15';
}

export function loadSalesRows(db: DatabaseSync): SalesRow[] {
  const raw = db
    .prepare(
      `
      SELECT
        s.id, s.service_date, s.meal_slot, s.item_id, s.units_prepared, s.units_sold,
        s.leftover_units, s.other_disposal_units, s.price_band, s.event_flag,
        s.day_type, s.stockout_censored, s.reconciled, s.data_origin,
        m.name AS item_name, m.category, m.selling_price, m.prep_cost,
        m.shelf_life_hours, m.max_safe_prep, m.allow_carryover
      FROM sales_records s
      JOIN menu_items m ON m.item_id = s.item_id
      ORDER BY s.service_date ASC, s.item_id ASC
      `
    )
    .all() as Array<Record<string, unknown>>;

  const rows: SalesRow[] = raw.map((r) => {
    const dateStr = String(r.service_date);
    const jsDay = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
    const dow = (jsDay + 6) % 7;
    const prepared = Number(r.units_prepared);
    const sold = Number(r.units_sold);
    const leftover = Number(r.leftover_units);
    const stockoutCensored = Number(r.stockout_censored);
    const isCensored = (leftover === 0 && prepared > 0) || stockoutCensored === 1;
    return {
      id: Number(r.id),
      service_date: dateStr,
      meal_slot: String(r.meal_slot),
      item_id: String(r.item_id),
      units_prepared: prepared,
      units_sold: sold,
      leftover_units: leftover,
      other_disposal_units: Number(r.other_disposal_units),
      price_band: String(r.price_band),
      event_flag: Number(r.event_flag),
      day_type: String(r.day_type),
      stockout_censored: stockoutCensored,
      reconciled: Number(r.reconciled),
      data_origin: String(r.data_origin),
      item_name: String(r.item_name),
      category: String(r.category),
      selling_price: Number(r.selling_price),
      prep_cost: Number(r.prep_cost),
      shelf_life_hours: Number(r.shelf_life_hours),
      max_safe_prep: Number(r.max_safe_prep),
      allow_carryover: Number(r.allow_carryover),
      day_of_week: dow,
      is_weekend: dow >= 5 ? 1 : 0,
      is_censored: isCensored,
      latent_demand: sold,
      unmet_demand_est: 0,
    };
  });

  if (rows.length === 0) return rows;

  const uncensoredByItem = new Map<string, number[]>();
  const uncensoredByGroup = new Map<string, number[]>();
  for (const r of rows) {
    if (r.is_censored) continue;
    const itemList = uncensoredByItem.get(r.item_id) ?? [];
    itemList.push(r.units_sold);
    uncensoredByItem.set(r.item_id, itemList);

    const key = `${r.item_id}__${r.day_type}`;
    const grpList = uncensoredByGroup.get(key) ?? [];
    grpList.push(r.units_sold);
    uncensoredByGroup.set(key, grpList);
  }

  for (const r of rows) {
    if (!r.is_censored) {
      r.latent_demand = r.units_sold;
      r.unmet_demand_est = 0;
      continue;
    }
    const threshold = Math.max(r.units_prepared, r.units_sold);
    const grpVals = uncensoredByGroup.get(`${r.item_id}__${r.day_type}`);
    const itemVals = uncensoredByItem.get(r.item_id);
    let muU: number;
    let sdU: number;
    if (grpVals && grpVals.length >= 3) {
      muU = mean(grpVals);
      sdU = Math.max(stdDev(grpVals), 3.0);
    } else if (itemVals && itemVals.length > 0) {
      muU = mean(itemVals);
      sdU = Math.max(itemVals.length > 1 ? stdDev(itemVals) : Math.max(4.0, 0.14 * muU), 3.0);
    } else {
      muU = threshold * 1.12;
      sdU = Math.max(5.0, threshold * 0.15);
    }

    if (r.event_flag === 1) {
      muU = Math.max(muU * 1.25, threshold);
      sdU = Math.max(sdU * 1.15, 4.0);
    }

    const est = truncatedNormalUpperMean(muU, sdU, threshold);
    r.latent_demand = roundTo(Math.max(est, r.units_sold + Math.max(3.0, 0.08 * threshold)), 2);
    r.unmet_demand_est = roundTo(Math.max(0, r.latent_demand - r.units_sold), 2);
  }

  return rows;
}

interface FeatureRow {
  row: SalesRow;
  rolling7: number;
  rolling14: number;
  lag1: number;
  lag7: number;
}

function buildFeatures(rows: SalesRow[]): FeatureRow[] {
  const sorted = [...rows].sort((a, b) =>
    `${a.item_id}_${a.service_date}_${a.meal_slot}`.localeCompare(
      `${b.item_id}_${b.service_date}_${b.meal_slot}`
    )
  );
  const byGroup = new Map<string, SalesRow[]>();
  for (const r of sorted) {
    const key = `${r.item_id}__${r.day_type}`;
    const list = byGroup.get(key) ?? [];
    list.push(r);
    byGroup.set(key, list);
  }

  const out: FeatureRow[] = [];
  for (const grp of byGroup.values()) {
    const grpMean = mean(grp.map((g) => g.latent_demand));
    for (let i = 0; i < grp.length; i++) {
      const lag1 = i >= 1 ? grp[i - 1].latent_demand : grpMean;
      const lag7 = i >= 5 ? grp[i - 5].latent_demand : grpMean;
      const start7 = Math.max(0, i - 7);
      const slice7 = grp.slice(start7, i).map((g) => g.latent_demand);
      const start14 = Math.max(0, i - 14);
      const slice14 = grp.slice(start14, i).map((g) => g.latent_demand);
      out.push({
        row: grp[i],
        lag1,
        lag7,
        rolling7: slice7.length > 0 ? mean(slice7) : grpMean,
        rolling14: slice14.length > 0 ? mean(slice14) : grpMean,
      });
    }
  }
  return out;
}

function seasonalPredict(
  trainRows: SalesRow[],
  itemId: string,
  dow: number,
  dayType: string,
  eventFlag: number
): number {
  const itemSub = trainRows.filter((r) => r.item_id === itemId);
  if (itemSub.length === 0) return 0;
  const nonEvent = itemSub.filter((r) => r.event_flag === 0);
  const baseSource = nonEvent.length > 0 ? nonEvent : itemSub;
  const baseMean = mean(baseSource.map((r) => r.latent_demand));
  const dowSub = baseSource.filter((r) => r.day_of_week === dow);
  let val: number;
  if (dowSub.length >= 2) {
    val = mean(dowSub.map((r) => r.latent_demand));
  } else {
    const dtSub = itemSub.filter((r) => r.day_type === dayType);
    val = dtSub.length > 0 ? mean(dtSub.map((r) => r.latent_demand)) : baseMean;
  }

  if (eventFlag === 1) {
    const evSub = itemSub.filter((r) => r.event_flag === 1);
    let evRatio = 1.32;
    if (evSub.length > 0 && baseMean > 0) {
      evRatio = Math.max(1.15, Math.min(mean(evSub.map((r) => r.latent_demand)) / baseMean, 1.8));
    }
    val *= evRatio;
  }
  return Math.max(0, val);
}

function ensemblePredict(
  trainFeatures: FeatureRow[],
  itemId: string,
  dow: number,
  dayType: string,
  eventFlag: number,
  rolling7: number,
  rolling14: number,
  lag1: number
): { pred: number; spread: number } {
  const trainRows = trainFeatures.map((f) => f.row);
  const seasonal = seasonalPredict(trainRows, itemId, dow, dayType, eventFlag);
  const itemGroup = trainRows.filter((r) => r.item_id === itemId && r.day_type === dayType);
  const groupMean =
    itemGroup.length > 0
      ? mean(itemGroup.map((r) => r.latent_demand))
      : seasonal || rolling7;

  const evMult = eventFlag === 1 ? Math.max(1.22, seasonal / Math.max(groupMean, 1)) : 1.0;
  const tree1 = rolling7 * evMult;
  const tree2 = (0.55 * rolling14 + 0.45 * seasonal);
  const tree3 = (0.35 * lag1 + 0.65 * groupMean) * evMult;
  const tree4 = seasonal;
  const trees = [tree1, tree2, tree3, tree4];
  return {
    pred: Math.max(0, mean(trees)),
    spread: stdDev(trees),
  };
}

function calcMaeRmse(yTrue: number[], yPred: number[]) {
  if (yTrue.length === 0) return { mae: 0, rmse: 0 };
  let sumAbs = 0;
  let sumSq = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const diff = yTrue[i] - yPred[i];
    sumAbs += Math.abs(diff);
    sumSq += diff * diff;
  }
  return {
    mae: roundTo(sumAbs / yTrue.length, 2),
    rmse: roundTo(Math.sqrt(sumSq / yTrue.length), 2),
  };
}

export function discreteDemandPmf(mu: number, sigma: number) {
  const m = Math.max(0, mu);
  const s = Math.max(1.5, sigma);
  const dMax = Math.max(10, Math.ceil(m + 4.5 * s));
  const probs = new Array<number>(dMax + 1);
  const cdf = (x: number) => 0.5 * (1 + erfApprox((x - m) / (s * Math.SQRT2)));
  probs[0] = cdf(0.5);
  let total = probs[0];
  for (let k = 1; k <= dMax; k++) {
    const p = Math.max(0, cdf(k + 0.5) - cdf(k - 0.5));
    probs[k] = p;
    total += p;
  }
  if (total <= 0) {
    probs.fill(0);
    probs[Math.min(Math.round(m), dMax)] = 1;
  } else {
    for (let k = 0; k <= dMax; k++) probs[k] /= total;
  }
  return { dMax, probs };
}

export function evaluateQuantityCost(
  prepQty: number,
  mu: number,
  sigma: number,
  sellingPrice: number,
  prepCost: number,
  shortagePenalty: number,
  allowCarryover = false
) {
  const q = Math.max(0, Math.round(prepQty));
  const { dMax, probs } = discreteDemandPmf(mu, sigma);

  let expSold = 0;
  let expLeftover = 0;
  let expUnmet = 0;
  for (let d = 0; d <= dMax; d++) {
    const p = probs[d];
    expSold += Math.min(d, q) * p;
    expLeftover += Math.max(0, q - d) * p;
    expUnmet += Math.max(0, d - q) * p;
  }

  const salvage = allowCarryover ? 0.35 * prepCost : 0;
  const overage = Math.max(0.05, prepCost - salvage);
  const underage = Math.max(0.05, Math.max(0, sellingPrice - prepCost) + shortagePenalty);
  const wasteCost = expLeftover * overage;
  const lostCost = expUnmet * underage;

  return {
    prep_qty: q,
    expected_sold: roundTo(expSold, 2),
    expected_leftover: roundTo(expLeftover, 2),
    expected_unmet: roundTo(expUnmet, 2),
    expected_waste_cost: roundTo(wasteCost, 2),
    expected_lost_sales_cost: roundTo(lostCost, 2),
    expected_total_cost: roundTo(wasteCost + lostCost, 2),
    expected_prep_spend: roundTo(q * prepCost, 2),
    expected_revenue: roundTo(expSold * sellingPrice, 2),
  };
}

export function optimizePrepQuantity(
  mu: number,
  sigma: number,
  sellingPrice: number,
  prepCost: number,
  shortagePenalty: number,
  maxSafePrep: number,
  allowCarryover = false
) {
  const { dMax, probs } = discreteDemandPmf(mu, sigma);
  const salvage = allowCarryover ? 0.35 * prepCost : 0;
  const overage = Math.max(0.05, prepCost - salvage);
  const underage = Math.max(0.05, Math.max(0, sellingPrice - prepCost) + shortagePenalty);
  const criticalFractile = underage / (underage + overage);

  let cum = 0;
  let unconstrained = dMax;
  for (let d = 0; d <= dMax; d++) {
    cum += probs[d];
    if (cum >= criticalFractile) {
      unconstrained = d;
      break;
    }
  }
  return {
    recommended_qty: Math.min(unconstrained, maxSafePrep),
    unconstrained_qty: unconstrained,
    critical_fractile: roundTo(criticalFractile, 4),
    food_safety_capped: unconstrained > maxSafePrep,
  };
}

export function forecastForDate(
  db: DatabaseSync,
  targetDate: string,
  mealSlotFilter = 'All'
) {
  const rows = loadSalesRows(db);
  const menuRows = db
    .prepare('SELECT * FROM menu_items WHERE active = 1 ORDER BY item_id ASC')
    .all() as unknown as MenuItemRow[];

  if (rows.length === 0 || menuRows.length === 0) {
    return {
      target_date: targetDate,
      ready: false,
      metrics: [],
      item_metrics: [],
      active_events: [] as EventRow[],
      forecasts: [] as Array<Record<string, unknown>>,
    };
  }

  const features = buildFeatures(rows);
  const uniqueDates = Array.from(new Set(rows.map((r) => r.service_date))).sort();
  const splitIdx =
    uniqueDates.length < 6
      ? Math.max(1, Math.floor(uniqueDates.length * 0.8))
      : Math.max(4, Math.floor(uniqueDates.length * 0.8));
  const cutoffDate = uniqueDates[Math.min(splitIdx, uniqueDates.length - 1)];

  const trainFeatures = features.filter((f) => f.row.service_date < cutoffDate);
  const testFeatures = features.filter((f) => f.row.service_date >= cutoffDate);
  const effTrain = trainFeatures.length > 0 ? trainFeatures : features;
  const effTest = testFeatures.length > 0 ? testFeatures : features;
  const effTrainRows = effTrain.map((f) => f.row);

  const yTrue: number[] = [];
  const rollingPreds: number[] = [];
  const seasonalPreds: number[] = [];
  const rfPreds: number[] = [];

  const itemEvalMap = new Map<string, { y: number[]; rf: number[]; rol: number[]; sea: number[] }>();

  for (const tf of effTest) {
    const r = tf.row;
    const rol = tf.rolling7;
    const sea = seasonalPredict(effTrainRows, r.item_id, r.day_of_week, r.day_type, r.event_flag);
    const rf = ensemblePredict(
      effTrain,
      r.item_id,
      r.day_of_week,
      r.day_type,
      r.event_flag,
      tf.rolling7,
      tf.rolling14,
      tf.lag1
    ).pred;

    yTrue.push(r.latent_demand);
    rollingPreds.push(rol);
    seasonalPreds.push(sea);
    rfPreds.push(rf);

    const bucket = itemEvalMap.get(r.item_id) ?? { y: [], rf: [], rol: [], sea: [] };
    bucket.y.push(r.latent_demand);
    bucket.rf.push(rf);
    bucket.rol.push(rol);
    bucket.sea.push(sea);
    itemEvalMap.set(r.item_id, bucket);
  }

  const mRol = calcMaeRmse(yTrue, rollingPreds);
  const mSea = calcMaeRmse(yTrue, seasonalPreds);
  const mRf = calcMaeRmse(yTrue, rfPreds);

  const metrics = [
    { model: 'Rolling Average (7-Day)', key: 'rolling_avg', mae: mRol.mae, rmse: mRol.rmse, test_samples: yTrue.length },
    { model: 'Seasonal Baseline (DoW + Event)', key: 'seasonal_baseline', mae: mSea.mae, rmse: mSea.rmse, test_samples: yTrue.length },
    { model: 'Random Forest Regression', key: 'random_forest', mae: mRf.mae, rmse: mRf.rmse, test_samples: yTrue.length },
  ];

  const itemRmseMap = new Map<string, number>();
  const itemMetrics: Array<Record<string, unknown>> = [];
  for (const [itemId, b] of itemEvalMap.entries()) {
    const rfStats = calcMaeRmse(b.y, b.rf);
    const rolStats = calcMaeRmse(b.y, b.rol);
    const seaStats = calcMaeRmse(b.y, b.sea);
    itemRmseMap.set(itemId, rfStats.rmse);
    itemMetrics.push({
      item_id: itemId,
      rf_mae: rfStats.mae,
      rf_rmse: rfStats.rmse,
      rolling_mae: rolStats.mae,
      seasonal_mae: seaStats.mae,
    });
  }

  const targetJsDay = new Date(`${targetDate}T00:00:00Z`).getUTCDay();
  const dow = (targetJsDay + 6) % 7;
  const dayType = dow >= 5 ? 'Weekend' : 'Weekday';

  const eventsRows = db
    .prepare("SELECT * FROM events WHERE event_date = ? AND status = 'planned' ORDER BY id ASC")
    .all(targetDate) as unknown as EventRow[];

  const bySlot = new Map<string, EventRow[]>();
  for (const ev of eventsRows) {
    const list = bySlot.get(ev.meal_slot) ?? [];
    list.push(ev);
    bySlot.set(ev.meal_slot, list);
  }

  const forecasts: Array<Record<string, unknown>> = [];

  for (const item of menuRows) {
    const itemSlot = item.meal_slot === 'All' ? 'Lunch' : item.meal_slot;
    if (mealSlotFilter && mealSlotFilter !== 'All' && itemSlot !== mealSlotFilter) continue;

    const matchingEvents = [
      ...(bySlot.get(itemSlot) ?? []),
      ...(bySlot.get('All') ?? []),
    ];
    const eventFlag = matchingEvents.length > 0 ? 1 : 0;
    const eventMult =
      matchingEvents.length > 0
        ? Math.max(...matchingEvents.map((e) => Number(e.demand_multiplier)))
        : 1.0;

    const itemHist = rows.filter((r) => r.item_id === item.item_id);
    if (itemHist.length === 0) {
      const basePred = Math.min(item.max_safe_prep * 0.4, 45.0);
      const predRf = roundTo(basePred * eventMult, 1);
      const sigma = roundTo(Math.max(4.0, predRf * 0.22), 2);
      forecasts.push({
        item_id: item.item_id,
        item_name: item.name,
        category: item.category,
        meal_slot: itemSlot,
        target_date: targetDate,
        day_type: dayType,
        event_flag: eventFlag,
        event_titles: matchingEvents.map((e) => e.title),
        event_multiplier: roundTo(eventMult, 2),
        historical_avg_sold: 0,
        historical_avg_latent: 0,
        censored_days: 0,
        total_days: 0,
        rolling_avg_pred: predRf,
        seasonal_pred: predRf,
        rf_pred: predRf,
        predicted_demand: predRf,
        uncertainty_std: sigma,
        ci_lower: roundTo(Math.max(0, predRf - 1.645 * sigma), 1),
        ci_upper: roundTo(predRf + 1.645 * sigma, 1),
        cold_start: true,
      });
      continue;
    }

    const sameType = itemHist.filter((r) => r.day_type === dayType);
    const refHist = sameType.length > 0 ? sameType : itemHist;
    const rolling7 = mean(refHist.slice(-7).map((r) => r.latent_demand));
    const rolling14 = mean(refHist.slice(-14).map((r) => r.latent_demand));
    const lag1 = refHist[refHist.length - 1].latent_demand;

    const noEv = ensemblePredict(features, item.item_id, dow, dayType, 0, rolling7, rolling14, lag1);
    let rfPred = noEv.pred;
    let treeSpread = noEv.spread;
    if (eventFlag === 1) {
      const withEv = ensemblePredict(features, item.item_id, dow, dayType, 1, rolling7, rolling14, lag1);
      const learnedRatio = withEv.pred / Math.max(noEv.pred, 1);
      const effMult = Math.max(learnedRatio, eventMult);
      rfPred = noEv.pred * effMult;
      treeSpread = withEv.spread * Math.max(1, effMult / Math.max(learnedRatio, 1));
    }

    const seaBase = seasonalPredict(rows, item.item_id, dow, dayType, 0);
    const seasonalPred =
      eventFlag === 1
        ? Math.max(seasonalPredict(rows, item.item_id, dow, dayType, 1), seaBase * eventMult)
        : seaBase;
    const rollingPred = rolling7 * (eventFlag === 1 ? eventMult : 1);

    const residRmse = itemRmseMap.get(item.item_id) ?? Math.max(4.0, 0.12 * rfPred);
    const histStd = refHist.length > 1 ? stdDev(refHist.map((r) => r.latent_demand)) : residRmse;
    const sigma = Math.max(
      2.5,
      Math.sqrt(treeSpread ** 2 + (0.75 * residRmse) ** 2 + (0.35 * histStd) ** 2)
    );

    forecasts.push({
      item_id: item.item_id,
      item_name: item.name,
      category: item.category,
      meal_slot: itemSlot,
      target_date: targetDate,
      day_type: dayType,
      event_flag: eventFlag,
      event_titles: matchingEvents.map((e) => e.title),
      event_multiplier: roundTo(eventMult, 2),
      historical_avg_sold: roundTo(mean(refHist.map((r) => r.units_sold)), 1),
      historical_avg_latent: roundTo(mean(refHist.map((r) => r.latent_demand)), 1),
      censored_days: itemHist.filter((r) => r.is_censored).length,
      total_days: itemHist.length,
      rolling_avg_pred: roundTo(rollingPred, 1),
      seasonal_pred: roundTo(seasonalPred, 1),
      rf_pred: roundTo(rfPred, 1),
      predicted_demand: roundTo(rfPred, 1),
      uncertainty_std: roundTo(sigma, 2),
      ci_lower: roundTo(Math.max(0, rfPred - 1.645 * sigma), 1),
      ci_upper: roundTo(rfPred + 1.645 * sigma, 1),
      cold_start: false,
    });
  }

  return {
    target_date: targetDate,
    ready: true,
    train_rows: effTrain.length,
    test_rows: effTest.length,
    split_date: cutoffDate,
    metrics,
    item_metrics: itemMetrics,
    active_events: eventsRows,
    forecasts,
  };
}

export function buildPreparationPlan(
  db: DatabaseSync,
  targetDate: string,
  mealSlot = 'All',
  shortagePenaltyOverride: number | null = null
) {
  const penalty =
    shortagePenaltyOverride !== null
      ? Math.max(0, shortagePenaltyOverride)
      : getShortagePenaltySetting(db);

  const fcBundle = forecastForDate(db, targetDate, mealSlot);
  if (!fcBundle.ready) {
    return {
      ready: false,
      target_date: targetDate,
      meal_slot: mealSlot,
      shortage_penalty: roundTo(penalty, 2),
      items: [],
      policies: [],
      active_events: [],
      metrics: [],
    };
  }

  const menuRows = db
    .prepare('SELECT * FROM menu_items WHERE active = 1')
    .all() as unknown as MenuItemRow[];
  const menuMap = new Map(menuRows.map((m) => [m.item_id, m]));

  const overrideRows = db
    .prepare('SELECT * FROM manager_overrides WHERE target_date = ?')
    .all(targetDate) as Array<{
    item_id: string;
    meal_slot: string;
    override_qty: number;
    reason: string;
  }>;
  const overrideMap = new Map(overrideRows.map((o) => [`${o.item_id}__${o.meal_slot}`, o]));

  const policyTotals = {
    historical_baseline: {
      policy: 'Historical Average Baseline',
      key: 'historical_baseline',
      description: 'Static baseline using historical observed average sales without censoring or uncertainty uplift.',
      total_prep_qty: 0,
      expected_sold: 0,
      expected_leftover: 0,
      expected_unmet: 0,
      expected_waste_cost: 0,
      expected_lost_sales_cost: 0,
      expected_total_cost: 0,
      expected_prep_spend: 0,
      expected_revenue: 0,
    },
    ml_forecast: {
      policy: 'ML Forecast Policy',
      key: 'ml_forecast',
      description: 'Prepares exact Random Forest point forecast (censoring-adjusted) capped by food safety limits.',
      total_prep_qty: 0,
      expected_sold: 0,
      expected_leftover: 0,
      expected_unmet: 0,
      expected_waste_cost: 0,
      expected_lost_sales_cost: 0,
      expected_total_cost: 0,
      expected_prep_spend: 0,
      expected_revenue: 0,
    },
    safety_adjusted: {
      policy: 'Safety-Adjusted Forecast Policy',
      key: 'safety_adjusted',
      description: 'Newsvendor optimal prep incorporating demand uncertainty, unit margins, shortage penalty, and shelf-life limits.',
      total_prep_qty: 0,
      expected_sold: 0,
      expected_leftover: 0,
      expected_unmet: 0,
      expected_waste_cost: 0,
      expected_lost_sales_cost: 0,
      expected_total_cost: 0,
      expected_prep_spend: 0,
      expected_revenue: 0,
    },
  };

  const items: Array<Record<string, unknown>> = [];

  for (const fc of fcBundle.forecasts) {
    const itemId = String(fc.item_id);
    const m = menuMap.get(itemId);
    if (!m) continue;

    const allowCarryover = Boolean(m.allow_carryover) && m.shelf_life_hours > 4.0;
    const mu = Number(fc.predicted_demand);
    const sigma = Number(fc.uncertainty_std);

    const opt = optimizePrepQuantity(
      mu,
      sigma,
      m.selling_price,
      m.prep_cost,
      penalty,
      m.max_safe_prep,
      allowCarryover
    );

    const histBaseQty = Math.min(
      Math.round(Number(fc.historical_avg_sold) > 0 ? Number(fc.historical_avg_sold) : mu * 0.9),
      m.max_safe_prep
    );
    const mlQty = Math.min(Math.round(mu), m.max_safe_prep);
    const safetyQty = opt.recommended_qty;

    const evHist = evaluateQuantityCost(histBaseQty, mu, sigma, m.selling_price, m.prep_cost, penalty, allowCarryover);
    const evMl = evaluateQuantityCost(mlQty, mu, sigma, m.selling_price, m.prep_cost, penalty, allowCarryover);
    const evSafe = evaluateQuantityCost(safetyQty, mu, sigma, m.selling_price, m.prep_cost, penalty, allowCarryover);

    for (const [k, ev] of [
      ['historical_baseline', evHist],
      ['ml_forecast', evMl],
      ['safety_adjusted', evSafe],
    ] as const) {
      const p = policyTotals[k];
      p.total_prep_qty += ev.prep_qty;
      p.expected_sold += ev.expected_sold;
      p.expected_leftover += ev.expected_leftover;
      p.expected_unmet += ev.expected_unmet;
      p.expected_waste_cost += ev.expected_waste_cost;
      p.expected_lost_sales_cost += ev.expected_lost_sales_cost;
      p.expected_total_cost += ev.expected_total_cost;
      p.expected_prep_spend += ev.expected_prep_spend;
      p.expected_revenue += ev.expected_revenue;
    }

    const ovr = overrideMap.get(`${itemId}__${String(fc.meal_slot)}`);
    let finalQty = safetyQty;
    let ovrDiff = 0;
    let ovrWasteDiff = 0;
    let ovrLostDiff = 0;
    let ovrReason = '';
    let hasOvr = false;
    let evOvr = evSafe;

    if (ovr) {
      hasOvr = true;
      finalQty = Number(ovr.override_qty);
      ovrReason = String(ovr.reason);
      evOvr = evaluateQuantityCost(finalQty, mu, sigma, m.selling_price, m.prep_cost, penalty, allowCarryover);
      ovrDiff = roundTo(evOvr.expected_total_cost - evSafe.expected_total_cost, 2);
      ovrWasteDiff = roundTo(evOvr.expected_waste_cost - evSafe.expected_waste_cost, 2);
      ovrLostDiff = roundTo(evOvr.expected_lost_sales_cost - evSafe.expected_lost_sales_cost, 2);
    }

    items.push({
      item_id: itemId,
      item_name: fc.item_name,
      category: fc.category,
      meal_slot: fc.meal_slot,
      selling_price: m.selling_price,
      prep_cost: m.prep_cost,
      shortage_penalty: penalty,
      shelf_life_hours: m.shelf_life_hours,
      storage_type: m.storage_type,
      allow_carryover: allowCarryover,
      max_safe_prep: m.max_safe_prep,
      shelf_life_rule: allowCarryover
        ? `Chilled carryover permitted up to ${m.shelf_life_hours}h`
        : `Discard after ${m.shelf_life_hours}h service (no carryover)`,
      predicted_demand: fc.predicted_demand,
      uncertainty_std: fc.uncertainty_std,
      ci_lower: fc.ci_lower,
      ci_upper: fc.ci_upper,
      historical_avg_sold: fc.historical_avg_sold,
      historical_avg_latent: fc.historical_avg_latent,
      censored_days: fc.censored_days,
      event_flag: fc.event_flag,
      event_titles: fc.event_titles,
      critical_fractile: opt.critical_fractile,
      recommended_qty: safetyQty,
      unconstrained_qty: opt.unconstrained_qty,
      food_safety_capped: opt.food_safety_capped,
      historical_baseline_qty: histBaseQty,
      ml_forecast_qty: mlQty,
      final_qty: finalQty,
      has_override: hasOvr,
      override_reason: ovrReason,
      override_cost_diff: ovrDiff,
      override_waste_diff: ovrWasteDiff,
      override_lost_sales_diff: ovrLostDiff,
      expected_waste_cost: evOvr.expected_waste_cost,
      expected_lost_sales_cost: evOvr.expected_lost_sales_cost,
      expected_total_cost: evOvr.expected_total_cost,
      recommended_expected_waste_cost: evSafe.expected_waste_cost,
      recommended_expected_lost_sales_cost: evSafe.expected_lost_sales_cost,
      recommended_expected_total_cost: evSafe.expected_total_cost,
    });
  }

  const policies = (['historical_baseline', 'ml_forecast', 'safety_adjusted'] as const).map((k) => {
    const p = policyTotals[k];
    return {
      ...p,
      expected_sold: roundTo(p.expected_sold, 2),
      expected_leftover: roundTo(p.expected_leftover, 2),
      expected_unmet: roundTo(p.expected_unmet, 2),
      expected_waste_cost: roundTo(p.expected_waste_cost, 2),
      expected_lost_sales_cost: roundTo(p.expected_lost_sales_cost, 2),
      expected_total_cost: roundTo(p.expected_total_cost, 2),
      expected_prep_spend: roundTo(p.expected_prep_spend, 2),
      expected_revenue: roundTo(p.expected_revenue, 2),
    };
  });

  return {
    ready: true,
    target_date: targetDate,
    meal_slot: mealSlot,
    shortage_penalty: roundTo(penalty, 2),
    active_events: fcBundle.active_events,
    metrics: fcBundle.metrics,
    items,
    policies,
  };
}
