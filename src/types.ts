/** Most severe first. */
export const IMPACTS = ["critical", "serious", "moderate", "minor"] as const;
export type Impact = (typeof IMPACTS)[number];
export type FailOn = Impact | "none";
export type Level = "A" | "AA" | "AAA" | "best-practice";

/** One element that breaks a rule. Every field comes from the scanned page, so treat it as untrusted text. */
export interface FindingNode {
  target: string;
  html: string;
  summary: string;
}

export interface Finding {
  ruleId: string;
  impact: Impact;
  help: string;
  description: string;
  helpUrl: string;
  /** WCAG success criteria, such as "1.1.1". */
  wcag: string[];
  level: Level;
  /** A plain-words fix. */
  fix: string;
  nodes: FindingNode[];
}

export interface PageResult {
  url: string;
  /** For a page served from a local folder: the folder and path, such as "dist/about.html". */
  source?: string;
  title: string;
  findings: Finding[];
  passes: number;
  incomplete: number;
}

export interface ScanReport {
  tool: { name: string; version: string };
  engine: string;
  standard: string;
  scannedAt: string;
  pages: PageResult[];
}

export interface BaselineNote {
  known: number;
  fixed: number;
}
