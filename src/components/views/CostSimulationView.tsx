import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../api/client';
import type { PlannerResponse } from '../../types';
import { formatINR } from '../../utils/currency';

interface CostSimulationViewProps {
  targetDate: string;
  mealSlot: string;
  refreshKey: number;
}

export const CostSimulationView: React.FC<CostSimulationViewProps> = ({
  targetDate,
  mealSlot,
  refreshKey,
}) => {
  const [sim, setSim] = useState<PlannerResponse | null>(null);
  const [penalty, setPenalty] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  const loadSim = (penaltyVal?: number) => {
    setLoading(true);
    api
      .getSimulation(targetDate, mealSlot, penaltyVal)
      .then((res) => {
        setSim(res);
        if (penaltyVal === undefined) {
          setPenalty(res.shortage_penalty);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadSim(penalty);
  }, [targetDate, mealSlot, refreshKey]);

  const handlePenaltySlide = (val: number) => {
    setPenalty(val);
    loadSim(val);
  };

  if (loading && !sim) {
    return <div className="h-80 animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]" />;
  }

  if (!sim || !sim.ready) {
    return (
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-6 text-sm text-[#4B5E53]">
        No simulation data available.
      </div>
    );
  }

  const lowestCostPolicy = [...sim.policies].sort(
    (a, b) => a.expected_total_cost - b.expected_total_cost
  )[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5E0D5] bg-white p-5">
        <div>
          <h2 className="text-base font-semibold text-[#1C2A22]">
            Policy Cost Simulation ({sim.target_date})
          </h2>
          <p className="text-xs text-[#5A6B61]">
            Analytical expected cost integration over calibrated demand distributions for three preparation policies
          </p>
        </div>

        <label className="flex items-center gap-3 text-xs font-medium text-[#33463B]">
          <span>Simulated Shortage Penalty:</span>
          <input
            type="range"
            min="0"
            max="150"
            step="5"
            value={Math.min(150, penalty ?? sim.shortage_penalty)}
            onChange={(e) => handlePenaltySlide(Number(e.target.value))}
            className="w-36 accent-[#0F766E]"
          />
          <span className="font-mono font-semibold text-[#1C2A22]">
            {formatINR(penalty ?? sim.shortage_penalty)}/unit
          </span>
        </label>
      </div>

      {/* Three Policy Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {sim.policies.map((p) => {
          const isLowest = p.key === lowestCostPolicy?.key;
          return (
            <div
              key={p.key}
              className={`rounded-xl border p-5 ${
                isLowest
                  ? 'border-[#0F766E] bg-teal-50/45'
                  : 'border-[#E5E0D5] bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#1C2A22]">{p.policy}</h3>
                {isLowest && (
                  <span className="text-xs font-semibold text-[#0F766E]">Lowest Expected Cost</span>
                )}
              </div>
              <p className="mt-1 text-xs text-[#5A6B61]">{p.description}</p>

              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#E5E0D5] pt-4 text-xs">
                <div>
                  <div className="text-[#5A6B61]">Total Prep Qty</div>
                  <div className="font-mono text-base font-semibold tabular-nums text-[#1C2A22]">
                    {p.total_prep_qty}
                  </div>
                </div>
                <div>
                  <div className="text-[#5A6B61]">Expected Total Cost</div>
                  <div className="font-mono text-base font-semibold tabular-nums text-[#133A27]">
                    {formatINR(p.expected_total_cost)}
                  </div>
                </div>
                <div>
                  <div className="text-[#5A6B61]">Expected Waste Cost</div>
                  <div className="font-mono font-medium tabular-nums text-[#C2410C]">
                    {formatINR(p.expected_waste_cost)} ({p.expected_leftover.toFixed(1)} u)
                  </div>
                </div>
                <div>
                  <div className="text-[#5A6B61]">Expected Lost Sales</div>
                  <div className="font-mono font-medium tabular-nums text-[#DC2626]">
                    {formatINR(p.expected_lost_sales_cost)} ({p.expected_unmet.toFixed(1)} u)
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Stacked Cost Chart */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5">
        <h2 className="text-base font-semibold text-[#1C2A22]">
          Expected Waste vs. Lost-Sales Cost by Policy
        </h2>
        <p className="mb-4 text-xs text-[#5A6B61]">
          Direct cost comparison under identical demand uncertainty and food-safety shelf-life constraints
        </p>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={sim.policies}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D5" />
              <XAxis dataKey="policy" tick={{ fontSize: 12, fill: '#4B5E53' }} />
              <YAxis tick={{ fontSize: 11, fill: '#5A6B61' }} tickFormatter={(v) => `₹${v}`} />
              <Tooltip
                formatter={(v) => formatINR(Number(v ?? 0))}
                contentStyle={{ borderRadius: '8px', border: '1px solid #E5E0D5', fontSize: '12px' }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar
                dataKey="expected_waste_cost"
                name="Expected Waste Cost (₹)"
                stackId="cost"
                fill="#F97316"
              />
              <Bar
                dataKey="expected_lost_sales_cost"
                name="Expected Lost-Sales Cost (₹)"
                stackId="cost"
                fill="#DC2626"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Item-Level Policy Quantities */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden">
        <div className="border-b border-[#E5E0D5] px-5 py-4">
          <h2 className="text-base font-semibold text-[#1C2A22]">
            Item-Level Preparation Quantity Comparison
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                <th className="px-5 py-3">Item</th>
                <th className="px-4 py-3 text-right">Predicted Demand</th>
                <th className="px-4 py-3 text-right">Hist. Avg Baseline</th>
                <th className="px-4 py-3 text-right">ML Forecast Qty</th>
                <th className="px-4 py-3 text-right">Safety-Adjusted Qty</th>
                <th className="px-5 py-3 text-right">Safety Policy Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAE5DA]">
              {sim.items.map((item) => (
                <tr key={item.item_id} className="hover:bg-[#FAF8F3]">
                  <td className="px-5 py-3 font-medium text-[#1C2A22]">
                    {item.item_name}{' '}
                    <span className="font-mono text-xs text-[#6B7B72]">{item.item_id}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                    {item.predicted_demand.toFixed(1)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#5A6B61]">
                    {item.historical_baseline_qty}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                    {item.ml_forecast_qty}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F766E]">
                    {item.recommended_qty}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-[#1C2A22]">
                    {formatINR(item.recommended_expected_total_cost)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
