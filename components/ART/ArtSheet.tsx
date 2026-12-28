import { useState } from "react";
import Modal from "@/components/Modal";
import { useApp } from "@/lib/store";
import type { ArtProfile } from "@/lib/art-service";
import { artPayday, artToday } from "@/lib/art-calendar";
import {
  chargeTitle,
  attendanceLabels,
  attendanceLabel,
  weekdays,
  workLabels,
  currency,
  field,
  hint,
  labels,
  primary,
  secondary,
  termsOn,
  total,
  unpaid,
  weekRows,
  type ArtState,
  type Sheet,
} from "./shared";

type Props = {
  data: ArtState;
  sheet: Sheet;
  today: string;
  close: () => void;
  open: (sheet: Sheet) => void;
};

function Source({
  today,
  min,
  amount,
}: {
  today: string;
  min: string;
  amount: number;
}) {
  const { posList } = useApp();
  return (
    <>
      <label>
        Tanggal bayar
        <input
          className={field}
          required
          type="date"
          name="paid_date"
          min={min}
          max={today}
          defaultValue={today}
        />
      </label>
      <label>
        Sumber dana
        <select className={field} required name="pos_id" defaultValue="">
          <option value="" disabled>
            {posList.length
              ? "Pilih pos pengeluaran"
              : "Tambahkan pos pengeluaran dahulu"}
          </option>
          {posList.map((pos) => (
            <option key={pos.id} value={pos.id}>
              {pos.name} · {currency(pos.current_balance)}
            </option>
          ))}
        </select>
      </label>
      <p className="flex justify-between rounded-xl bg-dp-s1 p-3 font-bold">
        Dibayar sekarang <span>{currency(amount)}</span>
      </p>
    </>
  );
}

