/**
 * npm run screenshot -- --path <page> --out <file.png> [--as teacher] [--theme light|dark|both]
 *
 * Shoots a page of the running app (see docs/agents/run-locally.md) with headless Chrome.
 * With --as, it first logs in through the fake router (ROUTER_GATEWAY=fake). It always closes
 * the browser, also when a step fails. If the close fails, it stops the browser by its PID, never by name.
 * Exit codes: 0 = done, 1 = the shot failed, 2 = bad arguments.
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { FAKE_TEACHERS } from "../src/server/router-gateway/fake";
import { parseScreenshotArgs, SCREENSHOT_USAGE, type FakeTeacherName, type ScreenshotOptions } from "./lib/screenshot-options";
import { withBrowser } from "./lib/with-browser";

async function launch(options: ScreenshotOptions) {
  const browser: Browser = await puppeteer.launch({
    headless: true,
    ...(options.chromePath ? { executablePath: options.chromePath } : { channel: "chrome" }),
    defaultViewport: { width: options.width, height: options.height },
  });
  return { browser, pid: browser.process()?.pid, close: () => browser.close() };
}

/** Logs in as a fake teacher: /auth/login → the fake router's page → pick the teacher. */
async function loginAs(page: Page, base: string, name: FakeTeacherName) {
  const { userId, displayName } = FAKE_TEACHERS[name];
  await page.goto(`${base}/auth/login`, { waitUntil: "load" });
  const link = await page.$(`a[href*="code=fake.${userId}."]`);
  if (!link) {
    throw new Error(
      `No fake login for ${displayName} at ${page.url()}. Is the app running with ROUTER_GATEWAY=fake?`,
    );
  }
  await Promise.all([page.waitForNavigation({ waitUntil: "load" }), link.click()]);
  const landed = new URL(page.url());
  if (landed.searchParams.has("error")) throw new Error(`Login as ${displayName} failed: ${page.url()}`);
}

async function shoot(options: ScreenshotOptions): Promise<string[]> {
  return withBrowser(
    () => launch(options),
    async ({ browser }) => {
      const page = await browser.newPage();
      if (options.login) await loginAs(page, options.base, options.login);
      const written: string[] = [];
      for (const shot of options.shots) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: shot.theme }]);
        // networkidle2 allows the 看板's open live connection; plain "load" shoots 「載入中」.
        const response = await page.goto(`${options.base}${options.path}`, { waitUntil: "networkidle2" });
        if (response && !response.ok()) throw new Error(`${options.path} answered ${response.status()}.`);
        if (options.waitFor) await page.waitForSelector(options.waitFor, { timeout: 15_000 });
        // Hide the Next.js dev indicator: it is not part of the app.
        await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
        await page.evaluate(() => document.fonts.ready);
        const out = resolve(shot.out);
        mkdirSync(dirname(out), { recursive: true });
        await page.screenshot({ path: out as `${string}.png`, fullPage: options.fullPage }); // resolve() keeps .png
        written.push(out);
      }
      return written;
    },
  );
}

let options: ScreenshotOptions;
try {
  options = parseScreenshotArgs(process.argv.slice(2), process.env);
} catch (error) {
  console.error(`${(error as Error).message}\n\n${SCREENSHOT_USAGE}`);
  process.exit(2);
}

try {
  for (const file of await shoot(options)) console.log(`Wrote ${file}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
