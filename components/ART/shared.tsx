import type {
  ArtAttendance,
  ArtCharge,
  ArtProfile,
  useArt,
} from "@/lib/art-service";
import { artWeekStart } from "@/lib/art-calendar";
import { formatRp } from "@/lib/debt-utils";

export type ArtState = ReturnType<typeof useArt>;
export type Sheet =
  | { kind: "profile"; person?: ArtProfile }
  | { kind: "attendance"; person: ArtProfile; date: string }
  | { kind: "pay"; person: ArtProfile; items: ArtCharge[] }
  | { kind: "cancel"; id: string; amount: number };

export const primary =
  "rounded-xl bg-[var(--primary)] px-4 py-3 text-sm font-bold text-white transition-transform active:scale-[.98] disabled:opacity-50";
export const secondary =
  "rounded-xl bg-[var(--primary-soft)] px-3 py-3 text-sm font-bold text-[var(--primary-hover)] disabled:opacity-50";
export const card =
  "rounded-2xl bg-[var(--surface)] p-4 shadow-[var(--shadow)]";
export const hint = "text-xs leading-5 text-[var(--text-secondary)]";
export const field =
  "mt-1.5 block w-full min-w-0 rounded-xl border border-dp-border bg-dp-s1 px-3 py-3 text-base text-dp-text";
export const currency = formatRp;
export const monthTitle = (month: string) =>
  new Date(month + "-01T12:00:00").toLocaleDateString("id-ID", {
    month: "long",
    year: "numeric",
  });
export const dateTitle = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const total = (items: ArtCharge[]) =>
  items.reduce((sum, row) => sum + row.amount - row.deduction, 0);
export const unpaid = (items: ArtCharge[]) =>
  items.filter((row) => !row.payment_id && row.amount > 0);
export const labels = {
  salary: "Gaji pokok",
  meal: "Uang makan",
  extra: "Upah tambahan",
};

export function chargeTitle(item: ArtCharge, attendance: ArtAttendance[]) {
  const date =
    item.attendance_id &&
    attendance.find((a) => a.id === item.attendance_id)?.date;
  return (
    labels[item.kind] +
    " · " +
    (date ? dateTitle(date) : monthTitle(item.period))
  );
}

export const workLabels = {
  flexible: "Harian fleksibel",
  full_day: "Full day",
  live_in: "Menginap",
};
export const attendanceLabels = {
  present: "Hadir",
  leave: "Izin",
  sick: "Sakit",
  absent: "Tidak hadir",
  off: "Libur",
  overtime: "Lembur",
};
export const weekdays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
export function worked(row: ArtAttendance) {
  return row.status === "present" || row.status === "overtime";
}
export function attendanceLabel(row: ArtAttendance, items: ArtCharge[]) {
  return [
    attendanceLabels[row.status],
    row.automatic && "Otomatis",
    items.length && status(items),
  ]
    .filter(Boolean)
    .join(" · ");
}
export function status(items: ArtCharge[]) {
  if (!unpaid(items).length) return "Lunas";
  return items.some((i) => i.payment_id) ? "Sebagian dibayar" : "Dikumpulkan";
}

export function weekRows(
  person: ArtProfile,
  date: string,
  attendance: ArtAttendance[],
) {
  const monday = artWeekStart(date);
  return attendance.filter(
    (row) =>
      worked(row) &&
      row.profile_id === person.id &&
      artWeekStart(row.date) === monday,
  );
}

export function termsOn(person: ArtProfile, date: string) {
  return person.terms?.filter((term) => term.date <= date).at(-1) ?? person;
}

export function Summary({ items }: { items: ArtCharge[] }) {
  const amount = total(items);
  const due = total(unpaid(items));
  return (
    <section className={card}>
      <p className={hint}>Total biaya bulan ini</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">
        {currency(amount)}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-dp-border pt-3">
        <div>
          <p className={hint}>Sudah dibayar</p>
          <strong>{currency(amount - due)}</strong>
        </div>
        <div>
          <p className={hint}>Belum dibayar</p>
          <strong>{currency(due)}</strong>
        </div>
      </div>
    </section>
  );
}
