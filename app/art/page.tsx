"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useApp } from "@/lib/store";
import PageHeader from "@/components/PageHeader";
import { useArt, type ArtProfile } from "@/lib/art-service";
import { artPayday, artShiftMonth, artToday } from "@/lib/art-calendar";
import {
  card,
  currency,
  hint,
  monthTitle,
  primary,
  secondary,
  Summary,
  termsOn,
  total,
  unpaid,
  weekRows,
  worked,
  workLabels,
  weekdays,
  type Sheet,
} from "@/components/ART/shared";
import {
  AttendanceCalendar,
  Payroll,
  PaymentHistory,
} from "@/components/ART/Details";
import ArtSheet from "@/components/ART/ArtSheet";

const tabs = ["Absensi", "Gaji", "Riwayat"] as const;

function ArtDashboard() {
  const initialPay = useSearchParams().get("pay");
  const data = useArt();
  const today = artToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [profileId, setProfileId] = useState(initialPay);
  const [tab, setTab] = useState<(typeof tabs)[number]>(
    initialPay ? "Gaji" : "Absensi",
  );
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const person = data.profiles.find((p) => p.id === profileId);
  const monthly = data.charges.filter(
    (c) => c.period === month && (!person || c.profile_id === person.id),
  );

  function show(profile: ArtProfile, nextTab: (typeof tabs)[number]) {
    setProfileId(profile.id);
    setTab(nextTab);
  }

  return (
    <main className="page active">
      <PageHeader
        title={
          person ? (
            <span className="block max-w-[45vw] truncate">{person.name}</span>
          ) : (
            "Manajemen ART"
          )
        }
        subtitle={
          person
            ? person.end_date
              ? "Nonaktif"
              : "Gajian tanggal " +
                Number(artPayday(month, person.pay_day).slice(-2))
            : "Kehadiran dan gaji"
        }
        backHref="/menu"
        onBack={person ? () => setProfileId(null) : undefined}
        action={
          !person?.end_date && (
            <button
              className={secondary}
              disabled={data.busy || data.loading || !!data.error}
              onClick={() => setSheet({ kind: "profile", person })}
            >
              {person ? "Edit" : "+ Tambah"}
            </button>
          )
        }
      />
      <div className="grid gap-4 px-4 pt-4 text-sm text-dp-text tabular-nums">
        {data.error && (
          <div role="alert" className={card}>
            <p>{data.error}</p>
            <button
              className={secondary + " mt-3"}
              onClick={() => void data.reload()}
            >
              Coba lagi
            </button>
          </div>
        )}
        {data.loading && !data.profiles.length ? (
          <p role="status">Memuat data ART…</p>
        ) : !data.profiles.length ? (
          !data.error && (
            <div className={card + " py-10 text-center"}>
              <h2 className="mb-2 text-lg font-bold">
                Mulai catat kehadiran ART
              </h2>
              <p className={hint + " mx-auto mb-5 max-w-64"}>
                Atur gaji, uang makan dan jumlah kedatangan per minggu untuk
                setiap ART.
              </p>
              <button
                className={primary}
                onClick={() => setSheet({ kind: "profile" })}
              >
                Tambah ART pertama
              </button>
            </div>
          )
        ) : (
          <>
            {person && (
              <div className="flex rounded-xl bg-dp-s2 p-1">
                {tabs.map((t) => (
                  <button
                    key={t}
                    aria-pressed={tab === t}
                    onClick={() => setTab(t)}
                    className="flex-1 rounded-lg py-3 font-semibold aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--primary-hover)]"
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            {(!person || tab !== "Gaji") && (
              <div className="flex items-center justify-between">
                <button
                  aria-label="Bulan sebelumnya"
                  className={secondary + " min-w-11"}
                  onClick={() => setMonth(artShiftMonth(month, -1))}
                >
                  ‹
                </button>
                <button
                  className="p-2 font-bold"
                  title="Kembali ke bulan ini"
                  onClick={() => setMonth(today.slice(0, 7))}
                >
                  {monthTitle(month)}
                </button>
                <button
                  aria-label="Bulan berikutnya"
                  className={secondary + " min-w-11"}
                  disabled={month >= today.slice(0, 7)}
                  onClick={() => setMonth(artShiftMonth(month, 1))}
                >
                  ›
                </button>
              </div>
            )}
            {!person ? (
              <>
                <Summary items={monthly} />
                <h2 className="font-bold">
                  Daftar ART ({data.profiles.length})
                </h2>
                {data.profiles.map((p) => {
                  const count = weekRows(p, today, data.attendance).length;
                  const target = termsOn(p, today).target;
                  const days = data.attendance.filter(
                    (a) =>
                      worked(a) &&
                      a.profile_id === p.id &&
                      a.date.startsWith(month),
                  ).length;
                  const outstanding = total(
                    unpaid(data.charges.filter((c) => c.profile_id === p.id)),
                  );
                  return (
                    <article className={card} key={p.id}>
                      <button
                        className="flex w-full items-center gap-3 text-left"
                        onClick={() => show(p, "Absensi")}
                      >
                        <span
                          aria-hidden
                          className="grid size-11 shrink-0 place-items-center rounded-2xl bg-dp-s2 font-bold"
                        >
                          {p.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="block truncate text-base">
                            {p.name}
                          </strong>
                          <span className={hint}>
                            {p.end_date
                              ? "Nonaktif"
                              : currency(p.salary) +
                                "/bulan · Tgl " +
                                Number(artPayday(month, p.pay_day).slice(-2))}
                          </span>
                        </span>
                        <span aria-hidden className="text-xl">
                          ›
                        </span>
                      </button>
                      {!p.end_date && (
                        <>
                          <p className="mt-4 flex justify-between text-xs">
                            <span>Minggu ini</span>
                            <strong>
                              {count}/{target} kali
                            </strong>
                          </p>
                          <div className="mt-2 h-1.5 overflow-hidden rounded-lg bg-dp-s2">
                            <div
                              className="h-full bg-dp-teal"
                              style={{
                                width:
                                  Math.min((count / target) * 100, 100) + "%",
                              }}
                            />
                          </div>
                        </>
                      )}
                      <p className={hint + " mt-3"}>
                        {p.work_type !== "flexible" && (
                          <span className="block">
                            {p.work_days.map((n) => weekdays[n - 1]).join(", ")}{" "}
                            {p.start_time &&
                              p.start_time.slice(0, 5) +
                                "–" +
                                p.end_time?.slice(0, 5)}{" "}
                            · {p.auto_attend ? "Otomatis" : "Manual"}
                          </span>
                        )}
                        {workLabels[p.work_type]} · {days} kali hadir ·{" "}
                        {monthTitle(month)}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {!p.end_date && (
                          <button
                            className={primary}
                            onClick={() =>
                              setSheet({
                                kind: "attendance",
                                person: p,
                                date: today,
                              })
                            }
                          >
                            Absen hari ini
                          </button>
                        )}
                        <button
                          className={secondary + " grow"}
                          onClick={() => show(p, "Gaji")}
                        >
                          {outstanding
                            ? "Sisa " + currency(outstanding)
                            : "Lihat gaji"}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </>
            ) : (
              <>
                {tab === "Absensi" && (
                  <>
                    <AttendanceCalendar
                      {...{ data, person, month, today }}
                      open={setSheet}
                    />
                    <Summary items={monthly} />
                  </>
                )}
                {tab === "Gaji" && (
                  <Payroll {...{ data, person, today }} open={setSheet} />
                )}
                {tab === "Riwayat" && (
                  <PaymentHistory
                    {...{ data, person, month }}
                    open={setSheet}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>
      {sheet && (
        <ArtSheet
          {...{ data, sheet, today }}
          close={() => setSheet(null)}
          open={setSheet}
        />
      )}
    </main>
  );
}

export default function ArtPage() {
  const { currentKeluarga, currentMember } = useApp();
  return (
    <Suspense fallback={<main className="page p-5">Memuat…</main>}>
      <ArtDashboard key={currentKeluarga?.id + "/" + currentMember?.id} />
    </Suspense>
  );
}
