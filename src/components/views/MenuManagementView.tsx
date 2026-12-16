import React, { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import type { MenuItem } from '../../types';
import { formatINR } from '../../utils/currency';

interface MenuManagementViewProps {
  onDataChanged: () => void;
}

const EMPTY_FORM = {
  item_id: '',
  name: '',
  category: 'Main',
  meal_slot: 'Lunch',
  selling_price: '85.00',
  prep_cost: '28.00',
  default_shortage_penalty: '20.00',
  shelf_life_hours: '4.0',
  storage_type: 'Hot Hold',
  allow_carryover: false,
  max_safe_prep: '160',
};

export const MenuManagementView: React.FC<MenuManagementViewProps> = ({ onDataChanged }) => {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const loadMenu = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getMenu();
      setItems(res.items);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMenu();
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
    setError(null);
  };

  const openEdit = (item: MenuItem) => {
    setEditingId(item.item_id);
    setForm({
      item_id: item.item_id,
      name: item.name,
      category: item.category,
      meal_slot: item.meal_slot,
      selling_price: String(item.selling_price),
      prep_cost: String(item.prep_cost),
      default_shortage_penalty: String(item.default_shortage_penalty),
      shelf_life_hours: String(item.shelf_life_hours),
      storage_type: item.storage_type,
      allow_carryover: Boolean(item.allow_carryover),
      max_safe_prep: String(item.max_safe_prep),
    });
    setShowForm(true);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const shelfLife = Number(form.shelf_life_hours);
      const payload = {
        item_id: form.item_id.trim().toUpperCase(),
        name: form.name.trim(),
        category: form.category,
        meal_slot: form.meal_slot,
        selling_price: Number(form.selling_price),
        prep_cost: Number(form.prep_cost),
        default_shortage_penalty: Number(form.default_shortage_penalty),
        shelf_life_hours: shelfLife,
        storage_type: form.storage_type,
        allow_carryover: shelfLife > 4.0 && form.allow_carryover ? 1 : 0,
        max_safe_prep: Number(form.max_safe_prep),
      };

      if (editingId) {
        await api.updateMenuItem(editingId, payload);
      } else {
        await api.createMenuItem(payload);
      }
      setShowForm(false);
      await loadMenu();
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (itemId: string) => {
    try {
      await api.deleteMenuItem(itemId);
      setConfirmDeleteId(null);
      await loadMenu();
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const shelfHoursNum = Number(form.shelf_life_hours) || 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[#1C2A22]">
            Menu Catalog & Food Safety Specifications
          </h2>
          <p className="text-xs text-[#5A6B61]">
            Configure selling price, preparation cost, holding capacity, and shelf-life limits for each canteen item.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-[#166534] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#14532D] whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          <span>Add Food Item</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-[#E5E0D5] bg-[#F4F0E6]/70 p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-[#E5E0D5] pb-3">
            <h3 className="text-sm font-semibold text-[#1C2A22]">
              {editingId ? `Edit Item ${editingId}` : 'Add New Menu Item'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-[#5A6B61] hover:text-[#1C2A22]"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs font-medium text-[#33463B]">
              Item ID
              <input
                type="text"
                required
                disabled={Boolean(editingId)}
                placeholder="ITEM-109"
                value={form.item_id}
                onChange={(e) => setForm({ ...form, item_id: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none disabled:bg-[#EDE8DC]"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B] sm:col-span-2">
              Dish Name
              <input
                type="text"
                required
                placeholder="Roasted Herb Tofu Bowl"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Category
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              >
                <option value="Main">Main</option>
                <option value="Bowl">Bowl</option>
                <option value="Breakfast">Breakfast</option>
                <option value="Side">Side</option>
                <option value="Beverage">Beverage</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Meal Slot
              <select
                value={form.meal_slot}
                onChange={(e) => setForm({ ...form, meal_slot: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              >
                <option value="Breakfast">Breakfast</option>
                <option value="Lunch">Lunch</option>
                <option value="Dinner">Dinner</option>
                <option value="All">All</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Selling Price (₹)
              <input
                type="number"
                step="0.50"
                min="1"
                required
                value={form.selling_price}
                onChange={(e) => setForm({ ...form, selling_price: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Prep Cost (₹)
              <input
                type="number"
                step="0.50"
                min="0"
                required
                value={form.prep_cost}
                onChange={(e) => setForm({ ...form, prep_cost: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Shelf Life (Hours)
              <input
                type="number"
                step="0.5"
                min="0.5"
                required
                value={form.shelf_life_hours}
                onChange={(e) => setForm({ ...form, shelf_life_hours: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Storage Mode
              <select
                value={form.storage_type}
                onChange={(e) => setForm({ ...form, storage_type: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              >
                <option value="Hot Hold">Hot Hold</option>
                <option value="Chilled">Chilled</option>
                <option value="Ambient">Ambient</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Max Safe Prep Capacity
              <input
                type="number"
                min="1"
                required
                value={form.max_safe_prep}
                onChange={(e) => setForm({ ...form, max_safe_prep: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <div className="flex items-end pb-1 sm:col-span-2">
              <label className="flex items-center gap-2 text-xs text-[#33463B]">
                <input
                  type="checkbox"
                  disabled={shelfHoursNum <= 4}
                  checked={shelfHoursNum > 4 && form.allow_carryover}
                  onChange={(e) => setForm({ ...form, allow_carryover: e.target.checked })}
                  className="h-4 w-4 rounded border-[#DDD6C8] accent-[#0F766E]"
                />
                <span>
                  Allow next-service chilled carryover{' '}
                  {shelfHoursNum <= 4 && '(Disabled: shelf life <= 4.0h requires same-service disposal)'}
                </span>
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-[#DDD6C8] bg-white px-4 py-2 text-xs font-medium text-[#1C2A22] hover:bg-[#FAF8F3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#115E59] disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingId ? 'Update Menu Item' : 'Save Menu Item'}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-[#5A6B61]">Loading MealMetrics menu catalog...</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#5A6B61]">
            No menu items defined. Click "Add Food Item" to create your first menu entry.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                  <th className="px-5 py-3">Item</th>
                  <th className="px-4 py-3">Slot & Category</th>
                  <th className="px-4 py-3 text-right">Sell Price</th>
                  <th className="px-4 py-3 text-right">Prep Cost</th>
                  <th className="px-4 py-3 text-right">Margin</th>
                  <th className="px-4 py-3 text-right">Shelf Life</th>
                  <th className="px-4 py-3">Safety Policy</th>
                  <th className="px-4 py-3 text-right">Max Safe Qty</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE5DA]">
                {items.map((item) => {
                  const margin = item.selling_price - item.prep_cost;
                  return (
                    <tr key={item.item_id} className="hover:bg-[#FAF8F3]">
                      <td className="px-5 py-3">
                        <div className="font-medium text-[#1C2A22]">{item.name}</div>
                        <div className="font-mono text-xs text-[#6B7B72]">{item.item_id}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4B5E53]">
                        <span>{item.meal_slot}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{item.category}</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#1C2A22]">
                        {formatINR(item.selling_price)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                        {formatINR(item.prep_cost)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-[#15803D]">
                        {formatINR(margin)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                        {item.shelf_life_hours}h
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4B5E53]">
                        <span>{item.storage_type}</span>
                        <span aria-hidden="true"> · </span>
                        <span className={item.allow_carryover ? 'text-[#0F766E] font-medium' : 'text-[#C2410C]'}>
                          {item.allow_carryover ? 'Carryover OK' : 'Discard EOD'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                        {item.max_safe_prep}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        {confirmDeleteId === item.item_id ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDelete(item.item_id)}
                              className="rounded px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded px-2 py-1 text-xs text-[#5A6B61] hover:bg-[#F4F0E6]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              className="rounded-md p-1.5 text-[#5A6B61] hover:bg-[#F4F0E6] hover:text-[#133A27]"
                              aria-label={`Edit ${item.name}`}
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.item_id)}
                              className="rounded-md p-1.5 text-[#5A6B61] hover:bg-red-50 hover:text-red-700"
                              aria-label={`Delete ${item.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