function ProfileFields({
  person,
  today,
}: {
  person?: ArtProfile;
  today: string;
}) {
  const [type, setType] = useState(person?.work_type ?? "flexible");
  const [days, setDays] = useState(
    person?.work_days?.length ? person.work_days : [1, 2, 3, 4, 5, 6],
  );
  const [meals, setMeals] = useState(person?.meal_enabled ?? true);
  const lastDay = Number(artPayday(today.slice(0, 7), 31).slice(-2));
  const keepSchedule = !!person && person.pay_day > lastDay;
  return (
    <>
      <label>
        Nama ART
        <input
          className={field}
          required
          pattern=".*\S.*"
          name="name"
          maxLength={100}
          defaultValue={person?.name}
        />
      </label>
      <label>
        Tanggal mulai bekerja
        <input
          className={field}
          type="date"
          name="start_date"
          required
          readOnly={!!person}
          min="1900-01-01"
          max={today}
          defaultValue={person?.start_date ?? today}
        />
      </label>
      {!person && (
        <p className={hint}>
          Gaji pertama jatuh pada tanggal gajian setelah hari pertama kerja.
          Jika mulai tepat pada atau setelah tanggal gajian, gaji pertama
          jatuh bulan berikutnya. Periode yang sudah lewat ikut dicatat.
        </p>
      )}
      <label>
        Tipe kerja
        <select
          className={field}
          name="work_type"
          value={type}
          onChange={(e) => {
            const next = e.target.value as ArtProfile["work_type"];
            setType(next);
            if (!person)
              setDays(
                next === "live_in" ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6],
              );
          }}
        >
          {Object.entries(workLabels).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {type !== "flexible" && (
        <>
          <fieldset>
            <legend>Hari kerja</legend>
            <div className="mt-2 grid grid-cols-7 gap-1">
              {weekdays.map((label, i) => (
                <label
                  key={label}
                  className="cursor-pointer rounded-lg bg-dp-s2 py-3 text-center text-xs has-checked:bg-[var(--primary)] has-checked:text-white focus-within:ring-2"
                >
                  <input
                    type="checkbox"
                    name="work_days"
                    className="sr-only"
                    checked={days.includes(i + 1)}
                    value={i + 1}
                    onChange={(e) =>
                      setDays(
                        e.target.checked
                          ? [...days, i + 1]
                          : days.filter((n) => n !== i + 1),
                      )
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <label>
              Mulai (opsional)
              <input
                type="time"
                className={field}
                name="start_time"
                defaultValue={person?.start_time?.slice(0, 5)}
              />
            </label>
            <label>
              Selesai (opsional)
              <input
                type="time"
                className={field}
                name="end_time"
                defaultValue={person?.end_time?.slice(0, 5)}
              />
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input
              className="size-5"
              type="checkbox"
              name="auto_attend"
              defaultChecked={person?.auto_attend ?? true}
            />
            Hadir otomatis sesuai jadwal
          </label>
          <p className={hint}>
            Mulai hari ini, absen otomatis dicatat saat Beranda atau menu ART
            dibuka. Uang makan dikumpulkan sampai dibayar. Ubah status pada
            tanggal izin, sakit atau libur.
          </p>
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        {type === "flexible" && (
          <label>
            Target per minggu
            <input
              className={field}
              name="target"
              type="number"
              inputMode="numeric"
              required
              min={1}
              max={7}
              defaultValue={person?.next_target ?? person?.target ?? 2}
            />
          </label>
        )}
        <label>
          Tanggal gajian
          <select
            className={field}
            name="pay_day"
            required
            defaultValue={keepSchedule ? "keep" : (person?.pay_day ?? 28)}
          >
            {keepSchedule && (
              <option value="keep">{lastDay} (jadwal lama)</option>
            )}
            {Array.from({ length: lastDay }, (_, index) => (
              <option key={index + 1} value={index + 1}>
                {index + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
      {keepSchedule && (
        <p className={hint}>
          Jadwal tanggal {person.pay_day} jatuh pada tanggal {lastDay} bulan
          ini. Pilih “jadwal lama” agar tanggal semula tetap berlaku pada bulan
          berikutnya.
        </p>
      )}
      <label>
        Gaji bulanan (Rp)
        <input
          className={field}
          name="salary"
          type="number"
          inputMode="numeric"
          required
          min={1}
          max={999999999999}
          defaultValue={person?.salary ?? 550000}
        />
      </label>
      <label className="flex gap-2 items-center">
        <input
          name="meal_enabled"
          type="checkbox"
          className="size-5"
          checked={meals}
          onChange={(e) => setMeals(e.target.checked)}
        />
        Aktifkan uang makan
      </label>
      {meals && (
        <>
          <label>
            Uang makan per kedatangan (Rp)
            <input
              className={field}
              name="meal"
              type="number"
              inputMode="numeric"
              required
              min={0}
              max={999999999999}
              defaultValue={person?.meal ?? 15000}
            />
          </label>
          <label>
            Pilihan awal saat absen manual
            <select
              className={field}
              name="immediate"
              defaultValue={person?.immediate ? "yes" : "no"}
            >
              <option value="no">Dikumpulkan akhir bulan</option>
              <option value="yes">Diberikan hari ini</option>
            </select>
          </label>
        </>
      )}
      {person && (
        <>
          <p className={hint}>
            Target fleksibel baru berlaku Senin depan. Jadwal tetap berlaku
            mulai hari ini. Perubahan gaji berlaku untuk bulan ini jika belum
            lunas.
          </p>
          <label className="flex items-center gap-2 text-dp-red">
            <input type="checkbox" name="end" className="size-5" />
            Nonaktifkan mulai hari ini
          </label>
        </>
      )}
      <button className={primary}>Simpan profil</button>
    </>
  );
}

function AttendanceFields({
  person,
  date,
  today,
  data,
}: {
  person: ArtProfile;
  date: string;
  today: string;
  data: ArtState;
}) {
  const terms = termsOn(person, date);
  const row = data.attendance.find(
    (a) => a.profile_id === person.id && a.date === date,
  );
  const charges = row
    ? data.charges.filter((c) => c.attendance_id === row.id)
    : [];
  const [state, setState] = useState<string>(row?.status ?? "present");
  const working = state === "present" || state === "overtime";
  const [meal, setMeal] = useState(
    String(charges.find((c) => c.kind === "meal")?.amount ?? terms.meal),
  );
  const [extra, setExtra] = useState(
    String(charges.find((c) => c.kind === "extra")?.amount ?? ""),
  );
  const [payMeal, setPayMeal] = useState(!row && person.immediate);
  const [payExtra, setPayExtra] = useState(false);
  const amount = (payMeal ? Number(meal) : 0) + (payExtra ? Number(extra) : 0);
  const count =
    weekRows(person, date, data.attendance).filter((a) => a.date !== date)
      .length + Number(working);
  return (
    <>
      <label>
        Status kehadiran
        <select
          className={field}
          name="status"
          value={state}
          onChange={(e) => setState(e.target.value)}
        >
          {Object.entries(attendanceLabels).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {!working && (
        <p className={hint}>
          Tidak ada biaya harian. Gaji tetap penuh kecuali dipotong saat
          pembayaran.
        </p>
      )}
      {working && (
        <>
          <p className="rounded-xl bg-dp-s1 p-3">
            Dengan absen ini, total minggu tersebut{" "}
            <strong>
              {count}/{terms.target}
            </strong>
            .{" "}
            {count > terms.target &&
              "Target terlampaui. Upah tambahan bisa diisi manual."}
          </p>
          {terms.meal_enabled && (
            <label>
              Uang makan (Rp)
              <input
                className={field}
                name="meal"
                type="number"
                inputMode="numeric"
                required
                min={0}
                max={999999999999}
                value={meal}
                onChange={(e) => setMeal(e.target.value)}
              />
            </label>
          )}
          {Number(meal) > 0 && (
            <fieldset className="grid gap-1">
              <legend className="mb-1">Pembayaran uang makan</legend>
              {[true, false].map((now) => (
                <label
                  key={String(now)}
                  className="flex items-center gap-3 rounded-xl border border-dp-border p-3 has-checked:bg-dp-s1"
                >
                  <input
                    className="size-5"
                    type="radio"
                    name="pay_meal"
                    value={now ? "yes" : "no"}
                    checked={payMeal === now}
                    onChange={() => setPayMeal(now)}
                  />
                  {now ? "Diberikan hari ini" : "Dikumpulkan akhir bulan"}
                </label>
              ))}
            </fieldset>
          )}
          <label>
            Upah tambahan (Rp, opsional)
            <input
              className={field}
              name="extra"
              type="number"
              inputMode="numeric"
              placeholder="0"
              min={0}
              max={999999999999}
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            />
          </label>
          {Number(extra) > 0 && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-5"
                name="pay_extra"
                checked={payExtra}
                onChange={(e) => setPayExtra(e.target.checked)}
              />
              Bayar upah tambahan sekarang
            </label>
          )}
        </>
      )}
      <label>
        Catatan (opsional)
        <input
          className={field}
          name="note"
          defaultValue={row?.note}
          maxLength={1000}
        />
      </label>
      {working && amount > 0 && (
        <Source today={today} min={date} amount={amount} />
      )}
      {working && Number(meal) + Number(extra) > amount && (
        <p className={hint}>
          Dikumpulkan akhir bulan ·{" "}
          {currency(Number(meal) + Number(extra) - amount)}
        </p>
      )}
      <button className={primary}>
        {working && amount > 0 ? "Simpan & bayar" : "Simpan absen"}
      </button>
    </>
  );
}

export default function ArtSheet({ sheet, data, today, close, open }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [deduction, setDeduction] = useState("");
  const salaries =
    sheet.kind === "pay" ? sheet.items.filter((c) => c.kind === "salary") : [];
  const [error, setError] = useState("");
  const [date, setDate] = useState(
    sheet.kind === "attendance" ? sheet.date : today,
  );
  const existing =
    sheet.kind === "attendance" &&
    data.attendance.find(
      (a) => a.profile_id === sheet.person.id && a.date === date,
    );
  const items = existing
    ? data.charges.filter((c) => c.attendance_id === existing.id)
    : [];
  const title =
    sheet.kind === "profile"
      ? sheet.person
        ? "Edit ART"
        : "Tambah ART"
      : sheet.kind === "cancel"
        ? "Batalkan pembayaran?"
        : sheet.kind === "pay"
          ? "Konfirmasi pembayaran"
          : existing
            ? "Detail kehadiran"
            : "Catat kehadiran";
  async function save(form: FormData) {
    const payment = {
      paid_date: form.get("paid_date"),
      pos_id: form.get("pos_id"),
    };
    setError("");
    try {
      switch (sheet.kind) {
        case "cancel":
          await data.mutate("cancel", { id: sheet.id });
          break;
        case "profile": {
          const selected = form.get("pay_day");
          const keepSchedule = selected === "keep" && !!sheet.person;
          const payDay = keepSchedule
            ? sheet.person!.pay_day
            : Number(selected);
          const lastDay = Number(
            artPayday(artToday().slice(0, 7), 31).slice(-2),
          );
          if (
            !keepSchedule &&
            (!Number.isInteger(payDay) || payDay < 1 || payDay > lastDay)
          ) {
            throw new Error(
              `Pilih tanggal gajian antara 1 dan ${lastDay} untuk bulan ini.`,
            );
          }
          if (
            form.has("end") &&
            !window.confirm(
              "Nonaktifkan ART? Riwayat dan tunggakan tetap tersimpan. Profil ini tidak dapat diaktifkan kembali.",
            )
          )
            return;
          const days = form.getAll("work_days").map(Number);
          if (form.get("work_type") !== "flexible" && !days.length)
            throw new Error("Pilih minimal satu hari kerja.");
          const start = String(form.get("start_time") || "");
          const end = String(form.get("end_time") || "");
          if ((start || end) && (!start || !end || start >= end))
            throw new Error(
              "Isi kedua jam kerja dengan jam selesai setelah jam mulai.",
            );
          await data.mutate("profile", {
            work_type: form.get("work_type"),
            work_days: days,
            auto_attend: form.has("auto_attend"),
            start_time: start || null,
            end_time: end || null,
            meal_enabled: form.has("meal_enabled"),
            id: sheet.person?.id,
            name: String(form.get("name")).trim(),
            start_date: form.get("start_date"),
            end_date: form.has("end") ? today : null,
            salary: Number(form.get("salary")),
            meal: Number(form.get("meal")),
            target: days.length || Number(form.get("target")),
            pay_day: payDay,
            immediate: form.get("immediate") === "yes",
          });
          break;
        }
        case "pay":
          await data.mutate("pay", {
            ids: sheet.items.map((c) => c.id),
            total: total(sheet.items),
            deduction: Number(deduction),
            ...payment,
          });
          break;
        case "attendance":
          if (editing && (!existing || existing.id !== editing)) {
            throw new Error("Absen telah berubah. Buka kembali tanggal ini.");
          }
          if (existing && !editing) {
            if (
              !window.confirm("Hapus absen beserta tagihan yang belum dibayar?")
            )
              return;
            await data.mutate("remove", { id: existing.id });
          } else {
            await data.mutate("attend", {
              id: existing ? existing.id : undefined,
              status: form.get("status"),
              profile_id: sheet.person.id,
              date,
              note: form.get("note"),
              ...payment,
              meal: Number(form.get("meal")),
              extra: Number(form.get("extra")),
              pay_meal: form.get("pay_meal") === "yes",
              pay_extra: form.has("pay_extra"),
            });
          }
      }
      close();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Penyimpanan gagal. Coba lagi.",
      );
    }
  }

  return (
    <Modal isOpen onClose={close} isLocked={data.busy}>
      <form
        role="dialog"
        aria-modal
        aria-label={title}
        className="max-h-[73dvh] overflow-y-auto overscroll-contain pb-2 text-sm font-medium text-dp-text"
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        <h2 className="mb-3 pr-10 text-lg font-bold">{title}</h2>
        <fieldset disabled={data.busy} className="grid min-w-0 gap-4">
          {sheet.kind === "profile" && (
            <ProfileFields person={sheet.person} today={today} />
          )}
          {sheet.kind === "cancel" && (
            <>
              <p>
                Saldo akan bertambah {currency(sheet.amount)} dan semua tagihan
                dalam pembayaran ini akan kembali terbuka.
              </p>
              <button className={primary + " bg-dp-red"}>
                Ya, batalkan pembayaran
              </button>
              <button type="button" className={secondary} onClick={close}>
                Kembali
              </button>
            </>
          )}
          {sheet.kind === "pay" && (
            <>
              <strong className="break-words">{sheet.person.name}</strong>
              {sheet.items.map((item) => (
                <p key={item.id} className="flex justify-between gap-2">
                  <span>{chargeTitle(item, data.attendance)}</span>
                  <strong>{currency(item.amount)}</strong>
                </p>
              ))}
              {salaries.length === 1 && (
                <label>
                  Potongan gaji (Rp, opsional)
                  <input
                    className={field}
                    inputMode="numeric"
                    type="number"
                    min={0}
                    max={salaries[0].amount - 1}
                    placeholder="0"
                    value={deduction}
                    onChange={(e) => setDeduction(e.target.value)}
                  />
                </label>
              )}
              {salaries.length > 1 && (
                <p className={hint}>
                  Pilih satu bulan gaji untuk memasukkan potongan.
                </p>
              )}
              <Source
                today={today}
                min={sheet.items.reduce((min, c) => {
                  const from =
                    data.attendance.find((a) => a.id === c.attendance_id)
                      ?.date ?? c.period + "-01";
                  return from > min ? from : min;
                }, sheet.person.start_date)}
                amount={total(sheet.items) - Number(deduction)}
              />
              <button className={primary}>Konfirmasi bayar</button>
            </>
          )}
          {sheet.kind === "attendance" && (
            <>
              <strong className="break-words">{sheet.person.name}</strong>
              <label>
                Tanggal kehadiran
                <input
                  className={field}
                  type="date"
                  required
                  min={sheet.person.start_date}
                  max={sheet.person.end_date ?? today}
                  value={date}
                  onChange={(e) => {
                    setEditing(null);
                    setDate(e.target.value);
                    setError("");
                  }}
                />
              </label>
              {existing && !editing ? (
                <>
                  <p>{attendanceLabel(existing, items)}</p>
                  {existing.note && (
                    <p className="break-words">{existing.note}</p>
                  )}
                  {items.map((c) => (
                    <div key={c.id} className="flex justify-between gap-2">
                      <span>
                        {labels[c.kind]}
                        <span className={hint + " block"}>
                          {c.payment_id ? "✓ Lunas" : "Dikumpulkan"}
                        </span>
                      </span>
                      <strong>{currency(c.amount)}</strong>
                    </div>
                  ))}
                  {unpaid(items).length > 0 && (
                    <button
                      type="button"
                      className={primary}
                      onClick={() =>
                        open({
                          kind: "pay",
                          person: sheet.person,
                          items: unpaid(items),
                        })
                      }
                    >
                      Bayar sisa {currency(total(unpaid(items)))}
                    </button>
                  )}
                  {!items.some((c) => c.payment_id) ? (
                    <>
                      {!sheet.person.end_date && (
                        <button
                          type="button"
                          className={secondary}
                          onClick={() => setEditing(existing.id)}
                        >
                          Ubah status atau biaya
                        </button>
                      )}
                      {!existing.automatic && (
                        <button className="py-3 text-dp-red">
                          Hapus absen
                        </button>
                      )}
                    </>
                  ) : (
                    <p className={hint}>
                      Untuk koreksi, batalkan pembayaran di Riwayat terlebih
                      dahulu.
                    </p>
                  )}
                </>
              ) : (
                date &&
                !sheet.person.end_date && (
                  <AttendanceFields
                    key={date}
                    {...{ date, today, data }}
                    person={sheet.person}
                  />
                )
              )}
            </>
          )}
          {data.busy && <p role="status">Menyimpan…</p>}
          {error && (
            <p className="text-dp-red" role="alert">
              {error}
            </p>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}
