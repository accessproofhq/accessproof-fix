import axe from "axe-core";
import { relative } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { guardPrivateNetworks, hostIsBlocked } from "./network.js";
import { normalizeAxeResults, type AxeLikeResults } from "./normalize.js";
import { serveDirectory } from "./serve.js";
import type { Target } from "./targets.js";
import type { PageResult, ScanReport } from "./types.js";
import { NAME, STANDARD, TAGS, VERSION } from "./version.js";

export interface ScanOptions {
  /** Page load timeout in milliseconds (default 30 seconds). */
  timeoutMs?: number;
  /** Time allowed for the checks on one page, in milliseconds (default 60 seconds). */
  checkTimeoutMs?: number;
  /** Refuse private network addresses, as for requests from coding agents. Loopback stays allowed. */
  blockPrivateNetworks?: boolean;
}

interface PageOptions {
  timeoutMs: number;
  checkTimeoutMs: number;
  blockPrivateNetworks: boolean;
}

type AxeRun = AxeLikeResults & { title: string };

/** The isolated world the checks run in: the page's own scripts cannot see or replace anything in it. */
const WORLD = "accessproof-fix";
const RUN = `axe.run(document, ${JSON.stringify({ runOnly: { type: "tag", values: TAGS }, resultTypes: ["violations"], iframes: false })})
  .then((r) => JSON.stringify({ url: location.href, title: document.title, violations: r.violations,
    passes: r.passes.map(() => 0), incomplete: r.incomplete.map(() => 0) }))`;

function firstLine(message: string): string {
  return message.split("\n")[0]?.trim() ?? message;
}

/** Rejects with message if work has not settled within ms. */
function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(message)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ chromiumSandbox: true });
  } catch (err) {
    const message = (err as Error).message;
    if (/Executable doesn't exist|playwright install/i.test(message)) {
      throw new Error("Chromium is not installed for Playwright. Run: npx playwright install chromium", { cause: err });
    }
    if (/sandbox|namespace|setuid/i.test(message)) {
      process.stderr.write("accessproof-fix: Chromium's sandbox is not available on this machine, so pages are checked without it.\n");
      return chromium.launch({ chromiumSandbox: false });
    }
    throw err;
  }
}

const privateNetwork = (url: string) => new Error(`${url} is on a private network, so it cannot be scanned from a coding agent.`);

/** Runs axe-core in an isolated world, so a page cannot fake, hide or rewrite the results. */
async function runAxe(context: BrowserContext, page: Page): Promise<AxeRun> {
  const cdp = await context.newCDPSession(page);
  try {
    const { frameTree } = await cdp.send("Page.getFrameTree");
    const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: WORLD });
    const loaded = await cdp.send("Runtime.evaluate", { expression: axe.source, contextId: executionContextId });
    if (loaded.exceptionDetails) throw new Error("axe-core could not start on this page.");
    const run = await cdp.send("Runtime.evaluate", { expression: RUN, contextId: executionContextId, awaitPromise: true, returnByValue: true });
    if (run.exceptionDetails || typeof run.result.value !== "string") throw new Error("axe-core could not check this page.");
    return JSON.parse(run.result.value) as AxeRun;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

async function scanPage(context: BrowserContext, url: string, opts: PageOptions): Promise<PageResult> {
  if (opts.blockPrivateNetworks && (await hostIsBlocked(new URL(url).hostname))) throw privateNetwork(url);
  const page = await context.newPage();
  try {
    let status: number | undefined;
    try {
      const response = await page.goto(url, { waitUntil: "load", timeout: opts.timeoutMs });
      status = response?.status();
    } catch (err) {
      throw new Error(`Could not load ${url}: ${firstLine((err as Error).message)}`, { cause: err });
    }
    // A redirect is not seen by the request guard, so the address the page ended on is checked too.
    if (opts.blockPrivateNetworks && (await hostIsBlocked(new URL(page.url()).hostname))) throw privateNetwork(page.url());
    if (status !== undefined && status >= 400) throw new Error(`Could not load ${url}: the server answered ${status}.`);
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    const seconds = Math.round(opts.checkTimeoutMs / 1000);
    const run = await withDeadline(runAxe(context, page), opts.checkTimeoutMs, `Checking ${url} took longer than ${seconds} seconds, so it was stopped.`);
    return normalizeAxeResults(run, run.title);
  } finally {
    await withDeadline(page.close(), 5_000, "close").catch(() => undefined);
  }
}

/** Scans each target in headless Chromium with axe-core. Local folders are served on 127.0.0.1 for the scan. */
export async function scan(targets: Target[], opts: ScanOptions = {}): Promise<ScanReport> {
  if (targets.length === 0) throw new Error("Nothing to scan: give at least one target.");
  const pageOpts: PageOptions = {
    timeoutMs: opts.timeoutMs ?? 30_000,
    checkTimeoutMs: opts.checkTimeoutMs ?? 60_000,
    blockPrivateNetworks: opts.blockPrivateNetworks ?? false,
  };
  const servers = new Map<string, { url: string; close: () => Promise<void> }>();
  let browser: Browser | undefined;
  try {
    const urls: Array<{ url: string; source?: string }> = [];
    for (const t of targets) {
      if ("url" in t) {
        urls.push({ url: t.url });
        continue;
      }
      let server = servers.get(t.dir);
      if (!server) {
        server = await serveDirectory(t.dir);
        servers.set(t.dir, server);
      }
      const folder = (relative(process.cwd(), t.dir) || ".").replace(/\\/g, "/");
      urls.push({ url: new URL(t.path.replace(/^\/+/, ""), server.url).href, source: `${folder}${t.path}` });
    }
    browser = await launch();
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 1280, height: 800 },
      serviceWorkers: pageOpts.blockPrivateNetworks ? "block" : "allow",
    });
    if (pageOpts.blockPrivateNetworks) await guardPrivateNetworks(context);
    const pages: PageResult[] = [];
    for (const { url, source } of urls) {
      const result = await scanPage(context, url, pageOpts);
      pages.push(source ? { ...result, source } : result);
    }
    return {
      tool: { name: NAME, version: VERSION },
      engine: `axe-core ${axe.version}`,
      standard: STANDARD,
      scannedAt: new Date().toISOString(),
      pages,
    };
  } finally {
    await browser?.close();
    await Promise.all([...servers.values()].map((s) => s.close()));
  }
}
