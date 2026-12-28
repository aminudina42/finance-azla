"use client";

import { useState, useMemo } from "react";
import { useApp } from "@/lib/store";
import type { Transaction } from "@/lib/types";
import { filterTransactionsByCycle } from "@/lib/pos-balance-utils";
import ConfirmModal from "@/components/Modals/ConfirmModal";

function formatRp(n: number): string {
  const prefix = n < 0 ? "-" : "";
  return prefix + "Rp " + Math.abs(n).toLocaleString("id-ID");
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

function getDateLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return `Hari ini · ${formatDate(iso)}`;
  if (d.toDateString() === yesterday.toDateString()) return `Kemarin · ${formatDate(iso)}`;
  return formatDate(iso);
}

export default function GeneralHistory() {
  const { transactions, posList, cycles, deleteTransaction } = useApp();

  const [selectedCycleId, setSelectedCycleId] = useState(cycles[0]?.id ?? "");
  const [selectedPos, setSelectedPos] = useState("Semua");
  const [selectedType, setSelectedType] = useState<"all" | "income" | "expense">("all");
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const posFilters = useMemo(() => {
    return ["Semua", ...posList.map((p) => `${p.icon} ${p.name}`)];
  }, [posList]);

  const selectedCycle = cycles.find((c) => c.id === selectedCycleId);

  // Reset filters when cycle changes
  const handleCycleChange = (cycleId: string) => {
    setSelectedCycleId(cycleId);
    setSelectedPos("Semua");
    setSelectedType("all");
  };

  // Transactions filtered by cycle only (for summary totals)
  const cycleFiltered = useMemo(() => {
    if (!selectedCycle) return transactions;
    return filterTransactionsByCycle(transactions, selectedCycle, cycles);
  }, [transactions, selectedCycle, cycles]);

  // Transactions filtered by cycle + pos + type (for display)
  const filtered = useMemo(() => {
    return cycleFiltered.filter((tx) => {
      // Filter by pos
      if (selectedPos !== "Semua") {
        const posName = selectedPos.replace(/^[^\s]+\s/, "");
        if (!tx.pos_name.includes(posName)) return false;
      }
      // Filter by type
      if (selectedType !== "all" && tx.type !== selectedType) return false;
      return true;
    });
  }, [cycleFiltered, selectedPos, selectedType]);

  // Summary totals — always calculated from cycleFiltered (not affected by type/pos filter)
  // Use `!== "income"` for expenses to catch transactions with missing/undefined type
  const totalIncome = useMemo(() => cycleFiltered.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0), [cycleFiltered]);
  const totalExpense = useMemo(() => cycleFiltered.filter((t) => t.type !== "income").reduce((s, t) => s + t.amount, 0), [cycleFiltered]);

  // Group by date
  const grouped = useMemo(() => {
    const groups: Record<string, Transaction[]> = {};
    filtered.forEach((tx) => {
      const label = getDateLabel(tx.created_at);
      if (!groups[label]) groups[label] = [];
      groups[label].push(tx);
    });
    return groups;
  }, [filtered]);

  const shortLabel = (label: string) => label.replace(/\s\d{4}$/, "").replace(" – ", "–");

  const handleDelete = (tx: Transaction) => {
    setDeleteTarget(tx);
  };

  const confirmDelete = async () => {
    if (deleteTarget) {
      const desc = deleteTarget.description;
      setDeleteTarget(null);
      try {
        await deleteTransaction(deleteTarget.id);
        setToastMessage(`Transaksi "${desc}" berhasil dihapus.`);
      } catch (err) {
        setToastMessage(err instanceof Error && err.message.includes("Manajemen ART")
          ? "Batalkan pembayaran dari Manajemen ART → Riwayat."
          : "Gagal menghapus transaksi. Muat ulang riwayat.");
      }
      setTimeout(() => setToastMessage(null), 2500);
    }
  };

  return (
    <div style={{ animation: "fadeIn .3s ease" }}>
      {/* Filters */}
      <div className="gh-filters">
        {/* Cycle filter */}
        <div className="frow">
          {cycles.map((c) => (
            <div
              key={c.id}
              className={`fc cycle-fc ${c.id === selectedCycleId ? "active" : ""}`}
              onClick={() => handleCycleChange(c.id)}
            >
              {shortLabel(c.label)}
            </div>
          ))}
        </div>
        {/* Pos filter */}
        <div className="frow">
          {posFilters.map((p) => (
            <div
              key={p}
              className={`fc ${p === selectedPos ? "active" : ""}`}
              onClick={() => setSelectedPos(p)}
            >
              {p}
            </div>
          ))}
        </div>
        {/* Type filter */}
        <div className="frow">
          <div
            className={`fc ${selectedType === "all" ? "active" : ""}`}
            onClick={() => setSelectedType("all")}
          >
            Semua
          </div>
          <div
            className={`fc ${selectedType === "expense" ? "active" : ""}`}
            onClick={() => setSelectedType("expense")}
          >
            Pengeluaran
          </div>
          <div
            className={`fc ${selectedType === "income" ? "active" : ""}`}
            onClick={() => setSelectedType("income")}
          >
            Pemasukan
          </div>
        </div>
      </div>

      {/* Summary Bar */}
      <div className="gh-summary">
        <div className="gh-summary-card income">
          <div className="gh-summary-label">📥 Pemasukan</div>
          <div className="gh-summary-amount">{formatRp(totalIncome)}</div>
        </div>
        <div className="gh-summary-card expense">
          <div className="gh-summary-label">📤 Pengeluaran</div>
          <div className="gh-summary-amount">{formatRp(totalExpense)}</div>
        </div>
      </div>

      {/* Transaction List */}
      {Object.keys(grouped).length === 0 ? (
        <div className="gh-empty">
          <div className="gh-empty-icon">📭</div>
          <div className="gh-empty-title">Belum ada transaksi</div>
          <div className="gh-empty-sub">
            Belum ada transaksi di siklus ini.
            <br />
            Mulai catat pengeluaran atau pemasukan!
          </div>
        </div>
      ) : (
        Object.entries(grouped).map(([label, txs]) => (
          <div className="hday" key={label}>
            <div className="hday-label">{label}</div>
            {txs.map((tx) => {
              const isIncome = tx.type === "income";
              return (
                <div className="hi" key={tx.id} style={{ position: "relative" }}>
                  <div
                    className="hi-ic"
                    style={isIncome ? { background: "rgba(0,201,167,.12)" } : {}}
                  >
                    {tx.pos_icon}
                  </div>
                  <div className="hi-info">
                    <div className="hi-desc">{tx.description}</div>
                    <div className="hi-meta">
                      {tx.pos_icon} {tx.pos_name} · {tx.user_role === "suami" ? "👨‍💼" : tx.user_role === "istri" ? "👩" : "🧒"} {tx.user_name}
                      {isIncome && (
                        <span style={{ color: "var(--teal)", marginLeft: "6px", fontWeight: 700 }}>
                          MASUK
                        </span>
                      )}
                    </div>
                    <div className="hi-time">{formatTime(tx.created_at)}</div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "6px", flexShrink: 0 }}>
                    <div className={isIncome ? "hi-amt-in" : "hi-amt"}>
                      {isIncome ? "+" : "-"}Rp {tx.amount.toLocaleString("id-ID")}
                    </div>
                    <button
                      className="hi-delete-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(tx);
                      }}
                      title="Hapus transaksi"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ))
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={!!deleteTarget}
        title="Hapus Transaksi?"
        message={
          deleteTarget
            ? `Hapus "${deleteTarget.description}" sebesar ${formatRp(deleteTarget.amount)}? Saldo pos akan dikembalikan.`
            : ""
        }
        confirmText="Hapus"
        cancelText="Batal"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
        isDanger={true}
      />

      {/* Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: "fixed",
            zIndex: 400,
            left: "50%",
            bottom: "95px",
            transform: "translateX(-50%)",
            padding: "10px 18px",
            background: "var(--navy)",
            color: "#ffffff",
            borderRadius: "12px",
            fontSize: "13px",
            fontWeight: 600,
            boxShadow: "0 10px 24px rgba(16, 45, 85, 0.2)",
            whiteSpace: "nowrap",
            animation: "fadeIn .2s ease",
          }}
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
