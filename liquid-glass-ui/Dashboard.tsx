import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  ChartNoAxesCombined,
  ChevronRight,
  Eye,
  EyeOff,
  House,
  LayoutGrid,
  Plus,
  Settings2,
  ShoppingBasket,
  Car,
  Utensils,
  PiggyBank,
  Wallet,
  X,
  ReceiptText,
  HeartPulse,
  type LucideIcon,
} from "lucide-react";
import { triggerHaptic } from "../lib/haptics";

type Theme = "light" | "dark";
type Material = "clear" | "tinted" | "solid";
type Panel =
  | "Tampilan"
  | "Tambah transaksi"
  | "Menu"
  | "Tagihan"
  | "Saku"
  | "Dompet"
  | "Laporan";
interface Budget {
  name: string;
  icon: LucideIcon;
  tone: string;
  used: number;
  limit: number;
}
interface Entry {
  name: string;
  amount: number;
  category: string;
}
const budgets: Budget[] = [
  {
    name: "Belanja rumah",
    icon: ShoppingBasket,
    tone: "green",
    used: 1250000,
    limit: 3000000,
  },
  {
    name: "Transportasi",
    icon: Car,
    tone: "blue",
    used: 625000,
    limit: 1000000,
  },
  {
    name: "Makan di luar",
    icon: Utensils,
    tone: "orange",
    used: 825000,
    limit: 750000,
  },
  {
    name: "Kesehatan",
    icon: HeartPulse,
    tone: "red",
    used: 350000,
    limit: 1000000,
  },
];
const shortcuts: [Panel, LucideIcon, string][] = [
  ["Saku", PiggyBank, "violet"],
  ["Dompet", Wallet, "blue"],
  ["Tagihan", ReceiptText, "orange"],
  ["Laporan", ChartNoAxesCombined, "green"],
];
const initial: Entry[] = [
  { name: "Belanja bulanan", amount: 1250000, category: "Belanja rumah" },
  { name: "Bensin", amount: 625000, category: "Transportasi" },
  { name: "Makan keluarga", amount: 825000, category: "Makan di luar" },
  { name: "Klinik", amount: 350000, category: "Kesehatan" },
];

function preference<T extends string>(key: string, values: T[]): T {
  try {
    return (
      values.find(
        (value) => value === localStorage.getItem("lg-demo." + key),
      ) ?? values[0]
    );
  } catch {
    return values[0];
  }
}

function Sheet({
  title,
  close,
  children,
}: {
  title: Panel;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const start = useRef(0);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="heading"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <article>
        <div
          className="handle"
          aria-hidden
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = e.clientY;
          }}
          onPointerUp={(e) => {
            if (e.clientY - start.current > 90) close();
          }}
        />
        <div className="row">
          <h2 id="heading">{title}</h2>
          <button aria-label="Tutup" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </article>
    </dialog>
  );
}

