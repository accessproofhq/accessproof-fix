import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveTarget } from "../src/targets.js";

const cwd = resolve(import.meta.dirname, "..");
const broken = resolve(cwd, "examples/broken-site");

describe("resolveTarget", () => {
  it("keeps web addresses and adds the scheme people leave out", () => {
    expect(resolveTarget("https://example.com", { cwd })).toEqual({ url: "https://example.com/" });
    expect(resolveTarget("http://example.com/a?b=1", { cwd })).toEqual({ url: "http://example.com/a?b=1" });
    expect(resolveTarget("example.com/pricing", { cwd })).toEqual({ url: "https://example.com/pricing" });
    expect(resolveTarget("localhost:3000", { cwd })).toEqual({ url: "http://localhost:3000/" });
    expect(resolveTarget("127.0.0.1:8080/x", { cwd })).toEqual({ url: "http://127.0.0.1:8080/x" });
  });

  it("serves a local folder or file", () => {
    expect(resolveTarget("examples/broken-site", { cwd })).toEqual({ dir: broken, path: "/" });
    expect(resolveTarget("examples/broken-site/index.html", { cwd })).toEqual({ dir: broken, path: "/index.html" });
  });

  it("reads paths against the served folder", () => {
    expect(resolveTarget("/about.html", { cwd, serveDir: broken })).toEqual({ dir: broken, path: "/about.html" });
  });

  it("refuses other schemes and things it cannot read", () => {
    expect(() => resolveTarget("file:///etc/passwd", { cwd })).toThrow(/http/);
    expect(() => resolveTarget("javascript:alert(1)", { cwd })).toThrow();
    expect(() => resolveTarget("not a target", { cwd })).toThrow(/Cannot read target/);
  });

  it("can keep local paths inside the working folder", () => {
    expect(() => resolveTarget(resolve(cwd, ".."), { cwd, insideCwd: true })).toThrow(/working folder/);
    expect(resolveTarget("examples/broken-site", { cwd, insideCwd: true })).toEqual({ dir: broken, path: "/" });
  });

  it("refuses network and device paths before touching them", () => {
    expect(() => resolveTarget("\\\\evil.example\\share", { cwd, insideCwd: true })).toThrow(/Network and device paths/);
    expect(() => resolveTarget("//evil.example/share", { cwd })).toThrow(/Network and device paths/);
  });

  it("checks where a link really points before serving it to an agent", () => {
    const work = mkdtempSync(join(tmpdir(), "apf-cwd-"));
    const outside = mkdtempSync(join(tmpdir(), "apf-out-"));
    symlinkSync(outside, join(work, "link"), "junction");
    expect(() => resolveTarget("link", { cwd: work, insideCwd: true })).toThrow(/working folder/);
  });
});
