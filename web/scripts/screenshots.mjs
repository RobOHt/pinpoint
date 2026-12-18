// Visit every page of the built site in headless Chromium at desktop and mobile widths, take screenshots into
// web/screenshots/, and report console errors, failed requests, horizontal overflow and layout shift.
//
//   npm run build && npm run shots              serve dist with vite preview and check it
//   node scripts/screenshots.mjs --url=http://localhost:5173/pinpoint/   check a running server instead
//   npm run shots -- --axe                      also run the axe accessibility rules on every page
//
// Exits with status 1 when a page logs an error, a request fails, a page scrolls sideways, or (with --axe)
// a page breaks a serious or critical accessibility rule.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "screenshots");

const args = process.argv.slice(2);
const urlArg = args.find((a) => a.startsWith("--url="));
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const runAxe = args.includes("--axe");
const axeSource = runAxe ? await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8") : "";

// Optional files may be absent; a 404 for them is expected.
const OPTIONAL = [/\/data\/judge\.json$/, /\/data\/skill\.json$/];

const VIEWPORTS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, isMobile: false },
  { name: "mobile", viewport: { width: 390, height: 844 }, isMobile: true },
];

// The featured case, and the first element its overclaimed chart rewrote, from the data the site is built with.
async function featuredCase() {
  try {
    const index = JSON.parse(await readFile(path.join(root, "public", "data", "index.json"), "utf8"));
    const id = (index.cases.find((c) => c.featured) ?? index.cases[0]).id;
    const bundle = JSON.parse(await readFile(path.join(root, "public", "data", "cases", `${id}.json`), "utf8"));
    const over = bundle.charts?.granted_overclaim;
    const el = over?.generator?.overclaimed?.[0] ?? over?.rows?.[0]?.element ?? "1[a]";
    return { id, el };
  } catch {
    return { id: "EP14002581", el: "1[a]" };
  }
}
const FEATURED = await featuredCase();
const CASE = encodeURIComponent(FEATURED.id);

