// Mount production components with synthetic balances and no application session.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium, webkit } from "playwright";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const root = resolve("..");
const from = resolve(root, "app/globals.css");
const base = (
  await postcss([tailwind({ base: root })]).process(
    await readFile(from, "utf8"),
    { from },
  )
).css;
const css = await readFile(resolve(root, "app/liquid-glass.css"), "utf8");
const logo = await readFile(resolve(root, "public/logo-icon.png"));
await mkdir("evidence", { recursive: true });

async function fixture(enabled) {
  const result = await build({
    stdin: {
      loader: "tsx",
      resolveDir: root,
      contents: `
      import {createRoot} from "react-dom/client";
      import {useState} from "react";
      import {PilotShell} from "./components/Dashboard/Appearance";
      import AppHeader from "./components/Dashboard/AppHeader";
      import Budget from "./components/Dashboard/BudgetSummaryCard";
      import Quick from "./components/Dashboard/QuickMenuGrid";
      import Tabs from "./components/Dashboard/ContentTabs";
      import Pos from "./components/Dashboard/PosCard";
      import BottomNav from "./components/BottomNav";
      function Demo() {
        const [hidden,hide]=useState(false);
        const [tab,setTab]=useState("pos");
        const children=<><main id="pg-dash" className="dash-main">
          <AppHeader cycleLabel="1–31 Jan 2027"/>
          <Budget sisaBudget={8450000} totalBudget={11500000} dayInCycleStr="Hari ke-2" isHideNominal={hidden} onToggleHideNominal={()=>hide(!hidden)}/>
          <Quick/><Tabs activeTab={tab} onTabChange={setTab}/>
          {tab==="pos" && <section className="pos-grid">{["Belanja","Transportasi","Dana liburan","Kesehatan","Pendidikan","Tabungan"].map((name,id)=>
            <Pos key={id} isHideNominal={hidden} pos={{id,name,icon:"wallet",is_goal:id===2,goal_target:3000000,current_balance:id===1?-125000:840000,monthly_target:1000000}}/>
          )}</section>}
        </main><BottomNav/></>;
        return ${enabled ? "<PilotShell>{children}</PilotShell>" : '<div className="shell">{children}</div>'};
      }
      createRoot(document.getElementById("root")).render(<Demo/>);
    `,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    tsconfig: resolve(root, "tsconfig.json"),
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_LIQUID_GLASS": JSON.stringify(String(enabled)),
    },
    plugins: [
      {
        name: "fixture",
        setup(b) {
          b.onResolve(
            { filter: /^(next\/(navigation|link)|@\/lib\/store)$/ },
            ({ path }) => ({ path, namespace: "mock" }),
          );
          b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            loader: "tsx",
            resolveDir: root,
            contents: `
        export function usePathname(){return "/"}
        export function useApp(){return {quickMenuItems:[],menuIconOverrides:{}}}
        export default function Link(props){return <a {...props}/>}
      `,
          }));
        },
      },
    ],
  });
  return result.outputFiles[0].text;
}
const scripts = [await fixture(false), await fixture(true)];
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(
    engine === chromium ? { channel: "chrome" } : {},
  );
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let enabled = false,
      includeCss = false;
    await page.route("**/*", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/logo-icon.png")
        return route.fulfill({ contentType: "image/png", body: logo });
      if (path === "/fixture.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: scripts[Number(enabled)],
        });
      if (path !== "/") return route.abort();
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="id" data-theme="light"><meta charset="utf-8"><style>${base}\n${includeCss ? css : ""}:root{--font-dm-sans:Arial}#root{display:contents}</style><body><div id="root"></div><script src="/fixture.js"></script></body></html>`,
      });
    });
    async function load() {
      await page.goto("http://localhost/");
      await page.locator(".pos-card").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
    }
    const snap = (name) =>
      page.screenshot({
        animations: "disabled",
        path: "evidence/pilot-" + engine.name() + "-" + name + ".png",
      });
    await load();
    const before = await snap("baseline");
    includeCss = true;
    await load();
    assert.ok(before.equals(await snap("off")), "OFF changed baseline");
    enabled = true;
    await load();
    const dock = page.locator(".home-dock nav");
    const blur = () =>
      dock.evaluate((el) => getComputedStyle(el).backdropFilter);
    const button = (name) => page.getByRole("button", { name, exact: true });
    for (const width of [320, 360, 375, 390, 430, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(
        await page
          .locator("#pg-dash")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await snap(width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.match(await blur(), /blur/);
    assert.equal(
      await page
        .getByRole("link", { name: "Tambah transaksi" })
        .getAttribute("href"),
      "/input",
    );
    assert.equal(
      await page.getByRole("link", { name: "Setting" }).getAttribute("href"),
      "/manager",
    );
    await button("Sembunyikan saldo").click();
    assert.doesNotMatch(
      await page.locator("body").ariaSnapshot(),
      /8\.450\.000|840\.000|125\.000|11\.500\.000/,
    );
    await button("Tampilan").click();
    await button("Gelap").click();
    await button("Solid").click();
    await snap("dialog");
    await page.goBack();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.reload();
    await page.locator('[data-theme="dark"][data-material="solid"]').waitFor();
    assert.equal(await blur(), "none");
    await button("Tampilan").click();
    await button("Clear").click();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.match(await blur(), /blur/);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await snap("dark");
    await page.getByRole("link", { name: "Home", exact: true }).click();
    assert.equal(await page.evaluate(() => scrollY), 0);
    if (engine === chromium) {
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
      });
      assert.equal(await blur(), "none");
      assert.equal(
        await page.locator(".shell").getAttribute("data-material"),
        "clear",
      );
    }
    await page.emulateMedia({ media: "print" });
    assert.equal(await dock.isVisible(), false);
    assert.deepEqual(errors, []);
    console.log(engine.name(), "pilot passed");
  } finally {
    await browser.close();
  }
}
