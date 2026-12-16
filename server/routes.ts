import express, { type Router } from 'express';
import {
  buildPreparationPlan,
  defaultTargetDate,
  evaluateQuantityCost,
  forecastForDate,
  getDatasetOriginSummary,
  getShortagePenaltySetting,
  loadSalesRows,
  type SalesRow,
} from './analytics.ts';
import { createAuthGuards, mountAuthRoutes, type AuthedRequest } from './auth.ts';
import { ensureDbInitialized, formatInrServer } from './db.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(rows: Array<Array<unknown>>): string {
  return `\ufeff${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function buildSimplePdf(lines: string[]): Buffer {
  const sanitize = (s: string) =>
    s
      .replace(/₹/g, 'INR ')
      .replace(/[^\x20-\x7e]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const pageLines = lines.slice(0, 44);
  const ops: string[] = ['BT', '/F1 11 Tf', '40 755 Td'];
  pageLines.forEach((line, idx) => {
    if (idx > 0) ops.push('0 -15 Td');
    ops.push(`(${sanitize(line)}) Tj`);
  });
  ops.push('ET');
  const stream = ops.join('\n');

  const objs: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefOffset = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objs.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i <= objs.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

export function createNodeApiRouter(): Router {
  const db = ensureDbInitialized();
  const router = express.Router();
  router.use(express.json({ limit: '2mb' }));

  router.use((_req, res, next) => {
    res.setHeader('Vary', 'Cookie, Authorization');
    next();
  });

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'mealmetrics',
      project: 'Smart Canteen Food Waste Planner',
      runtime: 'node-sqlite',
    });
  });

  mountAuthRoutes(router, db);
  const { requireAuth, requireManager } = createAuthGuards(db);

  router.get('/dashboard', requireAuth, (req, res) => {
    const targetDate = String(req.query.target_date || '') || defaultTargetDate(db);
    const mealSlot = String(req.query.meal_slot || 'All');
    const shortagePenalty = getShortagePenaltySetting(db);
    const totalMenuItems = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM menu_items WHERE active = 1').get() as { cnt: number }).cnt
    );
    const origin = getDatasetOriginSummary(db);
    const rows = loadSalesRows(db);
    const plan = buildPreparationPlan(db, targetDate, mealSlot);
    const predictedDemandTotal = round1(
      plan.items.reduce((acc, i) => acc + Number(i.predicted_demand), 0)
    );
    const recommendedPrepTotal = plan.items.reduce((acc, i) => acc + Number(i.final_qty), 0);

    if (rows.length === 0) {
      res.json({
        total_menu_items: totalMenuItems,
        target_date: targetDate,
        latest_service_date: null,
        shortage_penalty: shortagePenalty,
        dataset_origin: origin,
        summary: {
          predicted_demand: predictedDemandTotal,
          recommended_prep: recommendedPrepTotal,
          prepared_qty: 0,
          sold_qty: 0,
          leftover_qty: 0,
          waste_cost: 0,
          lost_sales_cost: 0,
          censored_stockout_events: 0,
        },
        stockout_alerts: [],
        recent_daily_trend: [],
        active_events: plan.active_events,
      });
      return;
    }

    const filtered = mealSlot !== 'All' ? rows.filter((r) => r.meal_slot === mealSlot) : rows;
    const slotRows = filtered.length > 0 ? filtered : rows;
    const uniqueDates = Array.from(new Set(slotRows.map((r) => r.service_date))).sort();
    const latestDate = uniqueDates[uniqueDates.length - 1];
    const recent7Set = new Set(uniqueDates.slice(-7));
    const recent14Set = new Set(uniqueDates.slice(-14));

    const recentRows = slotRows.filter((r) => recent7Set.has(r.service_date));
    const latestRows = slotRows.filter((r) => r.service_date === latestDate);

    const rowWaste = (r: SalesRow) => r.leftover_units * r.prep_cost;
    const rowLost = (r: SalesRow) =>
      r.unmet_demand_est * (Math.max(0, r.selling_price - r.prep_cost) + shortagePenalty);

    const censoredRecent = recentRows.filter((r) => r.is_censored);
    const alertsByItem = new Map<string, SalesRow[]>();
    for (const r of censoredRecent) {
      const list = alertsByItem.get(r.item_id) ?? [];
      list.push(r);
      alertsByItem.set(r.item_id, list);
    }

    const stockoutAlerts = Array.from(alertsByItem.entries())
      .map(([itemId, grp]) => {
        const sorted = [...grp].sort((a, b) => a.service_date.localeCompare(b.service_date));
        const latest = sorted[sorted.length - 1];
        return {
          item_id: itemId,
          item_name: latest.item_name,
          meal_slot: latest.meal_slot,
          last_stockout_date: latest.service_date,
          stockout_days_7d: grp.length,
          observed_sold: latest.units_sold,
          estimated_latent_demand: round1(latest.latent_demand),
          unmet_demand_est: round1(latest.unmet_demand_est),
          est_lost_sales_cost: round2(rowLost(latest)),
        };
      })
      .sort((a, b) => b.stockout_days_7d - a.stockout_days_7d || b.est_lost_sales_cost - a.est_lost_sales_cost);

    const trendMap = new Map<
      string,
      { date: string; prepared: number; sold: number; leftover: number; latent_demand: number }
    >();
    for (const r of slotRows) {
      if (!recent14Set.has(r.service_date)) continue;
      const cur = trendMap.get(r.service_date) ?? {
        date: r.service_date,
        prepared: 0,
        sold: 0,
        leftover: 0,
        latent_demand: 0,
      };
      cur.prepared += r.units_prepared;
      cur.sold += r.units_sold;
      cur.leftover += r.leftover_units;
      cur.latent_demand += r.latent_demand;
      trendMap.set(r.service_date, cur);
    }
    const recentDailyTrend = Array.from(trendMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ ...d, latent_demand: round1(d.latent_demand) }));

    res.json({
      total_menu_items: totalMenuItems,
      target_date: targetDate,
      latest_service_date: latestDate,
      shortage_penalty: shortagePenalty,
      dataset_origin: origin,
      summary: {
        predicted_demand: predictedDemandTotal,
        recommended_prep: recommendedPrepTotal,
        prepared_qty: latestRows.reduce((s, r) => s + r.units_prepared, 0),
        sold_qty: latestRows.reduce((s, r) => s + r.units_sold, 0),
        leftover_qty: latestRows.reduce((s, r) => s + r.leftover_units, 0),
        waste_cost: round2(latestRows.reduce((s, r) => s + rowWaste(r), 0)),
        lost_sales_cost: round2(latestRows.reduce((s, r) => s + rowLost(r), 0)),
        window_7d_prepared: recentRows.reduce((s, r) => s + r.units_prepared, 0),
        window_7d_sold: recentRows.reduce((s, r) => s + r.units_sold, 0),
        window_7d_leftover: recentRows.reduce((s, r) => s + r.leftover_units, 0),
        window_7d_waste_cost: round2(recentRows.reduce((s, r) => s + rowWaste(r), 0)),
        window_7d_lost_sales_cost: round2(recentRows.reduce((s, r) => s + rowLost(r), 0)),
        censored_stockout_events: censoredRecent.length,
      },
      stockout_alerts: stockoutAlerts,
      recent_daily_trend: recentDailyTrend,
      active_events: plan.active_events,
      policies: plan.policies,
    });
  });

  router.get('/menu', requireAuth, (_req, res) => {
    const items = db.prepare('SELECT * FROM menu_items WHERE active = 1 ORDER BY item_id ASC').all();
    res.json({ items });
  });

  router.post('/menu', requireManager, (req, res) => {
    const p = req.body ?? {};
    const required = ['item_id', 'name', 'category', 'meal_slot', 'selling_price', 'prep_cost', 'shelf_life_hours'];
    const missing = required.filter((f) => p[f] === undefined || p[f] === null || p[f] === '');
    if (missing.length > 0) {
      res.status(400).json({ error: `Missing required fields: ${missing.join(', ')}` });
      return;
    }

    const sellingPrice = Number(p.selling_price);
    const prepCost = Number(p.prep_cost);
    const shelfLife = Number(p.shelf_life_hours);
    const shortagePenalty = Number(p.default_shortage_penalty ?? 20);
    const maxSafePrep = Math.round(Number(p.max_safe_prep ?? 200));

    if (
      !Number.isFinite(sellingPrice) ||
      !Number.isFinite(prepCost) ||
      !Number.isFinite(shelfLife) ||
      !Number.isFinite(maxSafePrep) ||
      sellingPrice <= 0 ||
      prepCost < 0 ||
      shelfLife <= 0 ||
      maxSafePrep <= 0
    ) {
      res.status(400).json({ error: 'Prices, shelf life, and max safe prep must be positive.' });
      return;
    }

    const itemId = String(p.item_id).trim().toUpperCase();
    if (db.prepare('SELECT item_id FROM menu_items WHERE item_id = ?').get(itemId)) {
      res.status(409).json({ error: `Menu item '${itemId}' already exists.` });
      return;
    }

    const allowCarryover = shelfLife > 4.0 && Boolean(p.allow_carryover) ? 1 : 0;
    const storageType = String(p.storage_type || (shelfLife > 6 ? 'Chilled' : 'Hot Hold'));
    const nowIso = new Date().toISOString().slice(0, 19);

    db.prepare(
      `
      INSERT INTO menu_items (
        item_id, name, category, meal_slot, selling_price, prep_cost,
        default_shortage_penalty, shelf_life_hours, storage_type,
        allow_carryover, max_safe_prep, active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `
    ).run(
      itemId,
      String(p.name).trim(),
      String(p.category).trim(),
      String(p.meal_slot).trim(),
      sellingPrice,
      prepCost,
      shortagePenalty,
      shelfLife,
      storageType,
      allowCarryover,
      maxSafePrep,
      nowIso
    );

    const item = db.prepare('SELECT * FROM menu_items WHERE item_id = ?').get(itemId);
    res.status(201).json({ item });
  });

  router.put('/menu/:itemId', requireManager, (req, res) => {
    const itemId = req.params.itemId;
    const existing = db.prepare('SELECT * FROM menu_items WHERE item_id = ?').get(itemId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: `Menu item '${itemId}' not found.` });
      return;
    }

    const p = req.body ?? {};
    const sellingPrice = Number(p.selling_price ?? existing.selling_price);
    const prepCost = Number(p.prep_cost ?? existing.prep_cost);
    const shelfLife = Number(p.shelf_life_hours ?? existing.shelf_life_hours);
    const shortagePenalty = Number(p.default_shortage_penalty ?? existing.default_shortage_penalty);
    const maxSafePrep = Math.round(Number(p.max_safe_prep ?? existing.max_safe_prep));

    if (sellingPrice <= 0 || prepCost < 0 || shelfLife <= 0 || maxSafePrep <= 0) {
      res.status(400).json({ error: 'Invalid numeric values for menu item.' });
      return;
    }

    const reqCarry = p.allow_carryover !== undefined ? Boolean(p.allow_carryover) : Boolean(existing.allow_carryover);
    const allowCarryover = shelfLife > 4.0 && reqCarry ? 1 : 0;

    db.prepare(
      `
      UPDATE menu_items SET
        name = ?, category = ?, meal_slot = ?, selling_price = ?,
        prep_cost = ?, default_shortage_penalty = ?, shelf_life_hours = ?,
        storage_type = ?, allow_carryover = ?, max_safe_prep = ?
      WHERE item_id = ?
      `
    ).run(
      String(p.name ?? existing.name).trim(),
      String(p.category ?? existing.category).trim(),
      String(p.meal_slot ?? existing.meal_slot).trim(),
      sellingPrice,
      prepCost,
      shortagePenalty,
      shelfLife,
      String(p.storage_type ?? existing.storage_type).trim(),
      allowCarryover,
      maxSafePrep,
      itemId
    );

    const item = db.prepare('SELECT * FROM menu_items WHERE item_id = ?').get(itemId);
    res.json({ item });
  });

  router.delete('/menu/:itemId', requireManager, (req, res) => {
    const itemId = req.params.itemId;
    if (!db.prepare('SELECT item_id FROM menu_items WHERE item_id = ?').get(itemId)) {
      res.status(404).json({ error: `Menu item '${itemId}' not found.` });
      return;
    }
    db.prepare('DELETE FROM menu_items WHERE item_id = ?').run(itemId);
    res.json({ deleted: true, item_id: itemId });
  });

  router.get('/datasets/summary', requireAuth, (_req, res) => {
    const origin = getDatasetOriginSummary(db);
    const totalMenuItems = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM menu_items WHERE active = 1').get() as { cnt: number }).cnt
    );
    const stats = db
      .prepare(
        `
        SELECT
          COUNT(*) AS total_rows,
          SUM(stockout_censored) AS censored_rows,
          SUM(reconciled) AS reconciled_rows,
          MIN(service_date) AS min_date,
          MAX(service_date) AS max_date
        FROM sales_records
        `
      )
      .get() as Record<string, unknown>;

    const uploads = db
      .prepare('SELECT * FROM upload_logs ORDER BY uploaded_at DESC LIMIT 15')
      .all() as Array<Record<string, unknown>>;
    const latestUpload = db.prepare('SELECT MAX(uploaded_at) AS v FROM upload_logs').get() as { v: string | null };
    const latestEvent = db.prepare('SELECT MAX(updated_at) AS v FROM events').get() as { v: string | null };
    const recentRecords = db
      .prepare(
        `
        SELECT s.*, m.name AS item_name
        FROM sales_records s
        JOIN menu_items m ON m.item_id = s.item_id
        ORDER BY s.service_date DESC, s.meal_slot ASC, s.item_id ASC
        LIMIT 40
        `
      )
      .all();

    const rows = loadSalesRows(db);
    let historicalDemand = {
      active_days: 0,
      total_prepared: 0,
      total_sold: 0,
      total_leftover: 0,
      avg_daily_sold: 0,
      avg_daily_latent: 0,
    };

    if (rows.length > 0) {
      const byDate = new Map<string, { sold: number; latent: number }>();
      let totalPrepared = 0;
      let totalSold = 0;
      let totalLeftover = 0;
      for (const r of rows) {
        totalPrepared += r.units_prepared;
        totalSold += r.units_sold;
        totalLeftover += r.leftover_units;
        const cur = byDate.get(r.service_date) ?? { sold: 0, latent: 0 };
        cur.sold += r.units_sold;
        cur.latent += r.latent_demand;
        byDate.set(r.service_date, cur);
      }
      const days = byDate.size;
      const sumSold = Array.from(byDate.values()).reduce((s, d) => s + d.sold, 0);
      const sumLatent = Array.from(byDate.values()).reduce((s, d) => s + d.latent, 0);
      historicalDemand = {
        active_days: days,
        total_prepared: totalPrepared,
        total_sold: totalSold,
        total_leftover: totalLeftover,
        avg_daily_sold: round1(sumSold / Math.max(days, 1)),
        avg_daily_latent: round1(sumLatent / Math.max(days, 1)),
      };
    }

    const candidates = [latestUpload?.v, latestEvent?.v, stats.max_date ? String(stats.max_date) : null].filter(
      (c): c is string => Boolean(c)
    );
    const lastUpdatedAt = candidates.sort().pop() ?? null;
    const totalRows = Number(stats.total_rows ?? 0);

    res.json({
      origin,
      total_menu_items: totalMenuItems,
      last_updated_at: lastUpdatedAt,
      data_status: totalRows > 0 ? 'Operational' : 'Empty',
      historical_demand: historicalDemand,
      stats: {
        total_rows: totalRows,
        censored_rows: Number(stats.censored_rows ?? 0),
        reconciled_rows: Number(stats.reconciled_rows ?? 0),
        min_date: stats.min_date ? String(stats.min_date) : null,
        max_date: stats.max_date ? String(stats.max_date) : null,
      },
      upload_logs: uploads.map((u) => ({
        ...u,
        summary: JSON.parse(String(u.summary_json || '{}')),
      })),
      recent_records: recentRecords,
    });
  });

  router.get('/analytics', requireAuth, (req, res) => {
    const mealSlot = String(req.query.meal_slot || 'All');
    const itemId = String(req.query.item_id || 'All');
    let rows = loadSalesRows(db);
    if (mealSlot !== 'All') rows = rows.filter((r) => r.meal_slot === mealSlot);
    if (itemId !== 'All') rows = rows.filter((r) => r.item_id === itemId);

    const origin = getDatasetOriginSummary(db);
    if (rows.length === 0) {
      res.json({ daily: [], weekly: [], monthly: [], item_wise: [], origin });
      return;
    }

    const aggPeriod = (keyFn: (r: SalesRow) => string) => {
      const m = new Map<
        string,
        { period: string; prepared: number; sold: number; leftover: number; latent_demand: number; waste_cost: number }
      >();
      for (const r of rows) {
        const k = keyFn(r);
        const cur = m.get(k) ?? { period: k, prepared: 0, sold: 0, leftover: 0, latent_demand: 0, waste_cost: 0 };
        cur.prepared += r.units_prepared;
        cur.sold += r.units_sold;
        cur.leftover += r.leftover_units;
        cur.latent_demand += r.latent_demand;
        cur.waste_cost += r.leftover_units * r.prep_cost;
        m.set(k, cur);
      }
      return Array.from(m.values())
        .sort((a, b) => a.period.localeCompare(b.period))
        .map((x) => ({
          ...x,
          latent_demand: round1(x.latent_demand),
          waste_cost: round2(x.waste_cost),
        }));
    };

    const daily = aggPeriod((r) => r.service_date);
    const weekly = aggPeriod((r) => {
      const d = new Date(`${r.service_date}T00:00:00Z`);
      const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const weekNum = Math.floor(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getUTCDay()) / 7);
      return `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
    });
    const monthly = aggPeriod((r) => r.service_date.slice(0, 7));

    const itemMap = new Map<
      string,
      {
        item_id: string;
        item_name: string;
        meal_slot: string;
        prepared: number;
        sold: number;
        leftover: number;
        latent_demand: number;
        censored_days: number;
        waste_cost: number;
      }
    >();
    for (const r of rows) {
      const k = `${r.item_id}__${r.meal_slot}`;
      const cur = itemMap.get(k) ?? {
        item_id: r.item_id,
        item_name: r.item_name,
        meal_slot: r.meal_slot,
        prepared: 0,
        sold: 0,
        leftover: 0,
        latent_demand: 0,
        censored_days: 0,
        waste_cost: 0,
      };
      cur.prepared += r.units_prepared;
      cur.sold += r.units_sold;
      cur.leftover += r.leftover_units;
      cur.latent_demand += r.latent_demand;
      cur.censored_days += r.is_censored ? 1 : 0;
      cur.waste_cost += r.leftover_units * r.prep_cost;
      itemMap.set(k, cur);
    }

    const itemWise = Array.from(itemMap.values())
      .sort((a, b) => b.latent_demand - a.latent_demand)
      .map((x) => ({
        ...x,
        latent_demand: round1(x.latent_demand),
        waste_cost: round2(x.waste_cost),
      }));

    res.json({ daily, weekly, monthly, item_wise: itemWise, origin });
  });

  router.get('/forecasting', requireAuth, (req, res) => {
    const targetDate = String(req.query.target_date || '') || defaultTargetDate(db);
    const mealSlot = String(req.query.meal_slot || 'All');
    const fc = forecastForDate(db, targetDate, mealSlot);
    res.json({ ...fc, origin: getDatasetOriginSummary(db) });
  });

  router.get('/planner', requireAuth, (req, res) => {
    const targetDate = String(req.query.target_date || '') || defaultTargetDate(db);
    const mealSlot = String(req.query.meal_slot || 'All');
    const penaltyArg = req.query.shortage_penalty;
    const penaltyOverride =
      penaltyArg !== undefined && penaltyArg !== '' ? Number(penaltyArg) : null;
    const plan = buildPreparationPlan(db, targetDate, mealSlot, penaltyOverride);
    res.json({ ...plan, origin: getDatasetOriginSummary(db) });
  });

  router.put('/planner/settings', requireManager, (req, res) => {
    const p = req.body ?? {};
    if (p.shortage_penalty !== undefined) {
      const val = Number(p.shortage_penalty);
      if (!Number.isFinite(val) || val < 0) {
        res.status(400).json({ error: 'shortage_penalty must be a non-negative number.' });
        return;
      }
      db.prepare("INSERT OR REPLACE INTO planner_settings (key, value) VALUES ('shortage_penalty', ?)").run(
        val.toFixed(2)
      );
    }
    if (p.target_date) {
      db.prepare("INSERT OR REPLACE INTO planner_settings (key, value) VALUES ('target_date', ?)").run(
        String(p.target_date)
      );
    }
    res.json({
      ok: true,
      shortage_penalty: getShortagePenaltySetting(db),
      target_date: defaultTargetDate(db),
    });
  });

  router.get('/overrides', requireAuth, (req, res) => {
    const targetDate = req.query.target_date ? String(req.query.target_date) : null;
    const overrides = targetDate
      ? db
          .prepare(
            `
            SELECT o.*, m.name AS item_name
            FROM manager_overrides o
            JOIN menu_items m ON m.item_id = o.item_id
            WHERE o.target_date = ?
            ORDER BY o.updated_at DESC
            `
          )
          .all(targetDate)
      : db
          .prepare(
            `
            SELECT o.*, m.name AS item_name
            FROM manager_overrides o
            JOIN menu_items m ON m.item_id = o.item_id
            ORDER BY o.updated_at DESC LIMIT 50
            `
          )
          .all();
    res.json({ overrides });
  });

  router.post('/overrides/preview', requireManager, (req, res) => {
    const p = req.body ?? {};
    const targetDate = String(p.target_date || '');
    const itemId = String(p.item_id || '');
    const mealSlot = String(p.meal_slot || 'Lunch');
    const overrideQty = Number(p.override_qty);
    if (!Number.isInteger(overrideQty)) {
      res.status(400).json({ error: 'override_qty must be an integer.' });
      return;
    }

    const plan = buildPreparationPlan(db, targetDate, 'All');
    const itemRow = plan.items.find((i) => i.item_id === itemId && i.meal_slot === mealSlot);
    if (!itemRow) {
      res.status(404).json({ error: 'Item not found in preparation plan.' });
      return;
    }

    const evalOvr = evaluateQuantityCost(
      overrideQty,
      Number(itemRow.predicted_demand),
      Number(itemRow.uncertainty_std),
      Number(itemRow.selling_price),
      Number(itemRow.prep_cost),
      Number(itemRow.shortage_penalty),
      Boolean(itemRow.allow_carryover)
    );
    res.json({
      recommended_qty: itemRow.recommended_qty,
      override_qty: overrideQty,
      max_safe_prep: itemRow.max_safe_prep,
      exceeds_safety_cap: overrideQty > Number(itemRow.max_safe_prep),
      expected_waste_cost: evalOvr.expected_waste_cost,
      expected_lost_sales_cost: evalOvr.expected_lost_sales_cost,
      expected_total_cost: evalOvr.expected_total_cost,
      waste_cost_diff: round2(evalOvr.expected_waste_cost - Number(itemRow.recommended_expected_waste_cost)),
      lost_sales_cost_diff: round2(
        evalOvr.expected_lost_sales_cost - Number(itemRow.recommended_expected_lost_sales_cost)
      ),
      expected_cost_diff: round2(evalOvr.expected_total_cost - Number(itemRow.recommended_expected_total_cost)),
    });
  });

  router.post('/overrides', requireManager, (req: AuthedRequest, res) => {
    const p = req.body ?? {};
    const targetDate = String(p.target_date || '').trim();
    const mealSlot = String(p.meal_slot || '').trim();
    const itemId = String(p.item_id || '').trim();
    const reason = String(p.reason || '').trim();
    const managerName = String(p.manager_name || req.currentUser?.full_name || 'Canteen Manager').trim();
    const overrideQty = Number(p.override_qty);

    if (!targetDate || !mealSlot || !itemId || !reason) {
      res.status(400).json({ error: 'target_date, meal_slot, item_id, and reason are required.' });
      return;
    }
    if (!Number.isInteger(overrideQty) || overrideQty < 0) {
      res.status(400).json({ error: 'override_qty must be a non-negative integer.' });
      return;
    }

    const plan = buildPreparationPlan(db, targetDate, 'All');
    const itemRow = plan.items.find((i) => i.item_id === itemId && i.meal_slot === mealSlot);
    if (!itemRow) {
      res.status(404).json({ error: 'Target item/slot not found in plan.' });
      return;
    }
    if (overrideQty > Number(itemRow.max_safe_prep)) {
      res.status(400).json({
        error: `Food safety constraint violated: override (${overrideQty}) exceeds max safe holding capacity (${itemRow.max_safe_prep}) for ${itemRow.item_name}.`,
      });
      return;
    }

    const evalOvr = evaluateQuantityCost(
      overrideQty,
      Number(itemRow.predicted_demand),
      Number(itemRow.uncertainty_std),
      Number(itemRow.selling_price),
      Number(itemRow.prep_cost),
      Number(itemRow.shortage_penalty),
      Boolean(itemRow.allow_carryover)
    );
    const costDiff = round2(evalOvr.expected_total_cost - Number(itemRow.recommended_expected_total_cost));
    const nowIso = new Date().toISOString().slice(0, 19);

    db.prepare(
      `
      INSERT INTO manager_overrides (
        target_date, meal_slot, item_id, recommended_qty, override_qty,
        reason, manager_name, expected_cost_diff, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(target_date, meal_slot, item_id) DO UPDATE SET
        recommended_qty = excluded.recommended_qty,
        override_qty = excluded.override_qty,
        reason = excluded.reason,
        manager_name = excluded.manager_name,
        expected_cost_diff = excluded.expected_cost_diff,
        updated_at = excluded.updated_at
      `
    ).run(
      targetDate,
      mealSlot,
      itemId,
      Number(itemRow.recommended_qty),
      overrideQty,
      reason,
      managerName,
      costDiff,
      nowIso,
      nowIso
    );

    res.status(201).json({ ok: true, expected_cost_diff: costDiff });
  });

  router.delete('/overrides', requireManager, (req, res) => {
    const targetDate = String(req.query.target_date || '');
    const mealSlot = String(req.query.meal_slot || '');
    const itemId = String(req.query.item_id || '');
    if (!targetDate || !mealSlot || !itemId) {
      res.status(400).json({ error: 'target_date, meal_slot, and item_id are required.' });
      return;
    }
    db.prepare('DELETE FROM manager_overrides WHERE target_date = ? AND meal_slot = ? AND item_id = ?').run(
      targetDate,
      mealSlot,
      itemId
    );
    res.json({ ok: true });
  });

  router.get('/simulation', requireAuth, (req, res) => {
    const targetDate = String(req.query.target_date || '') || defaultTargetDate(db);
    const mealSlot = String(req.query.meal_slot || 'All');
    const penaltyArg = req.query.shortage_penalty;
    const penaltyOverride =
      penaltyArg !== undefined && penaltyArg !== '' ? Number(penaltyArg) : null;
    const plan = buildPreparationPlan(db, targetDate, mealSlot, penaltyOverride);
    res.json({
      ready: plan.ready,
      target_date: plan.target_date,
      meal_slot: plan.meal_slot,
      shortage_penalty: plan.shortage_penalty,
      policies: plan.policies,
      items: plan.items,
      active_events: plan.active_events,
      origin: getDatasetOriginSummary(db),
    });
  });

  router.get('/events', requireAuth, (_req, res) => {
    const events = db.prepare('SELECT * FROM events ORDER BY event_date DESC, id DESC').all();
    res.json({ events });
  });

  router.post('/events', requireManager, (req, res) => {
    const p = req.body ?? {};
    const required = ['title', 'event_date', 'meal_slot', 'event_type'];
    const missing = required.filter((f) => !String(p[f] ?? '').trim());
    if (missing.length > 0) {
      res.status(400).json({ error: `Missing required fields: ${missing.join(', ')}` });
      return;
    }
    const eventDate = String(p.event_date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      res.status(400).json({ error: 'Invalid event_date (expected YYYY-MM-DD).' });
      return;
    }
    const attendance = Number(p.expected_attendance ?? 120);
    const multiplier = Number(p.demand_multiplier ?? 1.35);
    if (!Number.isFinite(attendance) || !Number.isFinite(multiplier) || multiplier < 0.5 || multiplier > 3.0) {
      res.status(400).json({ error: 'demand_multiplier must be between 0.5 and 3.0.' });
      return;
    }
    const nowIso = new Date().toISOString().slice(0, 19);
    const info = db
      .prepare(
        `
        INSERT INTO events (
          title, event_date, meal_slot, event_type, expected_attendance,
          demand_multiplier, status, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        String(p.title).trim(),
        eventDate,
        String(p.meal_slot).trim(),
        String(p.event_type).trim(),
        Math.round(attendance),
        multiplier,
        String(p.status || 'planned').trim(),
        String(p.notes || '').trim(),
        nowIso,
        nowIso
      );
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ event: ev });
  });

  router.put('/events/:eventId', requireManager, (req, res) => {
    const eventId = Number(req.params.eventId);
    const cur = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as
      | Record<string, unknown>
      | undefined;
    if (!cur) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    const p = req.body ?? {};
    const newDate = String(p.event_date ?? cur.event_date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      res.status(400).json({ error: 'Invalid event_date (expected YYYY-MM-DD).' });
      return;
    }
    const attendance = Math.round(Number(p.expected_attendance ?? cur.expected_attendance));
    const multiplier = Number(p.demand_multiplier ?? cur.demand_multiplier);
    const status = String(p.status ?? cur.status).trim();
    if (!['planned', 'cancelled', 'completed'].includes(status)) {
      res.status(400).json({ error: 'Invalid event status.' });
      return;
    }
    const nowIso = new Date().toISOString().slice(0, 19);
    db.prepare(
      `
      UPDATE events SET
        title = ?, event_date = ?, meal_slot = ?, event_type = ?,
        expected_attendance = ?, demand_multiplier = ?, status = ?,
        notes = ?, updated_at = ?
      WHERE id = ?
      `
    ).run(
      String(p.title ?? cur.title).trim(),
      newDate,
      String(p.meal_slot ?? cur.meal_slot).trim(),
      String(p.event_type ?? cur.event_type).trim(),
      attendance,
      multiplier,
      status,
      String(p.notes ?? cur.notes).trim(),
      nowIso,
      eventId
    );
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
    res.json({ event: ev });
  });

  router.post('/events/:eventId/cancel', requireManager, (req, res) => {
    const eventId = Number(req.params.eventId);
    if (!db.prepare('SELECT id FROM events WHERE id = ?').get(eventId)) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    const nowIso = new Date().toISOString().slice(0, 19);
    db.prepare("UPDATE events SET status = 'cancelled', updated_at = ? WHERE id = ?").run(
      nowIso,
      eventId
    );
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
    res.json({ event: ev });
  });

  router.delete('/events/:eventId', requireManager, (req, res) => {
    const eventId = Number(req.params.eventId);
    db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
    res.json({ deleted: true });
  });

  router.get('/reports/export', requireAuth, (req, res) => {
    const fmt = String(req.query.format || 'csv').toLowerCase();
    const reportType = String(req.query.type || 'forecast').toLowerCase();
    const mealSlot = String(req.query.meal_slot || 'All');
    const targetDate = String(req.query.target_date || '') || defaultTargetDate(db);
    const origin = getDatasetOriginSummary(db);
    const plan = buildPreparationPlan(db, targetDate, mealSlot);

    if (fmt === 'pdf') {
      const lines: string[] = [
        'MealMetrics - Smart Canteen Food Waste Planner (INR Report)',
        `Target Date: ${targetDate} | Meal Slot: ${mealSlot} | Shortage Penalty: ${formatInrServer(plan.shortage_penalty)}`,
        `Dataset: ${origin.synthetic_rows} synthetic baseline / ${origin.uploaded_rows} uploaded records`,
        '',
        '--- Model Evaluation ---',
        ...plan.metrics.map(
          (m) => `${m.model}: MAE ${m.mae.toFixed(2)} | RMSE ${m.rmse.toFixed(2)} (${m.test_samples} samples)`
        ),
        '',
        '--- Three-Policy Cost Comparison ---',
        ...plan.policies.map(
          (p) =>
            `${p.policy}: Prep ${p.total_prep_qty} | Waste ${formatInrServer(p.expected_waste_cost)} | Lost ${formatInrServer(p.expected_lost_sales_cost)} | Total ${formatInrServer(p.expected_total_cost)}`
        ),
        '',
        '--- Item Preparation Plan ---',
        ...plan.items.map(
          (it) =>
            `${String(it.item_id)} ${String(it.item_name)} (${String(it.meal_slot)}): Pred ${Number(it.predicted_demand).toFixed(1)} | Rec ${String(it.recommended_qty)} | Final ${String(it.final_qty)} | Total ${formatInrServer(Number(it.expected_total_cost))}`
        ),
      ];
      const pdfBytes = buildSimplePdf(lines);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=mealmetrics_report_${targetDate}.pdf`);
      res.send(pdfBytes);
      return;
    }

    if (reportType === 'cost_simulation') {
      const rows: Array<Array<unknown>> = [
        ['MealMetrics — Smart Canteen Food Waste Planner | Cost Simulation Report (INR)'],
        ['Predict Smarter. Prepare Better. Waste Less.'],
        [
          `Target Date: ${targetDate}`,
          `Meal Slot: ${mealSlot}`,
          `Shortage Penalty: ${formatInrServer(plan.shortage_penalty)}`,
          `Dataset Origin: ${origin.synthetic_rows} synthetic / ${origin.uploaded_rows} uploaded records`,
        ],
        [],
        [
          'Policy',
          'Total Prep Qty',
          'Expected Sold',
          'Expected Leftover',
          'Expected Unmet',
          'Expected Waste Cost (₹)',
          'Expected Lost-Sales Cost (₹)',
          'Expected Total Cost (₹)',
        ],
        ...plan.policies.map((p) => [
          p.policy,
          p.total_prep_qty,
          p.expected_sold,
          p.expected_leftover,
          p.expected_unmet,
          formatInrServer(p.expected_waste_cost),
          formatInrServer(p.expected_lost_sales_cost),
          formatInrServer(p.expected_total_cost),
        ]),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=mealmetrics_cost_simulation_${targetDate}.csv`);
      res.send(toCsv(rows));
      return;
    }

    if (reportType === 'analytics') {
      const hist = db
        .prepare(
          `
          SELECT s.service_date, s.meal_slot, s.item_id, m.name AS item_name,
                 s.units_prepared, s.units_sold, s.leftover_units,
                 ROUND(s.leftover_units * m.prep_cost, 2) AS waste_cost_inr,
                 s.stockout_censored, s.reconciled, s.event_flag, s.day_type, s.data_origin
          FROM sales_records s
          JOIN menu_items m ON m.item_id = s.item_id
          ORDER BY s.service_date DESC, s.meal_slot ASC, s.item_id ASC
          `
        )
        .all() as Array<Record<string, unknown>>;
      const rows: Array<Array<unknown>> = [
        [
          'service_date',
          'meal_slot',
          'item_id',
          'item_name',
          'units_prepared',
          'units_sold',
          'leftover_units',
          'waste_cost_inr (₹)',
          'stockout_censored',
          'reconciled',
          'event_flag',
          'day_type',
          'data_origin',
        ],
        ...hist.map((r) => [
          r.service_date,
          r.meal_slot,
          r.item_id,
          r.item_name,
          r.units_prepared,
          r.units_sold,
          r.leftover_units,
          formatInrServer(Number(r.waste_cost_inr)),
          r.stockout_censored,
          r.reconciled,
          r.event_flag,
          r.day_type,
          r.data_origin,
        ]),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=mealmetrics_analytics_history_${targetDate}.csv`);
      res.send(toCsv(rows));
      return;
    }

    const rows: Array<Array<unknown>> = [
      ['MealMetrics — Smart Canteen Food Waste Planner | Forecast & Preparation Plan (INR)'],
      ['Predict Smarter. Prepare Better. Waste Less.'],
      [
        `Target Date: ${targetDate}`,
        `Meal Slot: ${mealSlot}`,
        `Shortage Penalty: ${formatInrServer(plan.shortage_penalty)}`,
        `Dataset Origin: ${origin.synthetic_rows} synthetic / ${origin.uploaded_rows} uploaded records`,
      ],
      [],
      [
        'Item ID',
        'Item Name',
        'Meal Slot',
        'Predicted Demand',
        'Uncertainty (SD)',
        '90% CI Lower',
        '90% CI Upper',
        'Recommended Prep Qty',
        'Final Qty (With Override)',
        'Max Safe Prep',
        'Shelf Life (h)',
        'Expected Waste Cost (₹)',
        'Expected Lost-Sales Cost (₹)',
        'Expected Total Cost (₹)',
        'Override Reason',
      ],
      ...plan.items.map((item) => [
        item.item_id,
        item.item_name,
        item.meal_slot,
        item.predicted_demand,
        item.uncertainty_std,
        item.ci_lower,
        item.ci_upper,
        item.recommended_qty,
        item.final_qty,
        item.max_safe_prep,
        item.shelf_life_hours,
        formatInrServer(Number(item.expected_waste_cost)),
        formatInrServer(Number(item.expected_lost_sales_cost)),
        formatInrServer(Number(item.expected_total_cost)),
        item.override_reason,
      ]),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename=mealmetrics_forecast_plan_${targetDate}.csv`);
    res.send(toCsv(rows));
  });

  router.use((_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return router;
}