function Dashboard() {
  const [theme, setTheme] = useState(() =>
    preference<Theme>("theme", ["light", "dark"]),
  );
  const [material, setMaterial] = useState(() =>
    preference<Material>("material", ["tinted", "clear", "solid"]),
  );
  const [hidden, hide] = useState(false);
  const [panel, open] = useState<Panel | null>(null);
  const [history, showHistory] = useState(false);
  const [entries, setEntries] = useState(initial);
  const dock = useRef<HTMLDivElement>(null);
  const spent = entries.reduce((sum, item) => sum + item.amount, 0);
  const money = (n: number) =>
    hidden ? "••••••" : "Rp" + n.toLocaleString("id-ID");
  useLayoutEffect(() => {
    Object.assign(document.documentElement.dataset, { theme, material });
    try {
      localStorage.setItem("lg-demo.theme", theme);
      localStorage.setItem("lg-demo.material", material);
    } catch {
      /* Session-only preferences when storage is disabled. */
    }
  }, [theme, material]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      document.documentElement.style.setProperty(
        "--dock-height",
        entry.target.getBoundingClientRect().height + "px",
      );
    });
    observer.observe(dock.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <main
      onClick={(e) => {
        if ((e.target as Element).closest("button")) triggerHaptic();
      }}
    >
      <header className="row">
        <div className="avatar">AR</div>
        <div className="grow">
          <small>Sabtu, 2 Januari 2027</small>
          <h1>Halo, Aruna</h1>
        </div>
        <button
          className="glass"
          aria-label="Tampilan"
          onClick={() => open("Tampilan")}
        >
          <Settings2 />
        </button>
      </header>
      <section className="hero">
        <div className="label">
          Saldo keluarga{" "}
          <button
            aria-label={hidden ? "Tampilkan nominal" : "Sembunyikan nominal"}
            onClick={() => hide(!hidden)}
          >
            {hidden ? <EyeOff /> : <Eye />}
          </button>
        </div>
        <strong>{money(11500000 - spent)}</strong>
        <div className="stats">
          <div>
            <span>
              <ArrowDownLeft />
              Pemasukan
            </span>
            <b>{money(11500000)}</b>
          </div>
          <div>
            <span>
              <ArrowUpRight />
              Pengeluaran
            </span>
            <b>{money(spent)}</b>
          </div>
        </div>
      </section>
      <button className="reminder row" onClick={() => open("Tagihan")}>
        <Bell />
        Listrik jatuh tempo besok
        <ChevronRight />
      </button>
      <div className="quick">
        {shortcuts.map(([name, Icon, tone]) => (
          <button key={name} onClick={() => open(name)}>
            <i className={tone}>
              <Icon />
            </i>
            {name}
          </button>
        ))}
      </div>
      <div className="tabs" data-second={history}>
        {["Anggaran", "Riwayat"].map((name, i) => (
          <button
            key={name}
            aria-pressed={history === !!i}
            onClick={() => showHistory(!!i)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="row period">
        <h2>{history ? "Transaksi" : "Pos anggaran"}</h2>
        <small>Januari 2027</small>
      </div>
      <section className="list">
        {history
          ? entries.map((entry, i) => (
              <div className="item row" key={i}>
                <div>
                  <b>{entry.name}</b>
                  <small>{entry.category}</small>
                </div>
                <b>−{money(entry.amount)}</b>
              </div>
            ))
          : budgets.map(({ name, icon: Icon, tone, limit, used }) => {
              const total =
                used +
                entries
                  .slice(0, entries.length - initial.length)
                  .reduce(
                    (sum, e) => sum + (e.category === name ? e.amount : 0),
                    0,
                  );
              const over = total > limit;
              return (
                <div className="item row" key={name}>
                  <i className={tone}>
                    <Icon />
                  </i>
                  <div className="grow">
                    <div className="row wrap">
                      <b>{name}</b>
                      <small className={over ? "danger" : ""}>
                        {over
                          ? "Melebihi batas"
                          : Math.round((total / limit) * 100) + "%"}
                      </small>
                    </div>
                    <div
                      aria-hidden
                      className={"track " + (over ? "red" : tone)}
                    >
                      <div
                        style={{
                          width: Math.min(100, (total / limit) * 100) + "%",
                        }}
                      />
                    </div>
                    <small>
                      {money(total)} dari {money(limit)}
                    </small>
                  </div>
                </div>
              );
            })}
      </section>
      <footer>CatatKeluarga · Data simulasi</footer>
      <div className="bar" ref={dock}>
        <nav className="glass dock" aria-label="Utama">
          <button
            aria-current="page"
            onClick={() => window.scrollTo({ top: 0 })}
          >
            <House />
            Home
          </button>
          <button onClick={() => open("Menu")}>
            <LayoutGrid />
            Menu
          </button>
        </nav>
        <button
          className="add"
          aria-label="Tambah transaksi"
          onClick={() => open("Tambah transaksi")}
        >
          <Plus />
        </button>
      </div>
      {panel && (
        <Sheet title={panel} close={() => open(null)}>
          {panel === "Tampilan" ? (
            <>
              <h3>Tema</h3>
              <div className="choices">
                {(["light", "dark"] as const).map((t) => (
                  <button
                    key={t}
                    aria-pressed={theme === t}
                    onClick={() => setTheme(t)}
                  >
                    {t === "light" ? "Terang" : "Gelap"}
                  </button>
                ))}
              </div>
              <h3>Material</h3>
              <div className="choices">
                {(["clear", "tinted", "solid"] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={material === m}
                    onClick={() => setMaterial(m)}
                  >
                    {m[0].toUpperCase() + m.slice(1)}
                  </button>
                ))}
              </div>
              <p>
                Preferensi tersimpan di perangkat ini. Jika transparansi
                dibatasi, tampilan otomatis memakai Solid.
              </p>
            </>
          ) : panel === "Tambah transaksi" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const category = String(data.get("category"));
                setEntries([
                  {
                    category,
                    name: "Pengeluaran",
                    amount: Number(data.get("amount")),
                  },
                  ...entries,
                ]);
                open(null);
                showHistory(true);
              }}
            >
              <p>
                Simulasi pengeluaran. Data akan direset saat halaman dimuat
                ulang.
              </p>
              <label>
                Pos anggaran
                <select name="category">
                  {budgets.map((b) => (
                    <option key={b.name}>{b.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Nominal (Rp)
                <input
                  type="text"
                  inputMode="numeric"
                  name="amount"
                  pattern="[1-9][0-9]{0,9}"
                  placeholder="0"
                  required
                />
              </label>
              <button className="save">Simpan simulasi</button>
            </form>
          ) : panel === "Menu" ? (
            <>
              {(
                [...shortcuts.map(([name]) => name), "Tampilan"] as Panel[]
              ).map((name) => (
                <button
                  className="row link"
                  key={name}
                  onClick={() => open(name)}
                >
                  {name}
                  <ChevronRight />
                </button>
              ))}
            </>
          ) : (
            <p>
              {
                {
                  Tagihan: "Listrik · 3 Januari 2027",
                  Saku: "Dana liburan",
                  Dompet: "Saldo keluarga",
                  Laporan: "Pengeluaran Januari",
                }[panel]
              }
              <br />
              <b>
                {money(
                  {
                    Tagihan: 325000,
                    Saku: 1500000,
                    Dompet: 11500000 - spent,
                    Laporan: spent,
                  }[panel],
                )}
              </b>
            </p>
          )}
        </Sheet>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Dashboard />);
