import type { Finding, Impact, PageResult, ScanReport } from "../src/types.js";

export function finding(ruleId: string, impact: Impact, targets: string[], extra: Partial<Finding> = {}): Finding {
  return {
    ruleId,
    impact,
    help: `Help for ${ruleId}`,
    description: `Description of ${ruleId}`,
    helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${ruleId}`,
    wcag: ["1.1.1"],
    level: "A",
    fix: `Fix ${ruleId}`,
    nodes: targets.map((target) => ({ target, html: `<x id="${target}">`, summary: "Fix this" })),
    ...extra,
  };
}

export function page(url: string, findings: Finding[], title = "Page"): PageResult {
  return { url, title, findings, passes: 10, incomplete: 0 };
}

export function report(pages: PageResult[]): ScanReport {
  return {
    tool: { name: "accessproof-fix", version: "0.1.0" },
    engine: "axe-core 4.14.1",
    standard: "WCAG 2.2 A and AA",
    scannedAt: "2026-12-01T00:00:00.000Z",
    pages,
  };
}
