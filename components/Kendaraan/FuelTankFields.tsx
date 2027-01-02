import { useId, useMemo } from "react";
import type { VehicleFuelLog } from "@/lib/types";
import { previewFuelEfficiency } from "@/lib/vehicle-utils";

export type TankState = Pick<VehicleFuelLog, "is_full_tank" | "missed_fill">;

interface Props {
  value: TankState;
  onChange: (value: TankState) => void;
  disabled: boolean;
  legacy?: boolean;
  preview?: {
    logs: VehicleFuelLog[];
    odometer: number;
    liters: number;
    deltaKm: number | null;
  };
}

export default function FuelTankFields({ value, onChange, disabled, legacy, preview }: Props) {
  const group = useId();
  const { is_full_tank: full, missed_fill: missed } = value;
  const { logs, odometer, liters, deltaKm } = preview ?? {};
  const efficiency = useMemo(() =>
    logs && odometer && liters && deltaKm && deltaKm > 0
      ? previewFuelEfficiency(logs, odometer, liters, full, missed)
      : null,
    [logs, odometer, liters, deltaKm, full, missed]
  );
  const options = legacy ? [false, true, null] : [false, true];

  return (
    <fieldset disabled={disabled} className="mb-4 min-w-0 text-xs text-dp-text disabled:opacity-60">
      <legend className="mb-2 font-bold">Kondisi tangki setelah pengisian</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={String(option)} className="flex min-h-11 flex-auto cursor-pointer items-center justify-center gap-2 rounded-xl border border-dp-border bg-dp-s1 px-3 font-semibold has-checked:border-da-primary has-checked:bg-da-primary-soft has-checked:text-da-navy">
            <input
              type="radio"
              name={group}
              className="size-4 accent-da-primary"
              checked={full === option}
              onChange={() => onChange({ ...value, is_full_tank: option })}
            />
            {option === null ? "Tidak diketahui" : option ? "Penuh" : "Sebagian"}
          </label>
        ))}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 py-2">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-da-primary"
          checked={missed}
          onChange={(e) => onChange({ ...value, missed_fill: e.target.checked })}
        />
        Ada pengisian sebelumnya yang lupa dicatat
      </label>
      <div aria-live="polite" className="space-y-1 leading-relaxed">
        {deltaKm != null && deltaKm > 0 && (
          <p>Jarak sejak pengisian terakhir <strong>{deltaKm.toLocaleString("id-ID")} km</strong></p>
        )}
        {missed ? (
          <p>Pengukuran dimulai ulang {full ? "dari pengisian ini" : "saat tangki diisi penuh lagi"}.</p>
        ) : efficiency !== null ? (
          <p>Konsumsi sejak tangki penuh terakhir <strong>{efficiency.toLocaleString("id-ID")} km/L</strong></p>
        ) : full ? (
          <p>Konsumsi dihitung antara dua pengisian penuh, termasuk semua liter yang dibeli di antaranya.</p>
        ) : (
          <p>Pengeluaran tetap dicatat. Konsumsi diperbarui saat tangki kembali penuh.</p>
        )}
      </div>
    </fieldset>
  );
}
