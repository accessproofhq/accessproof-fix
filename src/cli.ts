#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseFailOn, runAction } from "./action.js";
import { applyBaseline, createBaseline, readBaseline, writeBaseline } from "./baseline.js";
import { upsertPrComment } from "./github.js";
import { runMcpServer } from "./mcp.js";
import { oneLine, shouldFail, toJson, toMarkdown, toText } from "./report.js";
import { scan } from "./scan.js";
import { resolveTarget } from "./targets.js";
import type { BaselineNote } from "./types.js";
import { VERSION } from "./version.js";

const HELP = `accessproof-fix ${VERSION}: find accessibility problems and how to fix them.

Usage
  accessproof-fix scan <target...> [options]          Scan pages and print each problem with a fix
  accessproof-fix baseline <target...> --out <file>   Record today's problems so only new ones fail
  accessproof-fix mcp                                 Run as an MCP server for coding agents
  accessproof-fix action                              Run inside the GitHub Action

Targets are web addresses (https://example.com, localhost:3000), a built site folder (dist) or an HTML file.

Options
  --serve <dir>       Serve this folder; targets such as /about.html are paths inside it
  --format <format>   text (default), json or markdown
  --fail-on <impact>  critical, serious (default), moderate, minor or none
  --baseline <file>   Hide the known problems recorded in this baseline file
  --out <file>        Write the report (or the baseline) to this file
  --timeout <sec>     Page load timeout in seconds (default 30)
  -h, --help          Show this help
  -v, --version       Show the version

Exit codes: 0 nothing at or above --fail-on, 1 problems found, 2 could not run.
Automated checks find only part of accessibility problems. A manual review is still needed.
`;

/** Returns the exit code, or null while the MCP server keeps running. */
export async function main(argv: string[]): Promise<number | null> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      serve: { type: "string" },
      format: { type: "string", default: "text" },
      "fail-on": { type: "string", default: "serious" },
      baseline: { type: "string" },
      out: { type: "string" },
      timeout: { type: "string", default: "30" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    (values.help ? process.stdout : process.stderr).write(HELP);
    return values.help ? 0 : 2;
  }

  if (command === "mcp") {
    await runMcpServer();
    return null;
  }
  if (command === "action") {
    return runAction(process.env, {
      cwd: process.env.GITHUB_WORKSPACE ?? process.cwd(),
      scan: (targets) => scan(targets),
      upsertComment: (args) => upsertPrComment(args),
      log: (line) => process.stdout.write(`${line}\n`),
    });
  }
  if (command !== "scan" && command !== "baseline") throw new Error(`Unknown command "${command}". Run accessproof-fix --help.`);

  const format = values.format;
  if (format !== "text" && format !== "json" && format !== "markdown") throw new Error(`--format must be text, json or markdown, not "${format}".`);
  const failOn = parseFailOn(values["fail-on"]);
  const timeoutSec = Number(values.timeout);
  if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) throw new Error(`--timeout must be a number of seconds, not "${values.timeout}".`);

  const cwd = process.cwd();
  const serveDir = values.serve ? resolve(cwd, values.serve) : undefined;
  const inputs = rest.length === 0 && serveDir ? ["/"] : rest;
  if (inputs.length === 0) throw new Error(`Give at least one target, for example: accessproof-fix ${command} https://example.com`);
  const targets = inputs.map((t) => resolveTarget(t, { cwd, serveDir }));
  let report = await scan(targets, { timeoutMs: timeoutSec * 1000 });

  if (command === "baseline") {
    const file = resolve(cwd, values.out ?? ".accessproof-baseline.json");
    const baseline = createBaseline(report);
    writeBaseline(file, baseline);
    process.stdout.write(`Baseline with ${baseline.entries.length} known problems written to ${file}\n`);
    return 0;
  }

  let note: BaselineNote | undefined;
  if (values.baseline) {
    const applied = applyBaseline(report, readBaseline(resolve(cwd, values.baseline)));
    report = applied.report;
    note = { known: applied.known, fixed: applied.fixed };
  }
  const output = format === "json" ? toJson(report) : format === "markdown" ? toMarkdown(report, { baseline: note }) : toText(report, { baseline: note });
  if (values.out) {
    writeFileSync(resolve(cwd, values.out), output);
    process.stdout.write(toText(report, { baseline: note }));
    process.stdout.write(`Report written to ${resolve(cwd, values.out)}\n`);
  } else {
    process.stdout.write(output);
  }
  return shouldFail(report, failOn) ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== null) process.exitCode = code;
  },
  (err: unknown) => {
    // Error text can quote a page or an argument, so control characters are removed before it reaches the terminal.
    process.stderr.write(`accessproof-fix: ${oneLine(err instanceof Error ? err.message : String(err), 2000)}\n`);
    process.exitCode = 2;
  },
);
