"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { Settings2, X } from "lucide-react";
import { useModalBackHandler } from "@/lib/hooks/useModalBackHandler";

const themes = { light: "Terang", dark: "Gelap" };
const materials = { tinted: "Tinted", clear: "Clear", solid: "Solid" };
interface Preferences {
  theme: keyof typeof themes;
  material: keyof typeof materials;
}
interface AppearanceState {
  preferences: Preferences;
  update: (change: Partial<Preferences>) => void;
}

const Appearance = createContext<AppearanceState | null>(null);
const storageKey = "catatkeluarga.appearance.v2";

function readPreferences(): Preferences {
  const defaults: Preferences = { theme: "light", material: "tinted" };
  if (typeof window === "undefined") return defaults;
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    return {
      theme: value?.theme === "dark" ? "dark" : "light",
      material:
        value?.material === "clear" || value?.material === "solid"
          ? value.material
          : "tinted",
    };
  } catch {
    return defaults;
  }
}

// AppProvider mounts the shell after client authentication, before the first dashboard paint.
export function AppearanceShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const moduleName = path.split("/")[1] || "home";
  const print = /\/(print|cetak)\/?$/.test(path);
  const [preferences, setPreferences] = useState(readPreferences);
  function update(change: Partial<Preferences>) {
    const next = { ...preferences, ...change };
    setPreferences(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Private browsing can limit persistence. Keep the in-memory selection.
    }
  }
  return (
    <Appearance.Provider value={print ? null : { preferences, update }}>
      <div
        className="shell"
        data-module={print ? undefined : moduleName}
        data-ui-version={print ? undefined : "2"}
        data-theme={print ? undefined : preferences.theme}
        data-material={print ? undefined : preferences.material}
      >
        {children}
      </div>
    </Appearance.Provider>
  );
}

export function AppearanceButton() {
  const state = useContext(Appearance);
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const start = useRef<number | null>(null);
  function close() {
    ref.current?.close();
    setOpen(false);
  }
  useModalBackHandler({ isOpen: open, onClose: close });
  if (!state) return null;
  const { preferences, update } = state;
  return (
    <>
      <button
        type="button"
        className="theme-btn"
        aria-label="Tampilan"
        aria-haspopup="dialog"
        onClick={() => {
          ref.current?.showModal();
          setOpen(true);
        }}
      >
        <Settings2 size={21} strokeWidth={1.75} />
      </button>
      <dialog
        ref={ref}
        className="appearance-sheet"
        aria-labelledby="appearance-title"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className="appearance-content">
          <div
            className="appearance-handle"
            aria-hidden
            onPointerDown={(e) => {
              start.current = e.clientY;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerCancel={() => {
              start.current = null;
            }}
            onPointerUp={(e) => {
              if (start.current !== null && e.clientY - start.current > 90)
                close();
              start.current = null;
            }}
          />
          <div className="appearance-title">
            <h2 id="appearance-title">Tampilan aplikasi</h2>
            <button type="button" aria-label="Tutup tampilan" onClick={close}>
              <X size={21} />
            </button>
          </div>
          <fieldset>
            <legend>Tema</legend>
            <div>
              {(Object.keys(themes) as Preferences["theme"][]).map((theme) => (
                <button
                  type="button"
                  key={theme}
                  aria-pressed={preferences.theme === theme}
                  onClick={() => update({ theme })}
                >
                  {themes[theme]}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Material navigasi</legend>
            <div>
              {(Object.keys(materials) as Preferences["material"][]).map(
                (material) => (
                  <button
                    type="button"
                    key={material}
                    aria-pressed={preferences.material === material}
                    onClick={() => update({ material })}
                  >
                    {materials[material]}
                  </button>
                ),
              )}
            </div>
          </fieldset>
          <p>
            Jika perangkat membatasi transparansi, navigasi otomatis memakai
            Solid.
          </p>
        </div>
      </dialog>
    </>
  );
}