/** Each shot: a hash route, an optional interaction, and whether to capture the full page. */
const SHOTS = [
  { name: "overview", hash: "#/" },
  { name: "charts-rejected", hash: `#/charts/${CASE}/rejected` },
  { name: "charts-granted", hash: `#/charts/${CASE}/granted` },
  { name: "charts-overclaim", hash: `#/charts/${CASE}/overclaim` },
  {
    name: "charts-panel",
    hash: `#/charts/${CASE}/rejected`,
    full: false,
    act: async (page) => {
      await page.locator("button.pinpoint").nth(1).click();
      await page.locator("dialog.panel[open]").waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The support check's parts for an overclaimed element, opened from the address.
    name: "charts-support",
    hash: `#/charts/${CASE}/overclaim?el=${encodeURIComponent(FEATURED.el)}&c=0`,
    full: false,
    act: async (page) => {
      await page.locator("dialog.panel[open]").waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    name: "charts-picker",
    hash: `#/charts/${CASE}/rejected`,
    full: false,
    act: async (page) => {
      await page.locator(".combo__input").click();
      await page.locator(".combo__list:not([hidden])").waitFor();
      await page.waitForTimeout(200);
    },
  },
  {
    // The case list narrowed to the cases the pipeline got wrong.
    name: "charts-picker-wrong",
    hash: `#/charts/${CASE}/rejected`,
    full: false,
    act: async (page) => {
      await page.locator(".picker__filter select").selectOption("wrong");
      await page.locator(".combo__input").click();
      await page.locator(".combo__list:not([hidden])").waitFor();
      await page.waitForTimeout(200);
    },
  },
  { name: "faults", hash: "#/faults" },
  { name: "evals", hash: "#/evals" },
  { name: "try", hash: "#/try" },
  {
    name: "try-run",
    hash: "#/try",
    act: async (page) => {
      await page.getByRole("button", { name: "Load an example" }).click();
      await page.getByRole("button", { name: "Run the checks" }).click();
      await page.locator("#try-results").waitFor();
      await page.waitForTimeout(300);
    },
  },
  { name: "method", hash: "#/method" },
  { name: "skill", hash: "#/skill" },
  { name: "not-found", hash: "#/nowhere" },
];

async function main() {
  let server = null;
  let base;
  if (urlArg) {
    base = urlArg.slice("--url=".length);
  } else {
    server = await preview({ root, logLevel: "error", preview: { port: 4317, strictPort: false, host: "127.0.0.1", open: false } });
    base = server.resolvedUrls?.local?.[0];
    if (!base) throw new Error("vite preview did not report a URL");
  }
  if (!base.endsWith("/")) base += "/";
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch();
  const report = [];
  let problems = 0;

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: vp.viewport,
      deviceScaleFactor: 1,
      isMobile: vp.isMobile,
      hasTouch: vp.isMobile,
      reducedMotion: "reduce",
      // The site's content security policy blocks injected scripts; the axe audit needs to inject one.
      bypassCSP: runAxe,
    });
    await context.addInitScript(() => {
      window.__cls = 0;
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
        }).observe({ type: "layout-shift", buffered: true });
      } catch {
        // layout shift entries are not supported in this browser
      }
    });
    for (const shot of SHOTS) {
      if (only && !only.includes(shot.name)) continue;
      const page = await context.newPage();
      const errors = [];
      page.on("console", (msg) => {
        if (msg.type() === "error" || msg.type() === "warning") errors.push(`console.${msg.type()}: ${msg.text()}`);
      });
      page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
      page.on("requestfailed", (req) => errors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ""}`));
      page.on("response", (res) => {
        if (res.status() >= 400 && !OPTIONAL.some((re) => re.test(new URL(res.url()).pathname))) {
          errors.push(`http ${res.status()}: ${res.url()}`);
        }
      });
      const t0 = Date.now();
      await page.goto(base + shot.hash, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      const loadMs = Date.now() - t0;
      if (shot.act) await shot.act(page);
      await page.waitForLoadState("networkidle");
      const metrics = await page.evaluate(() => ({
        cls: window.__cls ?? 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        title: document.title,
        fonts: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family),
      }));
      let axe = [];
      if (runAxe) {
        await page.addScriptTag({ content: axeSource });
        axe = await page.evaluate(async () => {
          const r = await window.axe.run(document, { resultTypes: ["violations"] });
          return r.violations
            .filter((v) => v.impact === "serious" || v.impact === "critical")
            .map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
        });
        for (const a of axe) errors.push(`axe ${a}`);
      }
      const file = path.join(outDir, `${vp.name}-${shot.name}.png`);
      if (shot.full !== false) await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: file, fullPage: shot.full !== false });
      const overflowProblem = metrics.overflow > 1;
      if (errors.length || overflowProblem) problems++;
      report.push({
        viewport: vp.name,
        shot: shot.name,
        file: path.relative(root, file).replaceAll("\\", "/"),
        loadMs,
        cls: Number(metrics.cls.toFixed(4)),
        overflowPx: metrics.overflow,
        title: metrics.title,
        fonts: [...new Set(metrics.fonts)],
        errors,
      });
      const flag = errors.length || overflowProblem ? "PROBLEM" : "ok";
      console.log(
        `${flag.padEnd(7)} ${vp.name.padEnd(7)} ${shot.name.padEnd(16)} ${String(loadMs).padStart(5)} ms  cls ${metrics.cls.toFixed(3)}  overflow ${metrics.overflow}px`,
      );
      for (const e of errors) console.log(`        ${e}`);
      await page.close();
    }
    await context.close();
  }

  await browser.close();
  await writeFile(path.join(outDir, "report.json"), JSON.stringify({ base, report }, null, 2));
  if (server) await new Promise((r) => server.httpServer.close(r));
  console.log(problems ? `\n${problems} shot(s) with problems. See screenshots/report.json.` : "\nNo console errors, failed requests or overflow.");
  process.exit(problems ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
