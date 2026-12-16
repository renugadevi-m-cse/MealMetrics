import React, { useEffect, useState } from 'react';
import { RotateCcw, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { api } from '../../api/client';
import type { PlannerItem, PlannerResponse } from '../../types';
import { formatINR, formatINRDiff } from '../../utils/currency';

interface PlannerOverridesViewProps {
  targetDate: string;
  mealSlot: string;
  refreshKey: number;
  onDataChanged: () => void;
}

export const PlannerOverridesView: React.FC<PlannerOverridesViewProps> = ({
  targetDate,
  mealSlot,
  refreshKey,
  onDataChanged,
}) => {
  const [plan, setPlan] = useState<PlannerResponse | null>(null);
  const [shortagePenalty, setShortagePenalty] = useState<number>(25);
  const [loading, setLoading] = useState(true);
  const [savingPenalty, setSavingPenalty] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Override editor state
  const [editingItem, setEditingItem] = useState<PlannerItem | null>(null);
  const [overrideQty, setOverrideQty] = useState<string>('');
  const [overrideReason, setOverrideReason] = useState<string>('');
  const [managerName, setManagerName] = useState<string>('Canteen Manager');
  const [previewDiff, setPreviewDiff] = useState<{
    expected_cost_diff: number;
    waste_cost_diff: number;
    lost_sales_cost_diff: number;
    exceeds_safety_cap: boolean;
  } | null>(null);
  const [savingOverride, setSavingOverride] = useState(false);

  const loadPlan = async (penaltyOverride?: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPlanner(targetDate, mealSlot, penaltyOverride);
      setPlan(res);
      if (penaltyOverride === undefined) {
        setShortagePenalty(res.shortage_penalty);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlan();
  }, [targetDate, mealSlot, refreshKey]);

  const handlePenaltyChange = (newVal: number) => {
    const clamped = Math.max(0, Math.min(500, newVal));
    setShortagePenalty(clamped);
    loadPlan(clamped);
  };

  const handlePersistPenalty = async () => {
    setSavingPenalty(true);
    try {
      await api.updatePlannerSettings({ shortage_penalty: shortagePenalty });
      await loadPlan();
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingPenalty(false);
    }
  };

  const openOverride = (item: PlannerItem) => {
    setEditingItem(item);
    setOverrideQty(String(item.final_qty));
    setOverrideReason(item.override_reason || '');
    setPreviewDiff(null);
    setError(null);
  };

  useEffect(() => {
    if (!editingItem) return;
    const qtyNum = Number(overrideQty);
    if (!Number.isInteger(qtyNum) || qtyNum < 0) {
      setPreviewDiff(null);
      return;
    }
    api
      .previewOverride({
        target_date: targetDate,
        meal_slot: editingItem.meal_slot,
        item_id: editingItem.item_id,
        override_qty: qtyNum,
      })
      .then((res) => setPreviewDiff(res))
      .catch(() => setPreviewDiff(null));
  }, [editingItem, overrideQty, targetDate]);

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setSavingOverride(true);
    setError(null);
    try {
      await api.saveOverride({
        target_date: targetDate,
        meal_slot: editingItem.meal_slot,
        item_id: editingItem.item_id,
        override_qty: Number(overrideQty),
        reason: overrideReason,
        manager_name: managerName,
      });
      setEditingItem(null);
      await loadPlan(shortagePenalty);
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingOverride(false);
    }
  };

  const handleRevertOverride = async (item: PlannerItem) => {
    try {
      await api.deleteOverride(targetDate, item.meal_slot, item.item_id);
      if (editingItem?.item_id === item.item_id) {
        setEditingItem(null);
      }
      await loadPlan(shortagePenalty);
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const totalRecommended = plan?.items.reduce((acc, i) => acc + i.recommended_qty, 0) ?? 0;
  const totalFinal = plan?.items.reduce((acc, i) => acc + i.final_qty, 0) ?? 0;
  const totalExpWaste = plan?.items.reduce((acc, i) => acc + i.expected_waste_cost, 0) ?? 0;
  const totalExpLost = plan?.items.reduce((acc, i) => acc + i.expected_lost_sales_cost, 0) ?? 0;

  return (
    <div className="space-y-6">
      {/* Shortage Penalty & Food Safety Control Bar */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-xl">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[#0F766E]" />
              <h2 className="text-base font-semibold text-[#1C2A22]">
                Stock-Out Penalty & Newsvendor Optimization
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#5A6B61]">
              Adjust the stock-out penalty per unmet portion to balance food waste cost against lost-sales and customer dissatisfaction. Recommendations automatically respect each dish's food-safety shelf-life holding cap.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-3">
              <input
                type="range"
                min="0"
                max="150"
                step="5"
                value={Math.min(150, shortagePenalty)}
                onChange={(e) => handlePenaltyChange(Number(e.target.value))}
                aria-label="Stock-out penalty slider"
                className="w-40 accent-[#0F766E]"
              />
              <div className="flex items-center gap-1 rounded-lg border border-[#DDD6C8] bg-[#FAF8F3] px-2.5 py-1.5">
                <span className="text-xs text-[#5A6B61]">₹</span>
                <input
                  type="number"
                  min="0"
                  max="500"
                  step="1"
                  value={shortagePenalty}
                  onChange={(e) => handlePenaltyChange(Number(e.target.value) || 0)}
                  aria-label="Stock-out penalty numeric input"
                  className="w-16 bg-transparent font-mono text-xs text-[#1C2A22] focus:outline-none"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handlePersistPenalty}
              disabled={savingPenalty}
              className="rounded-lg bg-[#133A27] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1B4D34] disabled:opacity-50 whitespace-nowrap"
            >
              {savingPenalty ? 'Saving...' : 'Save Default Penalty'}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#E5E0D5] pt-4 sm:grid-cols-4">
          <div>
            <div className="text-xs text-[#5A6B61]">Recommended Total</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#1C2A22]">
              {totalRecommended} portions
            </div>
          </div>
          <div>
            <div className="text-xs text-[#5A6B61]">Final Planned (With Overrides)</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#0F766E]">
              {totalFinal} portions
            </div>
          </div>
          <div>
            <div className="text-xs text-[#5A6B61]">Expected Waste Cost</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#C2410C]">
              {formatINR(totalExpWaste)}
            </div>
          </div>
          <div>
            <div className="text-xs text-[#5A6B61]">Expected Lost-Sales Cost</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#DC2626]">
              {formatINR(totalExpLost)}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Manager Override Drawer / Inline Panel */}
      {editingItem && (
        <form
          onSubmit={handleSaveOverride}
          className="rounded-xl border border-teal-200 bg-teal-50/40 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E0D5] pb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1C2A22]">
                Manager Override — {editingItem.item_name} ({editingItem.meal_slot})
              </h3>
              <p className="text-xs text-[#4B5E53]">
                Model recommended: <strong className="font-mono">{editingItem.recommended_qty}</strong> ·
                Food-safety max holding cap: <strong className="font-mono">{editingItem.max_safe_prep}</strong> ·{' '}
                {editingItem.shelf_life_rule}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditingItem(null)}
              className="text-xs font-medium text-[#5A6B61] hover:text-[#1C2A22]"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block text-xs font-medium text-[#33463B]">
              Override Preparation Quantity
              <input
                type="number"
                min="0"
                required
                value={overrideQty}
                onChange={(e) => setOverrideQty(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Manager Name
              <input
                type="text"
                required
                value={managerName}
                onChange={(e) => setManagerName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Override Reason (Required)
              <input
                type="text"
                required
                placeholder="e.g., Faculty lunch reservation +20 portions"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>
          </div>

          {previewDiff && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#E5E0D5] bg-white px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-5">
                <span>
                  Waste Cost Δ:{' '}
                  <strong className="font-mono text-[#1C2A22]">
                    {formatINRDiff(previewDiff.waste_cost_diff)}
                  </strong>
                </span>
                <span>
                  Lost-Sales Cost Δ:{' '}
                  <strong className="font-mono text-[#1C2A22]">
                    {formatINRDiff(previewDiff.lost_sales_cost_diff)}
                  </strong>
                </span>
                <span>
                  Net Expected Cost Diff:{' '}
                  <strong
                    className={`font-mono ${
                      previewDiff.expected_cost_diff > 0 ? 'text-[#DC2626]' : 'text-[#15803D]'
                    }`}
                  >
                    {formatINRDiff(previewDiff.expected_cost_diff)}
                  </strong>
                </span>
              </div>

              {previewDiff.exceeds_safety_cap && (
                <span className="inline-flex items-center gap-1 font-medium text-[#DC2626]">
                  <ShieldAlert className="h-4 w-4" />
                  Exceeds food-safety cap ({editingItem.max_safe_prep})
                </span>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            {editingItem.has_override && (
              <button
                type="button"
                onClick={() => handleRevertOverride(editingItem)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD6C8] bg-white px-3.5 py-2 text-xs font-medium text-[#1C2A22] hover:bg-[#FAF8F3]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Revert to Recommended</span>
              </button>
            )}
            <button
              type="submit"
              disabled={savingOverride || Boolean(previewDiff?.exceeds_safety_cap)}
              className="rounded-lg bg-[#166534] px-4 py-2 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50"
            >
              {savingOverride ? 'Saving Override...' : 'Save Manager Override'}
            </button>
          </div>
        </form>
      )}

      {/* Preparation Plan Table */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden">
        <div className="border-b border-[#E5E0D5] px-5 py-4">
          <h2 className="text-base font-semibold text-[#1C2A22]">
            Preparation Recommendations for {targetDate}
          </h2>
          <p className="text-xs text-[#5A6B61]">
            Computed from censoring-adjusted Random Forest demand, uncertainty, unit economics, and food-safety shelf-life constraints
          </p>
        </div>

        {loading && !plan ? (
          <div className="p-8 text-center text-sm text-[#5A6B61]">Calculating MealMetrics preparation plan...</div>
        ) : !plan || plan.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#5A6B61]">
            No items matched the selected meal slot.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                  <th className="px-5 py-3">Item & Shelf-Life Rule</th>
                  <th className="px-4 py-3 text-right">Forecast (± SD)</th>
                  <th className="px-4 py-3 text-right">Fractile</th>
                  <th className="px-4 py-3 text-right">Recommended</th>
                  <th className="px-4 py-3 text-right">Final Qty</th>
                  <th className="px-4 py-3 text-right">Exp. Waste</th>
                  <th className="px-4 py-3 text-right">Exp. Lost Sales</th>
                  <th className="px-5 py-3 text-right">Manager Override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE5DA]">
                {plan.items.map((item) => (
                  <tr key={item.item_id} className="hover:bg-[#FAF8F3]">
                    <td className="px-5 py-3">
                      <div className="font-medium text-[#1C2A22]">
                        {item.item_name}{' '}
                        <span className="font-mono text-xs text-[#6B7B72]">{item.item_id}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#5A6B61]">
                        <span>{item.meal_slot}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{item.shelf_life_rule}</span>
                        <span aria-hidden="true"> · </span>
                        <span>Cap: {item.max_safe_prep}</span>
                        {item.food_safety_capped && (
                          <span className="ml-1 font-medium text-[#C2410C]">· Safety Capped</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                      {item.predicted_demand.toFixed(1)} ± {item.uncertainty_std.toFixed(1)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#5A6B61]">
                      {(item.critical_fractile * 100).toFixed(0)}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#1C2A22]">
                      {item.recommended_qty}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="font-mono tabular-nums font-semibold text-[#0F766E]">
                        {item.final_qty}
                      </div>
                      {item.has_override && (
                        <div className="font-mono text-xs text-[#5A6B61]">
                          {formatINRDiff(item.override_cost_diff)} diff
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#C2410C]">
                      {formatINR(item.expected_waste_cost)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#DC2626]">
                      {formatINR(item.expected_lost_sales_cost)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openOverride(item)}
                        className="rounded-lg border border-[#DDD6C8] px-3 py-1.5 text-xs font-medium text-[#1C2A22] hover:bg-[#FAF8F3]"
                      >
                        {item.has_override ? 'Edit Override' : 'Override'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
