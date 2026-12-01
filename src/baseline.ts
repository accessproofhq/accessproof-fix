import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ScanReport } from "./types.js";

/** Known problems, so a team can adopt the check on an old site and fail only on new problems. */
export interface Baseline {
  version: 1;
  createdAt: string;
  entries: string[];
}

function pathOf(pageUrl: string): string {
  try {
    return new URL(pageUrl).pathname;
  } catch {
    return pageUrl;
  }
}

/** Keyed on the page path, not the host, so a preview deploy matches production. */
export function fingerprint(pageUrl: string, ruleId: string, target: string): string {
  return `${pathOf(pageUrl)} ${ruleId} ${target}`;
}

export function createBaseline(report: ScanReport, now: Date = new Date()): Baseline {
  const entries = new Set<string>();
  for (const page of report.pages) {
    for (const f of page.findings) for (const n of f.nodes) entries.add(fingerprint(page.url, f.ruleId, n.target));
  }
  return { version: 1, createdAt: now.toISOString(), entries: [...entries].sort() };
}

export function applyBaseline(report: ScanReport, baseline: Baseline): { report: ScanReport; known: number; fixed: number } {
  const known = new Set(baseline.entries);
  const seen = new Set<string>();
  const scannedPaths = new Set(report.pages.map((p) => pathOf(p.url)));
  let hidden = 0;
  const pages = report.pages.map((page) => ({
    ...page,
    findings: page.findings
      .map((f) => ({
        ...f,
        nodes: f.nodes.filter((n) => {
          const key = fingerprint(page.url, f.ruleId, n.target);
          if (!known.has(key)) return true;
          seen.add(key);
          hidden += 1;
          return false;
        }),
      }))
      .filter((f) => f.nodes.length > 0),
  }));
  const fixed = baseline.entries.filter((e) => scannedPaths.has(e.split(" ")[0] ?? "") && !seen.has(e)).length;
  return { report: { ...report, pages }, known: hidden, fixed };
}

export function readBaseline(file: string): Baseline {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Could not read the baseline file ${file}: ${(err as Error).message}`, { cause: err });
  }
  const b = data as Partial<Baseline> | null;
  if (!b || b.version !== 1 || !Array.isArray(b.entries) || !b.entries.every((e) => typeof e === "string")) {
    throw new Error(`${file} is not an AccessProof Fix baseline (version 1). Make a new one with: accessproof-fix baseline`);
  }
  return { version: 1, createdAt: String(b.createdAt ?? ""), entries: b.entries };
}

export function writeBaseline(file: string, baseline: Baseline): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
}
