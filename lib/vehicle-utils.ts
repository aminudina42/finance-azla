
import type { VehicleFuelLog } from "@/lib/types";

export const PERTALITE_PRICE_PER_LITER = 10000;
export const FUEL_TYPES = ["Pertalite", "Pertamax", "Pertamax Turbo", "BP 92", "Lainnya"] as const;

export interface MonthlyFuelStats {
  totalFills: number;
  totalCost: number;
  totalLiters: number;
  totalDistanceKm: number;
  averageKmL: number | null;
  costPerKm: number | null;
  source: "Terukur" | "Terukur terakhir" | "Estimasi" | null;
  lastMeasuredDate: string | null;
  pending: FuelTotals | null;
}

/**
 * Format fuel consumption efficiency: e.g. "35 km/l" or "35.2 km/l"
 */
export function formatFuelEfficiency(kmL?: number | null): string {
  if (kmL === null || kmL === undefined || isNaN(kmL) || kmL <= 0) {
    return "— km/l";
  }
  const formatted = kmL % 1 === 0 ? kmL.toFixed(0) : kmL.toFixed(1);
  return `${formatted} km/l`;
}

interface FuelTotals {
  distance: number;
  liters: number;
  cost: number;
  fills: number;
}

interface FuelCycle extends FuelTotals {
  date: string;
  id: string;
}

function emptyTotals(): FuelTotals {
  return { distance: 0, liters: 0, cost: 0, fills: 0 };
}

function efficiency(totals: FuelTotals) {
  return totals.distance > 0 && totals.liters > 0
    ? Math.round(10 * totals.distance / totals.liters) / 10
    : null;
}

// Always process the whole vehicle history before filtering by closing date.
export function analyzeFuelHistory(logs: VehicleFuelLog[]) {
  const cycles: FuelCycle[] = [];
  let pending: FuelTotals | null = null;
  let estimate = emptyTotals();
  let previous: number | null = null;
  const sorted = [...logs].sort((a, b) =>
    a.odometer_km - b.odometer_km || a.log_date.localeCompare(b.log_date)
    || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
  );

  for (const log of sorted) {
    const distance = previous === null ? 0 : log.odometer_km - previous;
    previous = log.odometer_km;
    if (log.missed_fill || distance <= 0 || !(log.fuel_liters > 0)) {
      pending = null;
      estimate = emptyTotals();
    } else {
      for (const totals of [estimate, pending]) {
        if (!totals) continue;
        totals.distance += distance;
        totals.liters += Number(log.fuel_liters);
        totals.cost += Number(log.total_cost);
        totals.fills++;
      }
    }

    // A full tank closes one cycle and starts the next with zero liters.
    if (log.is_full_tank) {
      if (pending) cycles.push({ ...pending, date: log.log_date, id: log.id });
      pending = emptyTotals();
    }
  }
  return {
    cycles, pending, previous,
    estimateKmL: estimate.fills >= 5 ? efficiency(estimate) : null,
  };
}

export function previewFuelEfficiency(
  logs: VehicleFuelLog[], odometer: number, liters: number, full: boolean | null, missed: boolean
) {
  if (!full || missed || !(liters > 0)) return null;
  const { pending, previous } = analyzeFuelHistory(logs);
  if (!pending || previous === null || odometer <= previous) return null;
  return efficiency({
    ...pending,
    distance: pending.distance + odometer - previous,
    liters: pending.liters + liters,
  });
}

export function fuelHistoryAverage(logs: VehicleFuelLog[]) {
  const { cycles, estimateKmL } = analyzeFuelHistory(logs);
  if (!cycles.length) return { avgEfficiency: estimateKmL, source: estimateKmL ? "Estimasi" : null };
  return { avgEfficiency: efficiency(sumCycles(cycles)), source: "Terukur" };
}

function sumCycles(cycles: FuelCycle[]) {
  return cycles.reduce((sum, cycle) => ({
    distance: sum.distance + cycle.distance,
    liters: sum.liters + cycle.liters,
    cost: sum.cost + cycle.cost,
    fills: sum.fills + cycle.fills,
  }), emptyTotals());
}

export function calculateMonthlyFuelStats(
  logs: VehicleFuelLog[],
  cycleStartDateStr?: string | null
): MonthlyFuelStats {
  const now = new Date();
  const month = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  const inPeriod = (date: string) => cycleStartDateStr
    ? date >= cycleStartDateStr : date.startsWith(month);
  const purchases = logs.filter(log => inPeriod(log.log_date));
  const { cycles, pending, estimateKmL } = analyzeFuelHistory(logs);
  const last = cycles.at(-1);
  const measured = cycles.filter(cycle => inPeriod(cycle.date));
  const totals = sumCycles(measured);

  return {
    totalFills: purchases.length,
    totalCost: purchases.reduce((sum, l) => sum + Number(l.total_cost), 0),
    totalLiters: Math.round(purchases.reduce((sum, l) => sum + Number(l.fuel_liters), 0) * 10) / 10,
    totalDistanceKm: purchases.reduce((sum, l) => sum + Number(l.distance_km || 0), 0),
    averageKmL: measured.length ? efficiency(totals) : last ? efficiency(last) : estimateKmL,
    source: measured.length ? "Terukur" : last ? "Terukur terakhir" : estimateKmL ? "Estimasi" : null,
    costPerKm: totals.distance > 0 ? Math.round(totals.cost / totals.distance) : null,
    lastMeasuredDate: last?.date ?? null,
    pending,
  };
}

