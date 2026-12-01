import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyBaseline, createBaseline, fingerprint, readBaseline, writeBaseline } from "../src/baseline.js";
import { finding, page, report } from "./helpers.js";

describe("fingerprint", () => {
  it("keys on the path, so preview and production hosts match", () => {
    expect(fingerprint("https://pr-12.preview.test/about?x=1#top", "image-alt", "img")).toBe(
      fingerprint("https://example.com/about", "image-alt", "img"),
    );
    expect(fingerprint("https://example.com/about", "image-alt", "img")).not.toBe(fingerprint("https://example.com/", "image-alt", "img"));
  });
});

describe("baseline", () => {
  const before = report([
    page("https://a.test/", [finding("image-alt", "critical", ["img.logo", "img.hero"]), finding("label", "critical", ["#email"])]),
  ]);

  it("records each known problem once, sorted", () => {
    const b = createBaseline(before, new Date("2026-12-01T00:00:00Z"));
    expect(b.version).toBe(1);
    expect(b.createdAt).toBe("2026-12-01T00:00:00.000Z");
    expect(b.entries).toEqual([...b.entries].sort());
    expect(new Set(b.entries).size).toBe(3);
  });

  it("hides known problems, keeps new ones and counts the fixed ones", () => {
    const b = createBaseline(before);
    const after = report([
      page("https://pr-3.preview.test/", [
        finding("image-alt", "critical", ["img.logo", "img.new"]),
        finding("button-name", "critical", ["button"]),
      ]),
    ]);
    const { report: left, known, fixed } = applyBaseline(after, b);
    const kept = left.pages[0]!.findings.map((f) => [f.ruleId, f.nodes.map((n) => n.target)]);
    expect(kept).toEqual([
      ["image-alt", ["img.new"]],
      ["button-name", ["button"]],
    ]);
    expect(known).toBe(1);
    expect(fixed).toBe(2);
  });

  it("round-trips through a file and rejects a file it cannot read", () => {
    const dir = mkdtempSync(join(tmpdir(), "apf-baseline-"));
    const file = join(dir, "baseline.json");
    const b = createBaseline(before);
    writeBaseline(file, b);
    expect(readFileSync(file, "utf8").endsWith("\n")).toBe(true);
    expect(readBaseline(file)).toEqual(b);

    writeFileSync(file, "{not json");
    expect(() => readBaseline(file)).toThrow(/baseline/i);
    writeFileSync(file, JSON.stringify({ version: 9, entries: [] }));
    expect(() => readBaseline(file)).toThrow(/baseline/i);
  });
});
