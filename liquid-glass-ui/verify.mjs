import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { PNG } from "pngjs";

const url = new URL("index.html", import.meta.url).href;
const dir = fileURLToPath(new URL("evidence/", import.meta.url));
const compare = process.argv.includes("--compare");
const quick = process.argv.includes("--quick");
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const options = { viewport: { width: 390, height: 844 }, locale: "id-ID" };
const errors = [];
const samples = [];

async function load(context) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(4000);
  await page.goto(url);
  await page.locator(".dock").waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function snapshot(page, name) {
  await page.mouse.move(0, 0);
  const buffer = await page.screenshot({ animations: "disabled" });
  const file = dir + name + ".png";
  if (!compare) return writeFile(file, buffer);
  const a = PNG.sync.read(await readFile(file));
  const b = PNG.sync.read(buffer);
  if (a.width !== b.width || a.height !== b.height || !a.data.equals(b.data)) {
    await writeFile(dir + name + "-actual.png", buffer);
    errors.push("Snapshot mismatch: " + name);
  }
}

function luminance(rgb) {
  const [r, g, b] = rgb
    .map((value) => value / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Sample the composited backdrop behind each label with only its glyphs removed.
async function measureDock(page, theme, material) {
  const labels = await page.locator(".dock").evaluate((nav) => {
    const walker = document.createTreeWalker(nav, NodeFilter.SHOW_TEXT);
    const result = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width < 2) continue;
      const color = getComputedStyle(node.parentElement).color;
      result.push({
        label: node.textContent.trim(),
        rgb: color.match(/\d+/g).slice(0, 3).map(Number),
        x: Math.floor(box.x + box.width / 2),
        y: Math.floor(box.y + box.height / 2),
      });
    }
    return result;
  });
  assert.ok(labels.length >= 2, "Expected two dock labels");
  for (const backdrop of ["white", "black", "#ff6347"]) {
    const style = await page.addStyleTag({
      content:
        "html, body { background:" +
        backdrop +
        " !important } body * { visibility:hidden !important }" +
        ".dock, .dock * { visibility:visible !important; -webkit-text-fill-color:transparent !important }",
    });
    const image = PNG.sync.read(
      await page.screenshot({ animations: "disabled" }),
    );
    await style.evaluate((el) => el.remove());
    for (const { label, rgb, x, y } of labels) {
      const offset = (y * image.width + x) * 4;
      const background = Array.from(image.data.subarray(offset, offset + 3));
      const a = luminance(rgb),
        b = luminance(background);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      samples.push({
        theme,
        material,
        backdrop,
        label,
        rgb,
        background,
        ratio: +ratio.toFixed(2),
      });
      if (!(ratio >= 4.5))
        errors.push([theme, material, backdrop, label, ratio].join(" "));
    }
  }
}

async function scrollRun(page, duration) {
  return page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const distance = document.documentElement.scrollHeight - innerHeight;
        const frames = [];
        let start, last;
        function frame(now) {
          start ??= now;
          if (last !== undefined) frames.push(now - last);
          last = now;
          const phase = Math.min(1, (now - start) / ms);
          window.scrollTo({
            top: (distance * (1 - Math.cos(phase * Math.PI * 2))) / 2,
            behavior: "instant",
          });
          if (phase < 1) return requestAnimationFrame(frame);
          frames.sort((a, b) => a - b);
          resolve({
            distance,
            count: frames.length,
            p95ms: +frames[Math.ceil(frames.length * 0.95) - 1].toFixed(2),
            over25Percent: +(
              (100 * frames.filter((n) => n > 25).length) /
              frames.length
            ).toFixed(2),
          });
        }
        requestAnimationFrame(frame);
      }),
    duration,
  );
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const close = async (page) => {
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
};

