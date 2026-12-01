import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const cli = join(root, "dist", "cli.js");
const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8", timeout: 60_000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

beforeAll(() => {
  if (!existsSync(cli)) throw new Error("dist/cli.js is missing: run npm run build first (npm run check does this).");
});

describe("accessproof-fix command line", () => {
  it("prints its version and help", () => {
    expect(run("--version").out.trim()).toBe(version);
    const help = run("--help");
    expect(help.code).toBe(0);
    expect(help.out).toContain("accessproof-fix scan");
  });

  it("fails the broken site with JSON findings", () => {
    const r = run("scan", "examples/broken-site", "--format", "json");
    expect(r.code).toBe(1);
    const report = JSON.parse(r.out) as { pages: Array<{ findings: Array<{ ruleId: string }> }> };
    expect(report.pages[0]!.findings.length).toBeGreaterThanOrEqual(8);
  });

  it("passes the fixed site and says what automated checks cannot cover", () => {
    const r = run("scan", "examples/fixed-site");
    expect(r.code).toBe(0);
    expect(r.out).toContain("No problems found by automated checks");
    expect(r.out).toContain("manual review");
  });

  it("lets a team adopt it on an old site with a baseline", () => {
    const file = join(mkdtempSync(join(tmpdir(), "apf-cli-")), "baseline.json");
    expect(run("baseline", "examples/broken-site", "--out", file).code).toBe(0);
    const r = run("scan", "examples/broken-site", "--baseline", file);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/known problems? hidden by the baseline/);
  });

  it("can report without failing, and writes Markdown to a file", () => {
    const out = join(mkdtempSync(join(tmpdir(), "apf-cli-")), "report.md");
    const r = run("scan", "examples/broken-site", "--fail-on", "none", "--format", "markdown", "--out", out);
    expect(r.code).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("image-alt");
  });

  it("exits 2 with a plain message for a target it cannot read", () => {
    const r = run("scan", "not a target");
    expect(r.code).toBe(2);
    expect(r.err).toContain("Cannot read target");
    const esc = run("scan", "bad\u001b[2J target");
    expect(esc.code).toBe(2);
    expect(esc.err).not.toContain("\u001b");
  });

  it("runs as an MCP server over stdio", async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd: root, stderr: "pipe" });
    const client = new Client({ name: "e2e", version: "1.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain("scan_accessibility");
    } finally {
      await client.close();
    }
  });
});
