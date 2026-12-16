import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT_DIR = process.cwd();
const DEFAULT_DB_PATH = path.join(ROOT_DIR, 'canteen_planner.db');
const SYNTHETIC_DAYS = 60;
const SYNTHETIC_END_UTC = Date.UTC(2026, 11, 14); // 2026-12-14

export function resolveDbPath(): string {
  const envPath = process.env.CANTEEN_DB_PATH;
  if (envPath) return envPath;
  try {
    fs.accessSync(ROOT_DIR, fs.constants.W_OK);
    return DEFAULT_DB_PATH;
  } catch {
    return '/tmp/canteen_planner.db';
  }
}

export function openDb(): DatabaseSync {
  const dbPath = resolveDbPath();
  const dir = path.dirname(dbPath);
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS menu_items (
      item_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      meal_slot TEXT NOT NULL,
      selling_price REAL NOT NULL CHECK (selling_price > 0),
      prep_cost REAL NOT NULL CHECK (prep_cost >= 0),
      default_shortage_penalty REAL NOT NULL DEFAULT 20.00 CHECK (default_shortage_penalty >= 0),
      shelf_life_hours REAL NOT NULL CHECK (shelf_life_hours > 0),
      storage_type TEXT NOT NULL DEFAULT 'Hot Hold',
      allow_carryover INTEGER NOT NULL DEFAULT 0,
      max_safe_prep INTEGER NOT NULL DEFAULT 250 CHECK (max_safe_prep > 0),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_date TEXT NOT NULL,
      meal_slot TEXT NOT NULL,
      item_id TEXT NOT NULL,
      units_prepared INTEGER NOT NULL CHECK (units_prepared >= 0),
      units_sold INTEGER NOT NULL CHECK (units_sold >= 0),
      leftover_units INTEGER NOT NULL CHECK (leftover_units >= 0),
      other_disposal_units INTEGER NOT NULL DEFAULT 0 CHECK (other_disposal_units >= 0),
      price_band TEXT NOT NULL,
      event_flag INTEGER NOT NULL DEFAULT 0 CHECK (event_flag IN (0, 1)),
      day_type TEXT NOT NULL,
      stockout_censored INTEGER NOT NULL DEFAULT 0 CHECK (stockout_censored IN (0, 1)),
      reconciled INTEGER NOT NULL DEFAULT 1 CHECK (reconciled IN (0, 1)),
      data_origin TEXT NOT NULL DEFAULT 'synthetic',
      upload_batch_id TEXT,
      FOREIGN KEY (item_id) REFERENCES menu_items(item_id) ON DELETE CASCADE,
      UNIQUE(service_date, meal_slot, item_id)
    );

    CREATE INDEX IF NOT EXISTS idx_sales_date_slot ON sales_records(service_date, meal_slot);
    CREATE INDEX IF NOT EXISTS idx_sales_item ON sales_records(item_id, service_date);

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      event_date TEXT NOT NULL,
      meal_slot TEXT NOT NULL,
      event_type TEXT NOT NULL,
      expected_attendance INTEGER NOT NULL DEFAULT 100 CHECK (expected_attendance >= 0),
      demand_multiplier REAL NOT NULL DEFAULT 1.35 CHECK (demand_multiplier >= 0.5 AND demand_multiplier <= 3.0),
      status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cancelled', 'completed')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manager_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_date TEXT NOT NULL,
      meal_slot TEXT NOT NULL,
      item_id TEXT NOT NULL,
      recommended_qty INTEGER NOT NULL,
      override_qty INTEGER NOT NULL CHECK (override_qty >= 0),
      reason TEXT NOT NULL,
      manager_name TEXT NOT NULL DEFAULT 'Canteen Manager',
      expected_cost_diff REAL NOT NULL DEFAULT 0.0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (item_id) REFERENCES menu_items(item_id) ON DELETE CASCADE,
      UNIQUE(target_date, meal_slot, item_id)
    );

    CREATE TABLE IF NOT EXISTS planner_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS upload_logs (
      batch_id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      total_rows INTEGER NOT NULL,
      accepted_rows INTEGER NOT NULL,
      rejected_rows INTEGER NOT NULL,
      censored_rows INTEGER NOT NULL,
      reconciled_rows INTEGER NOT NULL,
      summary_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'manager' CHECK (role IN ('manager', 'viewer', 'admin')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      remember_me INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
  `);
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextNormal(rng: () => number, mean: number, stdDev: number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + stdDev * z;
}

function formatDateOffset(baseMs: number, offsetDays: number): string {
  const dt = new Date(baseMs + offsetDays * 86400000);
  return dt.toISOString().slice(0, 10);
}

function priceBandFor(price: number): string {
  if (price < 60.0) return 'Budget';
  if (price <= 105.0) return 'Standard';
  return 'Premium';
}

export function seedSyntheticData(db: DatabaseSync, force = false): void {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM menu_items').get() as { cnt: number };
  if (existing.cnt > 0 && !force) return;

  if (force) {
    db.exec(`
      DELETE FROM manager_overrides;
      DELETE FROM sales_records;
      DELETE FROM events;
      DELETE FROM upload_logs;
      DELETE FROM menu_items;
      DELETE FROM planner_settings;
    `);
  }

  const nowIso = '2026-12-14T18:00:00';
  const catalog: Array<[string, string, string, string, number, number, number, number, string, number, number]> = [
    ['ITEM-101', 'Grilled Herb Chicken Bowl', 'Bowl', 'Lunch', 120.0, 48.0, 30.0, 4.0, 'Hot Hold', 0, 190],
    ['ITEM-102', 'Vegetable Biryani Plate', 'Main', 'Lunch', 95.0, 34.0, 22.0, 4.0, 'Hot Hold', 0, 180],
    ['ITEM-103', 'Salmon Teriyaki Bento', 'Main', 'Dinner', 145.0, 62.0, 35.0, 3.5, 'Hot Hold', 0, 130],
    ['ITEM-104', 'Mediterranean Falafel Wrap', 'Main', 'Lunch', 85.0, 28.0, 20.0, 6.0, 'Chilled', 0, 160],
    ['ITEM-105', 'Steel-Cut Berry Oatmeal', 'Breakfast', 'Breakfast', 50.0, 16.0, 12.0, 3.0, 'Hot Hold', 0, 150],
    ['ITEM-106', 'Avocado Egg Brioche', 'Breakfast', 'Breakfast', 75.0, 26.0, 18.0, 3.5, 'Hot Hold', 0, 140],
    ['ITEM-107', 'Roasted Tomato Basil Soup', 'Side', 'Dinner', 60.0, 18.0, 14.0, 5.0, 'Hot Hold', 0, 150],
    ['ITEM-108', 'Cold-Pressed Citrus Cooler', 'Beverage', 'All', 45.0, 12.0, 10.0, 24.0, 'Chilled', 1, 240],
  ];

  const insertMenu = db.prepare(`
    INSERT INTO menu_items (
      item_id, name, category, meal_slot, selling_price, prep_cost,
      default_shortage_penalty, shelf_life_hours, storage_type,
      allow_carryover, max_safe_prep, active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  for (const row of catalog) {
    insertMenu.run(...row, nowIso);
  }

  const rng = createMulberry32(42);
  const profiles: Record<string, [number, number, number, number, boolean]> = {
    'ITEM-101': [132.0, 0.42, 13.0, 122, true],
    'ITEM-102': [96.0, 0.45, 10.0, 108, false],
    'ITEM-103': [68.0, 0.58, 9.0, 74, false],
    'ITEM-104': [82.0, 0.48, 9.5, 92, false],
    'ITEM-105': [74.0, 0.52, 8.5, 86, false],
    'ITEM-106': [88.0, 0.55, 10.5, 84, true],
    'ITEM-107': [62.0, 0.6, 8.0, 72, false],
    'ITEM-108': [110.0, 0.62, 12.0, 128, false],
  };

  const historicalEvents: Record<string, [string, number]> = {
    [formatDateOffset(SYNTHETIC_END_UTC, -45)]: ['Lunch', 1.38],
    [formatDateOffset(SYNTHETIC_END_UTC, -33)]: ['Dinner', 1.32],
    [formatDateOffset(SYNTHETIC_END_UTC, -21)]: ['Lunch', 1.42],
    [formatDateOffset(SYNTHETIC_END_UTC, -10)]: ['Breakfast', 1.3],
    [formatDateOffset(SYNTHETIC_END_UTC, -4)]: ['Lunch', 1.35],
  };

  const dowFactors: Record<number, number> = {
    0: 0.96,
    1: 1.04,
    2: 1.07,
    3: 1.05,
    4: 0.92,
    5: 0.5,
    6: 0.42,
  };

  const insertSales = db.prepare(`
    INSERT INTO sales_records (
      service_date, meal_slot, item_id, units_prepared, units_sold,
      leftover_units, other_disposal_units, price_band, event_flag,
      day_type, stockout_censored, reconciled, data_origin, upload_batch_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    for (let dayIdx = 0; dayIdx < SYNTHETIC_DAYS; dayIdx++) {
      const dateStr = formatDateOffset(SYNTHETIC_END_UTC, -(SYNTHETIC_DAYS - 1) + dayIdx);
      const jsDay = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
      const dow = (jsDay + 6) % 7; // 0=Mon..6=Sun
      const isWeekend = dow >= 5;
      const dayType = isWeekend ? 'Weekend' : 'Weekday';
      const dowFactor = dowFactors[dow] ?? 1.0;
      const trendFactor = 1.0 + 0.06 * (dayIdx / SYNTHETIC_DAYS);
      const evInfo = historicalEvents[dateStr];

      for (const item of catalog) {
        const [itemId, , , defaultSlot, price] = item;
        const [baseMean, wkndFactor, stdDev, basePrepCap, stockoutProne] = profiles[itemId];
        const slot = defaultSlot === 'All' ? 'Lunch' : defaultSlot;
        const eventFlag = evInfo && (evInfo[0] === slot || defaultSlot === 'All') ? 1 : 0;
        const eventMult = eventFlag && evInfo ? evInfo[1] : 1.0;
        const effectiveFactor = isWeekend ? wkndFactor : dowFactor;

        const trueDemand = Math.max(
          10,
          Math.round(
            nextNormal(
              rng,
              baseMean * effectiveFactor * trendFactor * eventMult,
              stdDev * (isWeekend ? 0.7 : 1.0)
            )
          )
        );

        let plannedPrep: number;
        if (isWeekend) {
          plannedPrep = Math.round(basePrepCap * wkndFactor * 1.08);
        } else {
          const noise = Math.floor(rng() * 10) - 4;
          if (stockoutProne) {
            plannedPrep = Math.max(20, basePrepCap + noise + (eventFlag ? 12 : 0));
          } else {
            plannedPrep = Math.max(20, Math.round(basePrepCap * 1.06) + noise + (eventFlag ? 18 : 0));
          }
        }

        const unitsSold = Math.min(trueDemand, plannedPrep);
        const leftoverUnits = plannedPrep - unitsSold;
        const censored = leftoverUnits === 0 && plannedPrep > 0 ? 1 : 0;

        insertSales.run(
          dateStr,
          slot,
          itemId,
          plannedPrep,
          unitsSold,
          leftoverUnits,
          0,
          priceBandFor(price),
          eventFlag,
          dayType,
          censored,
          1,
          'synthetic',
          null
        );
      }
    }

    const insertEvent = db.prepare(`
      INSERT INTO events (
        title, event_date, meal_slot, event_type, expected_attendance,
        demand_multiplier, status, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertEvent.run(
      'Engineering Symposium Lunch',
      '2026-12-15',
      'Lunch',
      'Conference',
      180,
      1.4,
      'planned',
      'External symposium attendees booked for Lunch service.',
      nowIso,
      nowIso
    );
    insertEvent.run(
      'Winter Research Poster Session',
      '2026-12-16',
      'Dinner',
      'Campus Fair',
      140,
      1.3,
      'planned',
      'Evening poster session with voucher meal tickets.',
      nowIso,
      nowIso
    );

    const insertSetting = db.prepare(
      'INSERT OR REPLACE INTO planner_settings (key, value) VALUES (?, ?)'
    );
    insertSetting.run('shortage_penalty', '25.00');
    insertSetting.run('target_date', '2026-12-15');
    insertSetting.run('currency', 'INR');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function ensureDbInitialized(): DatabaseSync {
  const db = openDb();
  initSchema(db);
  seedSyntheticData(db, false);
  return db;
}

export function formatInrServer(amount: number): string {
  const val = Number.isFinite(amount) ? amount : 0;
  const neg = val < 0;
  const absVal = Math.abs(val);
  const [whole, dec] = absVal.toFixed(2).split('.');
  let formattedInt = whole;
  if (whole.length > 3) {
    const last3 = whole.slice(-3);
    let rest = whole.slice(0, -3);
    const parts: string[] = [];
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2));
      rest = rest.slice(0, -2);
    }
    if (rest) parts.unshift(rest);
    formattedInt = `${parts.join(',')},${last3}`;
  }
  return `${neg ? '-' : ''}₹${formattedInt}.${dec}`;
}
