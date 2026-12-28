import { useState } from "react";
import type { ArtProfile } from "@/lib/art-service";
import { artMonthDays } from "@/lib/art-calendar";
import {
  card,
  chargeTitle,
  currency,
  dateTitle,
  hint,
  primary,
  secondary,
  status,
  worked,
  attendanceLabel,
  termsOn,
  total,
  unpaid,
  weekRows,
  type Sheet,
  type ArtState,
} from "./shared";

type Props = {
  data: ArtState;
  person: ArtProfile;
  open: (sheet: Sheet) => void;
};

export function AttendanceCalendar({
  person,
  data,
  month,
  today,
  open,
}: Props & { month: string; today: string }) {
  const rows = data.attendance.filter((a) => a.profile_id === person.id);
  const days = rows
    .filter((row) => row.date.startsWith(month))
    .sort((a, b) => b.date.localeCompare(a.date));
  const view = (date: string) => open({ kind: "attendance", date, person });
  const forDay = (id: string) =>
    data.charges.filter((c) => c.attendance_id === id);
  const thisWeek = weekRows(person, today, rows).length;
  const target = termsOn(person, today).target;
  return (
    <>
      <section className={card + " px-2"}>
        {!person.end_date && (
          <div className="mb-3 flex justify-between px-2">
            <h2 className="font-bold">
              Minggu ini · {thisWeek}/{target}
            </h2>
            <span className={hint}>
              {thisWeek > target
                ? "Lebih " + (thisWeek - target) + " kali"
                : thisWeek === target
                  ? "Target terpenuhi"
                  : "Kurang " + (target - thisWeek) + " kali"}
            </span>
          </div>
        )}
        <div className="grid grid-cols-7 gap-y-1 text-center">
          {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((day) => (
            <span key={day} className={hint}>
              {day}
            </span>
          ))}
          {artMonthDays(month).map((date) => {
            if (!date.startsWith(month)) return <span key={date} />;
            const entry = days.find((row) => row.date === date);
            const charges = entry ? forDay(entry.id) : [];
            const state = entry && status(charges);
            const schedule = termsOn(person, date);
            const onDuty =
              schedule.work_type !== "flexible" &&
              schedule.work_days.includes(new Date(date).getUTCDay() || 7);
            const extra =
              entry &&
              worked(entry) &&
              (entry.status === "overtime" ||
                (schedule.work_type !== "flexible"
                  ? !onDuty
                  : weekRows(person, date, rows).filter((a) => a.date <= date)
                      .length > schedule.target));
            const icon =
              entry && !worked(entry)
                ? entry.status === "absent"
                  ? "Absen"
                  : attendanceLabel(entry, [])
                : !charges.length
                  ? "H"
                  : state === "Lunas"
                    ? "✓"
                    : state === "Sebagian dibayar"
                      ? "◐"
                      : "○";
            return (
              <button
                key={date}
                onClick={() => view(date)}
                aria-label={[
                  dateTitle(date),
                  entry
                    ? attendanceLabel(entry, charges)
                    : onDuty && "Jadwal kerja",
                  extra && "Kedatangan tambahan",
                ]
                  .filter(Boolean)
                  .join(", ")}
                aria-current={date === today ? "date" : undefined}
                disabled={
                  !entry &&
                  (!!person.end_date ||
                    date < person.start_date ||
                    date > today)
                }
                className={
                  "mx-0.5 flex min-h-12 flex-col items-center justify-center rounded-xl disabled:opacity-35 aria-[current=date]:ring-2 aria-[current=date]:ring-[var(--primary)] " +
                  (entry
                    ? state === "Lunas"
                      ? "bg-[var(--teal-dim)]"
                      : "bg-[var(--amber-dim)]"
                    : "")
                }
              >
                {Number(date.slice(-2))}
                {!entry &&
                  onDuty &&
                  date >= person.start_date &&
                  (!person.end_date || date <= person.end_date) && (
                    <small>•</small>
                  )}
                {entry && (
                  <small className="font-bold">
                    {icon}
                    {extra && "+"}
                  </small>
                )}
              </button>
            );
          })}
        </div>
        <p className={hint + " mt-3 px-2 text-center"}>
          • Jadwal · H Hadir tanpa biaya · ✓ Lunas · ○ Dikumpulkan · ◐ Sebagian
          · + Ekstra
        </p>
        {!person.end_date && (
          <button
            className={primary + " mt-3 w-full"}
            onClick={() => view(today)}
          >
            Absen hari ini
          </button>
        )}
      </section>
      <section className={card}>
        <h2 className="font-bold">
          Hadir {days.filter(worked).length} dari {days.length} catatan
        </h2>
        {!days.length && (
          <p className={hint + " mt-2"}>Belum ada kehadiran untuk bulan ini.</p>
        )}
        {days.map((day) => {
          const items = forDay(day.id);
          return (
            <button
              className="mt-2 flex w-full items-center justify-between border-t border-dp-border pt-2 text-left"
              key={day.id}
              onClick={() => view(day.date)}
            >
              <span>
                {dateTitle(day.date)}
                <span className={hint + " block"}>
                  {attendanceLabel(day, items)}
                </span>
              </span>
              <strong>{currency(total(items))} ›</strong>
            </button>
          );
        })}
      </section>
    </>
  );
}

