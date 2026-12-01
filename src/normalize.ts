import axe from "axe-core";
import { fixFor } from "./fixes.js";
import { IMPACTS, type Finding, type Impact, type Level, type PageResult } from "./types.js";

export { IMPACTS };

/** The parts of an axe-core result this tool reads. */
export interface AxeLikeResults {
  url: string;
  violations: Array<{
    id: string;
    impact?: string | null;
    tags: string[];
    description: string;
    help: string;
    helpUrl: string;
    nodes: Array<{ html: string; target: unknown[]; failureSummary?: string }>;
  }>;
  passes: unknown[];
  incomplete: unknown[];
}

const MAX_HTML = 300;

/** "wcag1410" becomes "1.4.10". Level tags such as "wcag21aa" are skipped. */
export function wcagCriteria(tags: string[]): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const m = /^wcag(\d)(\d)(\d+)$/.exec(tag);
    if (m) out.push(`${m[1]}.${m[2]}.${m[3]}`);
  }
  return out;
}

export function wcagLevel(tags: string[]): Level {
  if (tags.some((t) => /^wcag2\d?aaa$/.test(t))) return "AAA";
  if (tags.some((t) => /^wcag2\d?aa$/.test(t))) return "AA";
  if (tags.some((t) => /^wcag2\d?a$/.test(t))) return "A";
  return "best-practice";
}

function toImpact(value: string | null | undefined): Impact {
  return (IMPACTS as readonly string[]).includes(value ?? "") ? (value as Impact) : "moderate";
}

/** Frames are joined with " >> " and shadow roots with " >>> ". */
function selector(target: unknown[]): string {
  return target.map((part) => (Array.isArray(part) ? part.map(String).join(" >>> ") : String(part))).join(" >> ");
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

type RuleMeta = ReturnType<typeof axe.getRules>[number];
let rules: Map<string, RuleMeta> | undefined;

/** Rule text, links and tags come from the axe-core package in Node, never from the page. */
function ruleMeta(id: string): RuleMeta | undefined {
  rules ??= new Map(axe.getRules().map((r) => [r.ruleId, r]));
  return rules.get(id);
}

export function normalizeAxeResults(results: AxeLikeResults, title: string): PageResult {
  const findings: Finding[] = [];
  for (const v of results.violations) {
    const rule = ruleMeta(v.id);
    if (!rule) continue;
    findings.push({
      ruleId: rule.ruleId,
      impact: toImpact(v.impact),
      help: rule.help,
      description: rule.description,
      helpUrl: rule.helpUrl.split("?")[0] ?? rule.helpUrl,
      wcag: wcagCriteria(rule.tags),
      level: wcagLevel(rule.tags),
      fix: fixFor(rule.ruleId, rule.help),
      nodes: v.nodes.map((n) => ({
        target: selector(n.target),
        html: truncate(String(n.html), MAX_HTML),
        summary: typeof n.failureSummary === "string" ? n.failureSummary : "",
      })),
    });
  }
  findings.sort((a, b) => IMPACTS.indexOf(a.impact) - IMPACTS.indexOf(b.impact));
  return { url: results.url, title, findings, passes: results.passes.length, incomplete: results.incomplete.length };
}
