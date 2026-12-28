"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { useApp } from "./store";
import { artToday } from "./art-calendar";

export type WorkType = "flexible" | "full_day" | "live_in";
export type AttendanceStatus =
  "present" | "leave" | "sick" | "absent" | "off" | "overtime";
interface Schedule {
  work_type: WorkType;
  work_days: number[];
  auto_attend: boolean;
  meal_enabled: boolean;
  start_time: string | null;
  end_time: string | null;
}
export interface ArtProfile extends Schedule {
  id: string;
  name: string;
  start_date: string;
  end_date: string | null;
  salary: number;
  meal: number;
  target: number;
  next_target: number | null;
  pay_day: number;
  immediate: boolean;
  terms: (Schedule & { date: string; target: number; meal: number })[];
}

export interface ArtAttendance {
  id: string;
  profile_id: string;
  date: string;
  note: string;
  status: AttendanceStatus;
  automatic: boolean;
}

export interface ArtCharge {
  id: string;
  profile_id: string;
  attendance_id: string | null;
  kind: "salary" | "meal" | "extra";
  period: string;
  due_date: string;
  amount: number;
  deduction: number;
  payment_id: string | null;
}

export interface ArtPayment {
  id: string;
  profile_id: string;
  transaction_id: string | null;
  paid_date: string;
  amount: number;
  deduction: number;
  cancelled: boolean;
}

interface ArtData {
  profiles: ArtProfile[];
  attendance: ArtAttendance[];
  charges: ArtCharge[];
  payments: ArtPayment[];
}

type Action = "profile" | "attend" | "pay" | "cancel" | "remove";
const empty: ArtData = {
  profiles: [],
  attendance: [],
  charges: [],
  payments: [],
};

async function request(
  family: string,
  action: Action | "load" | "reminders",
  payload: object,
) {
  const { data, error } = await supabase.rpc("art_action", {
    p_family: family,
    p_action: action,
    p_data: payload,
  });
  if (error) {
    if (error.code === "PGRST202")
      throw new Error(
        "Modul ART belum tersedia. Terapkan migrasi database ART terlebih dahulu.",
      );
    if (error.code === "23505")
      throw new Error(
        "Data sudah tercatat. Muat ulang untuk melihat perubahan.",
      );
    throw new Error(
      error.code === "P0001"
        ? error.message
        : "Gagal mengakses data ART. Silakan muat ulang.",
    );
  }
  return data;
}

export function useArt(reminders = false) {
  const { currentKeluarga, currentMember, refreshData } = useApp();
  const family = currentKeluarga?.id;
  const allowed =
    currentMember?.keluarga_id === family &&
    (currentMember?.status_keluarga === "suami" ||
      currentMember?.status_keluarga === "istri");
  const scope = allowed && family ? family + "/" + currentMember?.id : "";
  const [result, setResult] = useState<{
    scope: string;
    data: ArtData;
    error: string;
    today: string;
  }>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    if (!scope || !family) return;
    const token = ++generation.current;
    try {
      const data = await request(family, reminders ? "reminders" : "load", {});
      if (token === generation.current)
        setResult({
          scope,
          data: { ...empty, ...data },
          error: "",
          today: artToday(),
        });
    } catch (err) {
      if (token === generation.current)
        setResult({
          scope,
          data: empty,
          today: artToday(),
          error: err instanceof Error ? err.message : "Gagal memuat data ART.",
        });
    }
  }, [family, scope, reminders]);

  useEffect(() => {
    if (!scope) return;
    const refresh = () => {
      if (!document.hidden && !locked.current) void reload();
    };
    const initial = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      generation.current++;
      clearTimeout(initial);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [scope, reload]);

  const mutate = useCallback(
    async (action: Action, payload: object) => {
      if (!scope || !family || reminders)
        throw new Error("Akses ART tidak tersedia.");
      if (locked.current)
        throw new Error("Permintaan sebelumnya sedang diproses.");
      locked.current = true;
      setBusy(true);
      try {
        const fingerprint = JSON.stringify([scope, action, payload]);
        if (pending.current?.fingerprint !== fingerprint) {
          pending.current = { fingerprint, key: crypto.randomUUID() };
        }
        await request(family, action, { ...payload, key: pending.current.key });
        pending.current = null;
        await Promise.allSettled([reload(), refreshData(true)]);
      } finally {
        locked.current = false;
        setBusy(false);
      }
    },
    [scope, family, reminders, reload, refreshData],
  );

  const current = scope && result?.scope === scope ? result : undefined;
  return {
    ...(current?.data ?? empty),
    busy,
    mutate,
    reload,
    today: current?.today ?? artToday(),
    loading: !currentMember || !family || (allowed && !current),
    error:
      currentMember && family && !allowed
        ? "Manajemen ART tersedia untuk suami dan istri."
        : (current?.error ?? ""),
  };
}