try {
  const context = await browser.newContext({
    ...options,
    reducedMotion: "reduce",
  });
  const page = await load(context);
  for (const [width, height] of [
    [320, 700],
    [360, 800],
    [375, 812],
    [390, 844],
    [430, 932],
    [1280, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await snapshot(page, "home-" + width);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow " + width,
    );
  }
  await page.setViewportSize(options.viewport);
  const blurCount = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll("*")].filter(
          (el) => getComputedStyle(el).backdropFilter !== "none",
        ).length,
    );
  await page.setViewportSize({ width: 320, height: 650 });
  const zoom = await page.addStyleTag({ content: "html{font-size:200%}" });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await zoom.evaluate((el) => el.remove());
  await page.setViewportSize(options.viewport);
  await button(page, "Tambah transaksi").click();
  await page.getByLabel("Nominal (Rp)").fill("0");
  await button(page, "Simpan simulasi").click();
  assert.ok(await page.getByRole("dialog").isVisible());
  await page.getByLabel("Nominal (Rp)").fill("50000");
  await button(page, "Simpan simulasi").click();
  assert.match(await page.locator("body").innerText(), /8\.400\.000/);
  await page.reload();
  await button(page, "Sembunyikan nominal").click();
  assert.doesNotMatch(await page.locator("body").innerText(), /8\.450\.000/);
  assert.doesNotMatch(await page.locator("body").ariaSnapshot(), /8\.450\.000/);
  await snapshot(page, "private");
  await page
    .getByRole("button", { name: /nominal/i })
    .first()
    .click();
  assert.match(await page.locator("body").innerText(), /8\.450\.000/);

  for (const theme of ["light", "dark"]) {
    for (const material of ["tinted", "clear", "solid"]) {
      await button(page, "Tampilan").click();
      const sheet = page.getByRole("dialog");
      await button(sheet, theme === "light" ? "Terang" : "Gelap").click();
      await button(
        sheet,
        material[0].toUpperCase() + material.slice(1),
      ).click();
      assert.equal(await blurCount(), material === "tinted" ? 1 : 0);
      await snapshot(page, theme + "-" + material + "-sheet");
      await close(page);
      assert.ok(
        await button(page, "Tampilan").evaluate(
          (el) => el === document.activeElement,
        ),
      );
      await page.reload();
      await page
        .locator(
          "html[data-theme=" +
            theme +
            "][data-material=" +
            material +
            "] .dock",
        )
        .waitFor();
      assert.equal(await blurCount(), material === "solid" ? 0 : 2);
      await snapshot(page, theme + "-" + material);
      await measureDock(page, theme, material);
      await page.evaluate(() =>
        window.scrollTo({
          top: document.body.scrollHeight,
          behavior: "instant",
        }),
      );
      await snapshot(page, theme + "-" + material + "-end");
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" }),
      );
    }
  }
  await page.emulateMedia({ media: "print" });
  assert.equal(await blurCount(), 0);
  await snapshot(page, "print");
  await context.close();
  if (!compare)
    await writeFile(dir + "contrast.json", JSON.stringify(samples, null, 2));

  if (!quick) {
    const perf = await browser.newContext(options);
    const home = await load(perf);
    await scrollRun(home, 1000);
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await scrollRun(home, 10000));
    const median = (key) =>
      runs.map((run) => run[key]).sort((a, b) => a - b)[1];
    assert.ok(runs.every((run) => run.distance > 0));
    const report = {
      desktopChrome: browser.version(),
      platform: process.platform,
      ...options,
      method:
        "Headless desktop rAF, 1s warm-up, 3 x 10s Home scroll, no recording. No physical device or baseline.",
      runs,
      medianP95ms: median("p95ms"),
      medianOver25Percent: median("over25Percent"),
    };
    console.log(report);
    if (!compare)
      await writeFile(dir + "timing.json", JSON.stringify(report, null, 2));
    await perf.close();
  }

  const demo = await browser.newContext({
    ...options,
    ...(!compare && { recordVideo: { dir, size: options.viewport } }),
  });
  const screen = await load(demo);
  const video = screen.video();
  for (const name of ["Riwayat", "Anggaran"]) {
    await screen.getByText(name, { exact: true }).first().click({ delay: 180 });
    await screen.waitForTimeout(600);
  }
  await scrollRun(screen, 2400);
  await button(screen, "Tambah transaksi").click({ delay: 180 });
  await screen.getByRole("dialog").waitFor();
  await screen.waitForTimeout(900);
  await close(screen);
  await button(screen, "Tampilan").click({ delay: 180 });
  await button(screen.getByRole("dialog"), "Gelap").click({ delay: 180 });
  await screen.waitForTimeout(700);
  await close(screen);
  await screen.waitForTimeout(800);
  await demo.close();
  if (video) {
    await video.saveAs(dir + "interaction.webm");
    await video.delete();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Playwright OK. Minimum dock label contrast:",
    Math.min(...samples.map((x) => x.ratio)),
  );
} finally {
  await browser.close();
}
