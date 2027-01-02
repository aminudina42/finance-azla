import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeFuelHistory, calculateMonthlyFuelStats, fuelHistoryAverage, previewFuelEfficiency,
} from "../lib/vehicle-utils.ts";

function fill(km, liters, full = false, missed = false) {
  return {
    id: String(km), odometer_km: km, fuel_liters: liters, total_cost: liters * 10000,
    log_date: km < 350 ? "2026-11-30" : "2026-12-02", created_at: String(km),
    is_full_tank: full, missed_fill: missed,
  };
}

const logs = [fill(0, 30, true), fill(100, 5), fill(200, 10), fill(350, 5), fill(500, 20, true)];
const stats = (rows) => calculateMonthlyFuelStats(rows, "2026-12-01");

test("Penuh ke penuh lintas bulan, urutan terbalik, POS sesuai periode", () => {
  const s = stats([...logs].reverse());
  assert.equal(s.averageKmL, 12.5);
  assert.equal(s.source, "Terukur");
  assert.equal(s.totalFills, 2);
  assert.equal(s.totalLiters, 25);
  assert.equal(s.totalCost, 250000);
  assert.equal(s.costPerKm, 800);
  assert.equal(s.pending.liters, 0);
});

test("Pratinjau hanya untuk penutup siklus yang lengkap", () => {
  const prior = logs.slice(0, -1);
  assert.equal(previewFuelEfficiency(prior, 500, 20, true, false), 12.5);
  assert.equal(previewFuelEfficiency(prior, 500, 20, false, false), null);
  assert.equal(previewFuelEfficiency(prior, 500, 20, true, true), null);
  assert.equal(previewFuelEfficiency(prior, 350, 20, true, false), null);
  assert.equal(stats(prior).pending.liters, 20);
});

test("Wisata dan ringkasan menimbang siklus dengan liter, mengabaikan siklus terbuka", () => {
  const rows = [...logs, fill(700, 10, true), fill(730, 8)];
  assert.equal(stats(rows).averageKmL, 14);
  assert.deepEqual(fuelHistoryAverage(rows), { avgEfficiency: 14, source: "Terukur" });
  const next = calculateMonthlyFuelStats(rows, "2027-01-01");
  assert.equal(next.averageKmL, 20);
  assert.equal(next.source, "Terukur terakhir");
  assert.equal(next.totalCost, 0);
  assert.equal(next.pending.distance, 30);
});

test("Ubah status, hapus, dan mulai ulang setelah catatan terlewat", () => {
  assert.equal(stats([fill(0, 30, null), ...logs.slice(1)]).averageKmL, null);
  assert.equal(stats(logs.filter(l => l.odometer_km !== 200)).averageKmL, 16.7);
  assert.equal(stats([...logs.slice(0, 2), fill(200, 10, false, true), ...logs.slice(3)]).averageKmL, null);
  const reset = [...logs.slice(0, -1), fill(500, 20, true, true), fill(600, 5, true)];
  assert.equal(stats(reset).averageKmL, 20);
  assert.equal(analyzeFuelHistory(reset).cycles.length, 1);
});

test("Riwayat lama hanya menghasilkan estimasi setelah lima interval", () => {
  const rows = Array.from({ length: 6 }, (_, i) => fill(i * 100, i ? 10 : 20, null));
  assert.equal(stats(rows.slice(1)).averageKmL, null);
  assert.equal(stats(rows).source, "Estimasi");
  assert.equal(stats(rows).averageKmL, 10);
  assert.equal(stats([...rows, fill(610, 10, false, true)]).averageKmL, null);
  assert.equal(stats([]).averageKmL, null);
});
