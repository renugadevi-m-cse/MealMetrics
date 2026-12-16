import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../api/client';
import type { AnalyticsResponse, MenuItem } from '../../types';
import { formatINR } from '../../utils/currency';

interface AnalyticsViewProps {
  mealSlot: string;
}

type Granularity = 'daily' | 'weekly' | 'monthly' | 'item_wise';

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ mealSlot }) => {
  const [granularity, setGranularity] = useState<Granularity>('daily');
  const [selectedItem, setSelectedItem] = useState('All');
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getMenu().then((res) => setMenuItems(res.items)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    api
      .getAnalytics(mealSlot, selectedItem)
      .then((res) => setData(res))
      .finally(() => setLoading(false));
  }, [mealSlot, selectedItem]);

  const timeSeries =
    granularity === 'daily'
      ? data?.daily || []
      : granularity === 'weekly'
      ? data?.weekly || []
      : data?.monthly || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 rounded-lg bg-[#F4F0E6] p-1" role="group" aria-label="Trend granularity">
          {(
            [
              ['daily', 'Daily'],
              ['weekly', 'Weekly'],
              ['monthly', 'Monthly'],
              ['item_wise', 'Item-Wise'],
            ] as Array<[Granularity, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setGranularity(key)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                granularity === key
                  ? 'bg-white text-[#133A27] shadow-sm'
                  : 'text-[#5A6B61] hover:text-[#1C2A22]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-[#4B5E53]">
          <span>Filter Item</span>
          <select
            value={selectedItem}
            onChange={(e) => setSelectedItem(e.target.value)}
            className="rounded-lg border border-[#DDD6C8] bg-white px-3 py-1.5 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
          >
            <option value="All">All Menu Items</option>
            {menuItems.map((m) => (
              <option key={m.item_id} value={m.item_id}>
                {m.item_id} — {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading || !data ? (
        <div className="h-80 animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]" />
      ) : granularity !== 'item_wise' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-5">
            <h2 className="text-base font-semibold text-[#1C2A22]">
              {granularity.charAt(0).toUpperCase() + granularity.slice(1)} Volume & Latent Demand
            </h2>
            <p className="mb-4 text-xs text-[#5A6B61]">
              Comparison of prepared portions, observed sold portions, leftovers, and censoring-adjusted demand
            </p>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={timeSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D5" />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#5A6B61' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#5A6B61' }} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #E5E0D5', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="sold" name="Observed Sold" fill="#0F766E" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="leftover" name="Leftovers" fill="#F97316" radius={[3, 3, 0, 0]} />
                  <Line
                    type="monotone"
                    dataKey="prepared"
                    name="Prepared"
                    stroke="#133A27"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="latent_demand"
                    name="Latent Demand"
                    stroke="#15803D"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white p-5">
            <h2 className="text-base font-semibold text-[#1C2A22]">
              {granularity.charAt(0).toUpperCase() + granularity.slice(1)} Food Waste Cost (₹)
            </h2>
            <p className="mb-4 text-xs text-[#5A6B61]">
              Realized over-preparation cost valued at per-portion preparation cost
            </p>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={timeSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D5" />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#5A6B61' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#5A6B61' }} tickFormatter={(v) => `₹${v}`} />
                  <Tooltip
                    formatter={(value) => [formatINR(Number(value ?? 0)), 'Waste Cost']}
                    contentStyle={{ borderRadius: '8px', border: '1px solid #E5E0D5', fontSize: '12px' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="waste_cost"
                    name="Waste Cost (₹)"
                    stroke="#EA580C"
                    fill="#FFEDD5"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-5">
            <h2 className="text-base font-semibold text-[#1C2A22]">Item-Wise Demand & Leftover Breakdown</h2>
            <p className="mb-4 text-xs text-[#5A6B61]">
              Aggregated across the active service history, highlighting stock-out censored items
            </p>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.item_wise} margin={{ bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D5" />
                  <XAxis dataKey="item_id" tick={{ fontSize: 11, fill: '#5A6B61' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#5A6B61' }} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #E5E0D5', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="sold" name="Observed Sold" fill="#0F766E" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="latent_demand" name="Censoring-Adjusted Demand" fill="#166534" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="leftover" name="Leftovers" fill="#F97316" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                    <th className="px-5 py-3">Item</th>
                    <th className="px-4 py-3">Meal Slot</th>
                    <th className="px-4 py-3 text-right">Prepared</th>
                    <th className="px-4 py-3 text-right">Observed Sold</th>
                    <th className="px-4 py-3 text-right">Latent Demand</th>
                    <th className="px-4 py-3 text-right">Leftovers</th>
                    <th className="px-4 py-3 text-right">Sell-Out Days</th>
                    <th className="px-5 py-3 text-right">Waste Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAE5DA]">
                  {data.item_wise.map((row) => (
                    <tr key={row.item_id} className="hover:bg-[#FAF8F3]">
                      <td className="px-5 py-3 font-medium text-[#1C2A22]">
                        {row.item_name}{' '}
                        <span className="font-mono text-xs text-[#6B7B72]">{row.item_id}</span>
                      </td>
                      <td className="px-4 py-3 text-[#4B5E53]">{row.meal_slot}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">{row.prepared}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">{row.sold}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F766E]">
                        {row.latent_demand.toFixed(1)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">{row.leftover}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#DC2626]">
                        {row.censored_days}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums font-medium text-[#C2410C]">
                        {formatINR(row.waste_cost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
