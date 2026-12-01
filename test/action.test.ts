import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runAction, type ActionDeps } from "../src/action.js";
import { createBaseline, writeBaseline } from "../src/baseline.js";
import type { ScanReport } from "../src/types.js";
import type { Target } from "../src/targets.js";
import { finding, page, report } from "./helpers.js";

const cwd = resolve(import.meta.dirname, "..");

function setup(result: ScanReport, extraEnv: Record<string, string> = {}, event: unknown = { pull_request: { number: 12 } }) {
  const dir = mkdtempSync(join(tmpdir(), "apf-action-"));
  const summary = join(dir, "summary.md");
  writeFileSync(summary, "");
  const eventPath = join(dir, "event.json");
  writeFileSync(eventPath, JSON.stringify(event));
  const scanned: Target[][] = [];
  const comments: Array<{ body: string; issueNumber: number; repository: string; token: string }> = [];
  const logs: string[] = [];
  const deps: ActionDeps = {
    cwd,
    scan: async (targets) => {
      scanned.push(targets);
      return result;
    },
    upsertComment: async (args) => {
      comments.push(args);
      return "created";
    },
    log: (line) => logs.push(line),
  };
  const env = {
    INPUT_URLS: "https://a.test/\nhttps://a.test/about",
    INPUT_FAIL_ON: "serious",
    INPUT_COMMENT: "true",
    INPUT_TOKEN: "ghs_secret",
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_REPOSITORY: "acme/site",
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_API_URL: "https://api.github.com",
    ...extraEnv,
  };
  return { env, deps, scanned, comments, logs, summary, dir };
}

const failing = report([page("https://a.test/", [finding("image-alt", "critical", ["img"])])]);
const clean = report([page("https://a.test/", [])]);

describe("runAction", () => {
  it("scans each listed address, writes the job summary and comments on the pull request", async () => {
    const t = setup(failing);
    expect(await runAction(t.env, t.deps)).toBe(1);
    expect(t.scanned[0]).toEqual([{ url: "https://a.test/" }, { url: "https://a.test/about" }]);
    expect(readFileSync(t.summary, "utf8")).toContain("image-alt");
    expect(t.comments).toHaveLength(1);
    expect(t.comments[0]).toMatchObject({ issueNumber: 12, repository: "acme/site", token: "ghs_secret" });
    expect(t.logs.join("\n")).not.toContain("ghs_secret");
  });

  it("passes when nothing at or above the threshold is found", async () => {
    const t = setup(clean);
    expect(await runAction(t.env, t.deps)).toBe(0);
  });

  it("serves a built folder and accepts commas between paths", async () => {
    const t = setup(clean, { INPUT_URLS: "/, /about.html", INPUT_SERVE: "examples/fixed-site" });
    await runAction(t.env, t.deps);
    const dir = resolve(cwd, "examples/fixed-site");
    expect(t.scanned[0]).toEqual([
      { dir, path: "/" },
      { dir, path: "/about.html" },
    ]);
  });

  it("does not comment when asked not to, or outside a pull request", async () => {
    const off = setup(failing, { INPUT_COMMENT: "false" });
    await runAction(off.env, off.deps);
    expect(off.comments).toHaveLength(0);
    const push = setup(failing, { GITHUB_EVENT_NAME: "push" }, { ref: "refs/heads/main" });
    await runAction(push.env, push.deps);
    expect(push.comments).toHaveLength(0);
  });

  it("applies a baseline so only new problems fail the check", async () => {
    const t = setup(failing);
    const file = join(t.dir, "baseline.json");
    writeBaseline(file, createBaseline(failing));
    expect(await runAction({ ...t.env, INPUT_BASELINE: file }, t.deps)).toBe(0);
  });

  it("keeps error text from starting workflow commands", async () => {
    const t = setup(clean);
    t.deps.scan = async () => {
      throw new Error("boom\n::warning title=x::pwned\r\n::add-mask::abc %0A");
    };
    expect(await runAction(t.env, t.deps)).toBe(2);
    const lines = t.logs.join("\n").split(/\r?\n/);
    expect(lines.filter((l) => l.startsWith("::"))).toEqual([expect.stringMatching(/^::error::boom%0A::warning/)]);
    expect(t.logs.join("\n")).toContain("%250A");
  });

  it("explains a bad setup and exits 2", async () => {
    const t = setup(clean, { INPUT_URLS: "" });
    expect(await runAction(t.env, t.deps)).toBe(2);
    expect(t.logs.join("\n")).toMatch(/urls/i);
    const bad = setup(clean, { INPUT_FAIL_ON: "loud" });
    expect(await runAction(bad.env, bad.deps)).toBe(2);
  });
});
