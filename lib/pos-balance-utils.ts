import type { Cycle, CyclePosHistory, Pos, Transaction } from "./types";

export function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Mendeteksi timestamp hasil konversi DATE-only (misal `p_log_date::TIMESTAMPTZ` di Postgres
 * atau `new Date("YYYY-MM-DD").toISOString()` yang menghasilkan tepat 00:00:00.000Z).
 * Transaksi seperti ini tidak memiliki jam aktual, hanya tanggal.
 */
export function isDateOnlyIsoTimestamp(iso: string): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return false;
  return (
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0
  );
}

/**
 * Menentukan batas waktu mulai (epoch ms) yang akurat untuk sebuah siklus.
 * Jika siklus dibuat pada hari yang sama dengan `start_date` dan ada siklus sebelumnya,
 * gunakan `created_at` agar transaksi di hari gajian SEBELUM user menekan "Mulai Siklus Baru"
 * tetap masuk ke siklus lama dan tidak bocor ke siklus baru.
 */
export function getCycleStartMs(cycle: Cycle, cycleIdx: number, allCycles: Cycle[]): number {
  const startOfDayMs = new Date(`${cycle.start_date}T00:00:00`).getTime();
  const hasOlderCycle = cycleIdx >= 0 && cycleIdx < allCycles.length - 1;

  if (hasOlderCycle && cycle.created_at) {
    const created = new Date(cycle.created_at);
    if (!isNaN(created.getTime()) && formatLocalDate(created) === cycle.start_date) {
      return created.getTime();
    }
  }

  return startOfDayMs;
}

/**
 * Memastikan setiap transaksi masuk ke TEPAT SATU siklus tanpa overlap maupun celah (gap),
 * termasuk saat user memulai siklus baru lebih awal/terlambat atau di tengah hari gajian.
 */
export function isTransactionInCycle(
  tx: Transaction,
  cycle: Cycle,
  allCycles: Cycle[]
): boolean {
  const txWithCycleId = tx as Transaction & { cycle_id?: string | null };
  if (txWithCycleId.cycle_id) {
    return txWithCycleId.cycle_id === cycle.id;
  }

  const idx = allCycles.findIndex((c) => c.id === cycle.id);
  const effectiveIdx = idx === -1 ? 0 : idx;
  const isLatestCycle = effectiveIdx === 0;
  const newerCycle = effectiveIdx > 0 ? allCycles[effectiveIdx - 1] : null;

  const txDate = new Date(tx.created_at);
  const txMs = txDate.getTime();
  if (isNaN(txMs)) return false;

  const isDateOnly = isDateOnlyIsoTimestamp(tx.created_at);

  if (isDateOnly) {
    const txDateStr = tx.created_at.slice(0, 10);
    if (txDateStr < cycle.start_date) return false;

    if (!isLatestCycle) {
      if (newerCycle) {
        if (newerCycle.start_date === cycle.start_date) {
          const newerStartMs = getCycleStartMs(newerCycle, effectiveIdx - 1, allCycles);
          return txMs < newerStartMs;
        }
        return txDateStr < newerCycle.start_date;
      }
      return txDateStr <= cycle.end_date;
    }

    return true;
  }

  const cycleStartMs = getCycleStartMs(cycle, effectiveIdx, allCycles);
  if (txMs < cycleStartMs) return false;

  if (!isLatestCycle) {
    if (newerCycle) {
      const newerStartMs = getCycleStartMs(newerCycle, effectiveIdx - 1, allCycles);
      return txMs < newerStartMs;
    }
    const endOfDayMs = new Date(`${cycle.end_date}T23:59:59.999`).getTime();
    return txMs <= endOfDayMs;
  }

  return true;
}

export function filterTransactionsByCycle(
  transactions: Transaction[],
  cycle: Cycle | undefined,
  allCycles: Cycle[]
): Transaction[] {
  if (!cycle) return [];
  return transactions.filter((tx) => isTransactionInCycle(tx, cycle, allCycles));
}

/**
 * Nominal pengeluaran yang ditalangi oleh Pinjam Saku (tidak memotong saldo Pos).
 */
export function getTransactionSakuCoverage(
  tx: Pick<Transaction, "type" | "amount" | "saku_withdraw_amount">
): number {
  if (tx.type === "income") return 0;
  const amount = Math.max(0, Number(tx.amount) || 0);
  const withdraw = Math.max(0, Number(tx.saku_withdraw_amount) || 0);
  return Math.min(amount, withdraw);
}

/**
 * Bagian nominal pengeluaran yang benar-benar memotong saldo Pos.
 */
export function getTransactionPosExpense(
  tx: Pick<Transaction, "type" | "amount" | "saku_withdraw_amount">
): number {
  if (tx.type === "income") return 0;
  const amount = Math.max(0, Number(tx.amount) || 0);
  return Math.max(0, amount - getTransactionSakuCoverage(tx));
}

export interface PosCycleSummary {
  cycleTransactions: Transaction[];
  displayTarget: number;
  displayGoalTarget: number;
  totalIncome: number;
  totalExpense: number;
  totalSakuBorrow: number;
  effectivePosExpense: number;
  calculatedBalance: number;
  isPastCycle: boolean;
  isAccumulatingPos: boolean;
}

export function calculatePosCycleSummary(
  pos: Pos,
  selectedCycle: Cycle | undefined,
  allCycles: Cycle[],
  transactions: Transaction[],
  cyclePosHistory: CyclePosHistory[]
): PosCycleSummary {
  const activeCycle = allCycles[0];
  const isPastCycle = Boolean(selectedCycle && activeCycle && selectedCycle.id !== activeCycle.id);
  const isAccumulatingPos = Boolean(pos.is_goal || pos.name === "Tabungan");

  const snapshot =
    isPastCycle && selectedCycle
      ? cyclePosHistory.find((h) => h.cycle_id === selectedCycle.id && h.pos_id === pos.id)
      : null;

  const displayTarget = snapshot ? snapshot.monthly_target : pos.monthly_target;
  const displayGoalTarget = snapshot ? snapshot.goal_target : pos.goal_target;

  const cycleTransactions = selectedCycle
    ? transactions.filter((tx) => tx.pos_id === pos.id && isTransactionInCycle(tx, selectedCycle, allCycles))
    : [];

  let totalIncome = 0;
  let totalExpense = 0;
  let totalSakuBorrow = 0;

  for (const tx of cycleTransactions) {
    const amt = Number(tx.amount) || 0;
    if (tx.type === "income") {
      totalIncome += amt;
    } else {
      totalExpense += amt;
      totalSakuBorrow += getTransactionSakuCoverage(tx);
    }
  }

  const effectivePosExpense = Math.max(0, totalExpense - totalSakuBorrow);
  const calculatedBalance = displayTarget + totalIncome - effectivePosExpense;

  return {
    cycleTransactions,
    displayTarget,
    displayGoalTarget,
    totalIncome,
    totalExpense,
    totalSakuBorrow,
    effectivePosExpense,
    calculatedBalance,
    isPastCycle,
    isAccumulatingPos,
  };
}