export function Payroll({
  person,
  data,
  today,
  open,
}: Props & { today: string }) {
  const [excluded, setExcluded] = useState<string[]>([]);
  const items = unpaid(
    data.charges.filter((c) => c.profile_id === person.id),
  ).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const selected = items.filter((c) => !excluded.includes(c.id));
  const due = total(items.filter((c) => c.due_date <= today));
  return (
    <section className={card}>
      <h2 className={hint}>Belum dibayar · Semua periode</h2>
      <p className="mt-1 text-2xl font-bold">{currency(total(items))}</p>
      {!items.length ? (
        <p className={hint}>Tidak ada tagihan terbuka.</p>
      ) : (
        <>
          <p className={hint}>Sudah jatuh tempo {currency(due)}</p>
          <button
            className={secondary + " my-3"}
            onClick={() =>
              setExcluded(
                selected.length === items.length ? items.map((i) => i.id) : [],
              )
            }
          >
            {selected.length === items.length ? "Hapus pilihan" : "Pilih semua"}
          </button>
          {items.map((item) => (
            <label
              key={item.id}
              className="flex cursor-pointer items-center gap-2 border-t border-dp-border py-3"
            >
              <input
                type="checkbox"
                className="size-5 shrink-0"
                checked={!excluded.includes(item.id)}
                onChange={(e) =>
                  setExcluded(
                    e.target.checked
                      ? excluded.filter((id) => id !== item.id)
                      : [...excluded, item.id],
                  )
                }
              />
              <span className="flex-1">
                {chargeTitle(item, data.attendance)}
                <span className={hint + " block"}>
                  {item.due_date < today ? "Lewat tempo" : "Jatuh tempo"}{" "}
                  {dateTitle(item.due_date)}
                </span>
              </span>
              <strong>{currency(item.amount)}</strong>
            </label>
          ))}
          <button
            className={primary + " mt-3 w-full"}
            disabled={!selected.length}
            onClick={() => open({ kind: "pay", items: selected, person })}
          >
            Bayar {currency(total(selected))}
          </button>
        </>
      )}
    </section>
  );
}

export function PaymentHistory({
  data,
  person,
  month,
  open,
}: Props & { month: string }) {
  const payments = data.payments
    .filter(
      (p) =>
        p.paid_date.startsWith(month) &&
        (p.profile_id === person.id ||
          data.charges.some(
            (c) => c.profile_id === person.id && c.payment_id === p.id,
          )),
    )
    .sort((a, b) => b.paid_date.localeCompare(a.paid_date));
  if (!payments.length)
    return <p className={card}>Belum ada pembayaran pada bulan ini.</p>;
  return payments.map((payment) => (
    <article key={payment.id} className={card}>
      <h2 className="flex justify-between">
        <span>{dateTitle(payment.paid_date)}</span>
        <strong>{currency(payment.amount)}</strong>
      </h2>
      {data.charges
        .filter((c) => c.payment_id === payment.id)
        .map((c) => (
          <p className={hint + " mt-1 flex justify-between"} key={c.id}>
            <span>{chargeTitle(c, data.attendance)}</span>
            {currency(c.amount)}
          </p>
        ))}
      {payment.deduction > 0 && (
        <p className={hint}>Potongan gaji −{currency(payment.deduction)}</p>
      )}
      {payment.cancelled ? (
        <p className={hint}>Dibatalkan</p>
      ) : (
        <button
          className="mt-2 py-2 font-semibold text-dp-red"
          onClick={() =>
            open({ kind: "cancel", amount: payment.amount, id: payment.id })
          }
        >
          Batalkan pembayaran
        </button>
      )}
    </article>
  ));
}
