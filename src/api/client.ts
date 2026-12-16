import type {
  AnalyticsResponse,
  AuthUser,
  CanteenEvent,
  DashboardData,
  DatasetSummaryResponse,
  ForecastingResponse,
  MenuItem,
  PlannerResponse,
} from '../types';

let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function buildHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set('X-Requested-With', 'MealMetrics');
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: buildHeaders(init?.headers),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      authToken = null;
      unauthorizedHandler?.();
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  async register(payload: {
    full_name: string;
    email: string;
    password: string;
    confirm_password: string;
  }): Promise<{ ok: boolean; user: AuthUser; message: string }> {
    return requestJson('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async login(payload: {
    email: string;
    password: string;
    remember_me: boolean;
  }): Promise<{ ok: boolean; user: AuthUser; token: string; expires_at: string }> {
    const res = await requestJson<{
      ok: boolean;
      user: AuthUser;
      token: string;
      expires_at: string;
    }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    authToken = res.token;
    return res;
  },

  async logout(): Promise<{ ok: boolean }> {
    try {
      return await requestJson('/api/auth/logout', { method: 'POST' });
    } finally {
      authToken = null;
    }
  },

  async getMe(): Promise<{ authenticated: boolean; user: AuthUser | null }> {
    const res = await fetch('/api/auth/me', {
      credentials: 'include',
      headers: buildHeaders(),
    });
    if (!res.ok) {
      return { authenticated: false, user: null };
    }
    return res.json();
  },

  async forgotPassword(payload: {
    email: string;
    full_name: string;
  }): Promise<{ ok: boolean; reset_token: string; expires_in_minutes: number; message: string }> {
    return requestJson('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async resetPassword(payload: {
    email: string;
    reset_token: string;
    new_password: string;
    confirm_password: string;
  }): Promise<{ ok: boolean; message: string }> {
    return requestJson('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async downloadReport(url: string, fallbackFilename: string): Promise<void> {
    const res = await fetch(url, {
      credentials: 'include',
      headers: buildHeaders(),
    });
    if (!res.ok) {
      if (res.status === 401) {
        authToken = null;
        unauthorizedHandler?.();
      }
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Export failed (${res.status})`);
    }
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename=([^;]+)/i.exec(disposition);
    const filename = match ? match[1].replace(/^"|"$/g, '').trim() : fallbackFilename;
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  },

  getDashboard(targetDate: string, mealSlot: string): Promise<DashboardData> {
    const q = new URLSearchParams({ target_date: targetDate, meal_slot: mealSlot });
    return requestJson(`/api/dashboard?${q}`);
  },

  getMenu(): Promise<{ items: MenuItem[] }> {
    return requestJson('/api/menu');
  },

  createMenuItem(payload: Partial<MenuItem>): Promise<{ item: MenuItem }> {
    return requestJson('/api/menu', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  updateMenuItem(itemId: string, payload: Partial<MenuItem>): Promise<{ item: MenuItem }> {
    return requestJson(`/api/menu/${encodeURIComponent(itemId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  deleteMenuItem(itemId: string): Promise<{ deleted: boolean }> {
    return requestJson(`/api/menu/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
  },

  getDatasetSummary(): Promise<DatasetSummaryResponse> {
    return requestJson('/api/datasets/summary');
  },

  getAnalytics(mealSlot: string, itemId: string): Promise<AnalyticsResponse> {
    const q = new URLSearchParams({ meal_slot: mealSlot, item_id: itemId });
    return requestJson(`/api/analytics?${q}`);
  },

  getForecasting(targetDate: string, mealSlot: string): Promise<ForecastingResponse> {
    const q = new URLSearchParams({ target_date: targetDate, meal_slot: mealSlot });
    return requestJson(`/api/forecasting?${q}`);
  },

  getPlanner(
    targetDate: string,
    mealSlot: string,
    shortagePenalty?: number
  ): Promise<PlannerResponse> {
    const q = new URLSearchParams({ target_date: targetDate, meal_slot: mealSlot });
    if (shortagePenalty !== undefined) {
      q.set('shortage_penalty', String(shortagePenalty));
    }
    return requestJson(`/api/planner?${q}`);
  },

  updatePlannerSettings(payload: { shortage_penalty?: number; target_date?: string }) {
    return requestJson<{ ok: boolean; shortage_penalty: number; target_date: string }>(
      '/api/planner/settings',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  previewOverride(payload: {
    target_date: string;
    meal_slot: string;
    item_id: string;
    override_qty: number;
  }) {
    return requestJson<{
      recommended_qty: number;
      override_qty: number;
      max_safe_prep: number;
      exceeds_safety_cap: boolean;
      expected_waste_cost: number;
      expected_lost_sales_cost: number;
      expected_total_cost: number;
      waste_cost_diff: number;
      lost_sales_cost_diff: number;
      expected_cost_diff: number;
    }>('/api/overrides/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  saveOverride(payload: {
    target_date: string;
    meal_slot: string;
    item_id: string;
    override_qty: number;
    reason: string;
    manager_name?: string;
  }) {
    return requestJson<{ ok: boolean; expected_cost_diff: number }>('/api/overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  deleteOverride(targetDate: string, mealSlot: string, itemId: string) {
    const q = new URLSearchParams({
      target_date: targetDate,
      meal_slot: mealSlot,
      item_id: itemId,
    });
    return requestJson<{ ok: boolean }>(`/api/overrides?${q}`, { method: 'DELETE' });
  },

  getSimulation(
    targetDate: string,
    mealSlot: string,
    shortagePenalty?: number
  ): Promise<PlannerResponse> {
    const q = new URLSearchParams({ target_date: targetDate, meal_slot: mealSlot });
    if (shortagePenalty !== undefined) {
      q.set('shortage_penalty', String(shortagePenalty));
    }
    return requestJson(`/api/simulation?${q}`);
  },

  getEvents(): Promise<{ events: CanteenEvent[] }> {
    return requestJson('/api/events');
  },

  createEvent(payload: Partial<CanteenEvent>): Promise<{ event: CanteenEvent }> {
    return requestJson('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  updateEvent(id: number, payload: Partial<CanteenEvent>): Promise<{ event: CanteenEvent }> {
    return requestJson(`/api/events/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  cancelEvent(id: number): Promise<{ event: CanteenEvent }> {
    return requestJson(`/api/events/${id}/cancel`, { method: 'POST' });
  },

  deleteEvent(id: number): Promise<{ deleted: boolean }> {
    return requestJson(`/api/events/${id}`, { method: 'DELETE' });
  },
};
