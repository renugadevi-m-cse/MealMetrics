import React, { useEffect, useState } from 'react';
import { Ban, Pencil, Plus, RotateCcw } from 'lucide-react';
import { api } from '../../api/client';
import type { CanteenEvent } from '../../types';

interface EventsViewProps {
  targetDate: string;
  onDataChanged: () => void;
}

export const EventsView: React.FC<EventsViewProps> = ({ targetDate, onDataChanged }) => {
  const [events, setEvents] = useState<CanteenEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    title: '',
    event_date: targetDate,
    meal_slot: 'Lunch',
    event_type: 'Conference',
    expected_attendance: '150',
    demand_multiplier: '1.35',
    notes: '',
  });

  const loadEvents = async () => {
    setLoading(true);
    try {
      const res = await api.getEvents();
      setEvents(res.events);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      title: '',
      event_date: targetDate,
      meal_slot: 'Lunch',
      event_type: 'Conference',
      expected_attendance: '150',
      demand_multiplier: '1.35',
      notes: '',
    });
    setShowForm(true);
  };

  const openEdit = (ev: CanteenEvent) => {
    setEditingId(ev.id);
    setForm({
      title: ev.title,
      event_date: ev.event_date,
      meal_slot: ev.meal_slot,
      event_type: ev.event_type,
      expected_attendance: String(ev.expected_attendance),
      demand_multiplier: String(ev.demand_multiplier),
      notes: ev.notes || '',
    });
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const payload = {
        title: form.title.trim(),
        event_date: form.event_date,
        meal_slot: form.meal_slot,
        event_type: form.event_type,
        expected_attendance: Number(form.expected_attendance),
        demand_multiplier: Number(form.demand_multiplier),
        notes: form.notes.trim(),
      };
      if (editingId) {
        await api.updateEvent(editingId, payload);
      } else {
        await api.createEvent(payload);
      }
      setShowForm(false);
      await loadEvents();
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleCancelEvent = async (ev: CanteenEvent) => {
    try {
      await api.cancelEvent(ev.id);
      await loadEvents();
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleReplanEvent = async (ev: CanteenEvent) => {
    try {
      await api.updateEvent(ev.id, { status: 'planned' });
      await loadEvents();
      onDataChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[#1C2A22]">
            Campus & Canteen Event Schedule
          </h2>
          <p className="text-xs text-[#5A6B61]">
            Adding, editing, or cancelling planned events immediately updates ML demand forecasts and preparation quantities.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-[#166534] px-4 py-2 text-xs font-semibold text-white hover:bg-[#14532D] whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          <span>Add Planned Event</span>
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
              {editingId ? 'Edit Scheduled Event' : 'Schedule New Event'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-[#5A6B61] hover:text-[#1C2A22]"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-xs font-medium text-[#33463B] sm:col-span-2">
              Event Title
              <input
                type="text"
                required
                placeholder="AI & Robotics Colloquium"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Event Date
              <input
                type="date"
                required
                value={form.event_date}
                onChange={(e) => setForm({ ...form, event_date: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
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
              Event Type
              <select
                value={form.event_type}
                onChange={(e) => setForm({ ...form, event_type: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              >
                <option value="Conference">Conference</option>
                <option value="Campus Fair">Campus Fair</option>
                <option value="Sports Day">Sports Day</option>
                <option value="Workshop">Workshop</option>
                <option value="Holiday Special">Holiday Special</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Expected Attendance
              <input
                type="number"
                min="0"
                required
                value={form.expected_attendance}
                onChange={(e) => setForm({ ...form, expected_attendance: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B]">
              Demand Multiplier (0.5x – 3.0x)
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="3.0"
                required
                value={form.demand_multiplier}
                onChange={(e) => setForm({ ...form, demand_multiplier: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 font-mono text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#33463B] sm:col-span-2">
              Notes
              <input
                type="text"
                placeholder="Optional operational details"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#DDD6C8] bg-white px-3 py-2 text-xs text-[#1C2A22] focus:border-[#0F766E] focus:outline-none"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-[#DDD6C8] bg-white px-4 py-2 text-xs font-medium text-[#1C2A22] hover:bg-[#FAF8F3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#115E59]"
            >
              {editingId ? 'Update Event' : 'Save Event'}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-[#5A6B61]">Loading MealMetrics events...</div>
        ) : events.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#5A6B61]">No events scheduled.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E0D5] bg-[#F4F0E6] text-xs font-medium text-[#4B5E53]">
                  <th className="px-5 py-3">Event</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Slot & Type</th>
                  <th className="px-4 py-3 text-right">Attendance</th>
                  <th className="px-4 py-3 text-right">Demand Uplift</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE5DA]">
                {events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#FAF8F3]">
                    <td className="px-5 py-3">
                      <div className="font-medium text-[#1C2A22]">{ev.title}</div>
                      {ev.notes && <div className="text-xs text-[#5A6B61]">{ev.notes}</div>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-[#33463B]">
                      {ev.event_date}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#4B5E53]">
                      <span>{ev.meal_slot}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{ev.event_type}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#33463B]">
                      {ev.expected_attendance}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F766E]">
                      {ev.demand_multiplier.toFixed(2)}x
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">
                      {ev.status === 'planned' ? (
                        <span className="text-[#15803D]">Planned (Active)</span>
                      ) : ev.status === 'cancelled' ? (
                        <span className="text-[#DC2626]">Cancelled</span>
                      ) : (
                        <span className="text-[#5A6B61]">Completed</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(ev)}
                          className="rounded-md border border-[#DDD6C8] px-2.5 py-1 text-xs font-medium text-[#1C2A22] hover:bg-[#FAF8F3]"
                        >
                          <Pencil className="inline mr-1 h-3 w-3" />
                          Edit
                        </button>
                        {ev.status === 'planned' ? (
                          <button
                            type="button"
                            onClick={() => handleCancelEvent(ev)}
                            className="rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-[#DC2626] hover:bg-red-50"
                          >
                            <Ban className="inline mr-1 h-3 w-3" />
                            Cancel Event
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleReplanEvent(ev)}
                            className="rounded-md border border-[#DDD6C8] px-2.5 py-1 text-xs font-medium text-[#1C2A22] hover:bg-[#FAF8F3]"
                          >
                            <RotateCcw className="inline mr-1 h-3 w-3" />
                            Restore
                          </button>
                        )}
                      </div>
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