/**
 * Helper utilities for Vehicle Management (Catat Keluarga)
 */

export type TaxStatus = "Belum Bayar" | "Terlambat" | "Lunas" | "Data Belum Lengkap";
export type ServiceStatus = "Aman" | "Perlu Servis" | "Belum Ada Riwayat";

/**
 * Format number to Indonesian Rupiah representation: "Rp 1.200.000"
 */
export function formatRp(n: number): string {
  if (isNaN(n) || n === null || n === undefined) return "Rp 0";
  const prefix = n < 0 ? "-Rp " : "Rp ";
  return prefix + Math.abs(Math.round(n)).toLocaleString("id-ID");
}

/**
 * Format YYYY-MM-DD or ISO string to Indonesian date: "22 Okt 2026"
 */
export function formatDateIndo(dateStr?: string | null): string {
  if (!dateStr) return "—";
  try {
    // Parse date parts directly to avoid timezone shift on plain YYYY-MM-DD
    const parts = dateStr.split("T")[0].split("-");
    if (parts.length === 3) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      const d = new Date(year, month, day);
      return d.toLocaleDateString("id-ID", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }
    const d = new Date(dateStr);
    return isNaN(d.getTime())
      ? "—"
      : d.toLocaleDateString("id-ID", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });
  } catch {
    return dateStr;
  }
}

/**
 * Convert ISO "YYYY-MM-DD" to "DD/MM/YYYY"
 */
export function formatISOToDDMMYYYY(iso?: string | null): string {
  if (!iso) return "";
  const parts = iso.split("T")[0].split("-");
  if (parts.length === 3) {
    const [y, m, d] = parts;
    return `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
  }
  return "";
}

/**
 * Convert "DD/MM/YYYY" or "DDMMYYYY" to ISO "YYYY-MM-DD"
 */
export function parseDDMMYYYYToISO(dmy?: string | null): string | null {
  if (!dmy) return null;
  const clean = dmy.replace(/\D/g, "");
  if (clean.length !== 8) return null;

  const d = parseInt(clean.slice(0, 2), 10);
  const m = parseInt(clean.slice(2, 4), 10);
  const y = parseInt(clean.slice(4, 8), 10);

  if (m < 1 || m > 12) return null;
  if (d < 1 || d > 31) return null;
  if (y < 1900 || y > 2100) return null;

  const daysInMonth = new Date(y, m, 0).getDate();
  if (d > daysInMonth) return null;

  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Format date for display as "DD/MM/YYYY": e.g. "22/10/2026"
 */
export function formatDateDDMMYYYY(dateStr?: string | null): string {
  if (!dateStr) return "—";
  return formatISOToDDMMYYYY(dateStr) || "—";
}

/**
 * Normalizes vehicle license plate: trims spaces, uppercase, removes multi-space
 */
export function normalizePlateNumber(plate: string): string {
  return plate
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
}

/**
 * Calculates Tax Status based on next_tax_due_date and today's date
 */
export function calculateTaxStatus(nextDueDateStr?: string | null): TaxStatus {
  if (!nextDueDateStr) return "Data Belum Lengkap";

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const parts = nextDueDateStr.split("T")[0].split("-");
  if (parts.length !== 3) return "Data Belum Lengkap";

  const dueDate = new Date(
    parseInt(parts[0], 10),
    parseInt(parts[1], 10) - 1,
    parseInt(parts[2], 10)
  );
  dueDate.setHours(0, 0, 0, 0);

  if (isNaN(dueDate.getTime())) return "Data Belum Lengkap";

  const diffTime = dueDate.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return "Terlambat";
  }

  if (diffDays <= 30) {
    return "Belum Bayar";
  }

  return "Lunas";
}

/**
 * Calculates Service Status based on last_service_date, interval (1 or 2 months), and today's date
 */
export function calculateServiceStatus(
  lastServiceDateStr?: string | null,
  intervalMonths: number = 1
): ServiceStatus {
  if (!lastServiceDateStr) return "Belum Ada Riwayat";

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const parts = lastServiceDateStr.split("T")[0].split("-");
  if (parts.length !== 3) return "Belum Ada Riwayat";

  const serviceDate = new Date(
    parseInt(parts[0], 10),
    parseInt(parts[1], 10) - 1,
    parseInt(parts[2], 10)
  );
  serviceDate.setHours(0, 0, 0, 0);

  if (isNaN(serviceDate.getTime())) return "Belum Ada Riwayat";

  // Calculate threshold date: serviceDate + intervalMonths
  const thresholdDate = new Date(serviceDate);
  thresholdDate.setMonth(thresholdDate.getMonth() + intervalMonths);

  if (today.getTime() >= thresholdDate.getTime()) {
    return "Perlu Servis";
  }

  return "Aman";
}

/**
 * Calculates days remaining until tax due date. Negative means overdue.
 */
export function getDaysUntilTaxDue(nextDueDateStr?: string | null): number | null {
  if (!nextDueDateStr) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const parts = nextDueDateStr.split("T")[0].split("-");
  if (parts.length !== 3) return null;

  const dueDate = new Date(
    parseInt(parts[0], 10),
    parseInt(parts[1], 10) - 1,
    parseInt(parts[2], 10)
  );
  dueDate.setHours(0, 0, 0, 0);

  const diffTime = dueDate.getTime() - today.getTime();
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}
