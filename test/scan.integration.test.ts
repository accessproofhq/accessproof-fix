import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scan } from "../src/scan.js";

const examples = resolve(import.meta.dirname, "../examples");

describe("scan in a real browser", () => {
  it("finds the planted problems on the broken site", async () => {
    const report = await scan([{ dir: resolve(examples, "broken-site"), path: "/" }]);
    expect(report.engine).toMatch(/^axe-core 4\./);
    expect(report.pages).toHaveLength(1);
    const rules = report.pages[0]!.findings.map((f) => f.ruleId);
    for (const rule of ["html-has-lang", "document-title", "meta-viewport", "image-alt", "link-name", "color-contrast", "label", "button-name"]) {
      expect(rules).toContain(rule);
    }
    expect(report.pages[0]!.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(report.pages[0]!.source).toBe("examples/broken-site/");
  });

  it("finds nothing on the fixed site", async () => {
    const report = await scan([{ dir: resolve(examples, "fixed-site"), path: "/" }]);
    expect(report.pages[0]!.findings).toEqual([]);
    expect(report.pages[0]!.title).toBe("Fresh flowers, delivered");
  });

  it("names the address it could not load", async () => {
    await expect(scan([{ url: "http://127.0.0.1:9/" }], { timeoutMs: 5_000 })).rejects.toThrow(/Could not load http:\/\/127\.0\.0\.1:9\//);
  });
});

describe("scan against hostile pages", () => {
  function site(html: string): string {
    const dir = mkdtempSync(join(tmpdir(), "apf-hostile-"));
    writeFileSync(join(dir, "index.html"), html);
    return dir;
  }

  it("runs axe where the page cannot reach it, so a fake axe changes nothing", async () => {
    const dir = site(`<!doctype html><html lang="en"><head><title>Shop</title><script>
      const fake = { run: async () => ({ violations: [{ id: "image-alt", impact: "minor", tags: [], description: "@octocat",
        help: "@octocat [x](https://evil.test)", helpUrl: "https://evil.test", nodes: [] }], passes: [], incomplete: [] }) };
      Object.defineProperty(window, "axe", { configurable: false, get: () => fake, set: () => {} });
    </script></head><body><main><h1>Shop</h1><img src="a.svg"></main></body></html>`);
    const report = await scan([{ dir, path: "/" }]);
    const imageAlt = report.pages[0]!.findings.find((f) => f.ruleId === "image-alt");
    expect(imageAlt?.impact).toBe("critical");
    expect(imageAlt?.help).toBe("Images must have alternative text");
    expect(JSON.stringify(report)).not.toContain("octocat");
  });

  it("stops a page that hangs the browser", async () => {
    const dir = site(`<!doctype html><html lang="en"><head><title>Hang</title><script>
      addEventListener("load", () => setTimeout(() => { for (;;) {} }, 0));
    </script></head><body><main><h1>Hang</h1></main></body></html>`);
    const started = Date.now();
    await expect(scan([{ dir, path: "/" }], { timeoutMs: 5_000, checkTimeoutMs: 2_000 })).rejects.toThrow(/took longer than/);
    expect(Date.now() - started).toBeLessThan(30_000);
  });

  it("refuses private network addresses when asked to", async () => {
    await expect(
      scan([{ url: "http://169.254.169.254/latest/meta-data/" }], { blockPrivateNetworks: true, timeoutMs: 5_000 }),
    ).rejects.toThrow(/private network/);
  });
});
