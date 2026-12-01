import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyBaseline, readBaseline } from "./baseline.js";
import type { CommentResult } from "./github.js";
import { shouldFail, toMarkdown, toText } from "./report.js";
import { resolveTarget, type Target } from "./targets.js";
import { IMPACTS, type BaselineNote, type FailOn, type ScanReport } from "./types.js";

export interface ActionDeps {
  /** The checked-out repository (GITHUB_WORKSPACE). */
  cwd: string;
  scan: (targets: Target[]) => Promise<ScanReport>;
  upsertComment: (args: { token: string; repository: string; issueNumber: number; body: string; apiUrl?: string }) => Promise<CommentResult>;
  log: (line: string) => void;
}

type Env = Record<string, string | undefined>;

export function parseFailOn(value: string): FailOn {
  const v = value.trim().toLowerCase();
  if (v === "none" || (IMPACTS as readonly string[]).includes(v)) return v as FailOn;
  throw new Error(`fail-on must be critical, serious, moderate, minor or none, not "${value}".`);
}

/** Escapes text for a workflow command, so a line break inside it cannot start another command. */
function commandData(text: string): string {
  return text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function pullRequestNumber(env: Env): number | undefined {
  if (env.GITHUB_EVENT_NAME !== "pull_request" && env.GITHUB_EVENT_NAME !== "pull_request_target") return undefined;
  if (!env.GITHUB_EVENT_PATH) return undefined;
  try {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) as { pull_request?: { number?: unknown } };
    const n = event.pull_request?.number;
    return typeof n === "number" ? n : undefined;
  } catch {
    return undefined;
  }
}

/** Runs inside the GitHub Action. Returns the exit code: 0 pass, 1 problems found, 2 could not run. */
export async function runAction(env: Env, deps: ActionDeps): Promise<number> {
  try {
    const failOn = parseFailOn(env.INPUT_FAIL_ON || "serious");
    const serve = env.INPUT_SERVE?.trim() || undefined;
    const list = (env.INPUT_URLS ?? "")
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (serve && list.length === 0) list.push("/");
    if (list.length === 0) throw new Error("Set the urls input to the pages to scan, or set serve to your built site folder.");
    const serveDir = serve ? resolve(deps.cwd, serve) : undefined;
    const targets = list.map((t) => resolveTarget(t, { cwd: deps.cwd, serveDir }));

    let report = await deps.scan(targets);
    let baseline: BaselineNote | undefined;
    const baselineInput = env.INPUT_BASELINE?.trim();
    if (baselineInput) {
      const file = resolve(deps.cwd, baselineInput);
      if (existsSync(file)) {
        const applied = applyBaseline(report, readBaseline(file));
        report = applied.report;
        baseline = { known: applied.known, fixed: applied.fixed };
      } else {
        deps.log(`No baseline file at ${baselineInput}, so every problem counts.`);
      }
    }

    const markdown = toMarkdown(report, { baseline });
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);

    // Page text must not run as workflow commands, so the runner is told to ignore commands while it prints.
    const stop = randomBytes(16).toString("hex");
    deps.log(`::stop-commands::${stop}`);
    deps.log(toText(report, { baseline }));
    deps.log(`::${stop}::`);

    const pr = pullRequestNumber(env);
    const commentOn = !/^(false|no|0|off)$/i.test(env.INPUT_COMMENT?.trim() ?? "true");
    if (commentOn && pr !== undefined && env.GITHUB_REPOSITORY) {
      if (!env.INPUT_TOKEN) {
        deps.log("No GitHub token, so no pull request comment. The job summary has the report.");
      } else {
        try {
          const result = await deps.upsertComment({
            token: env.INPUT_TOKEN,
            repository: env.GITHUB_REPOSITORY,
            issueNumber: pr,
            body: markdown,
            apiUrl: env.GITHUB_API_URL,
          });
          deps.log(
            result === "skipped"
              ? "The token may not comment here (as on pull requests from forks), so the report is in the job summary only."
              : `Pull request comment ${result}.`,
          );
        } catch (err) {
          deps.log(`::warning::${commandData(`Could not comment on the pull request: ${(err as Error).message}`)}`);
        }
      }
    }

    if (shouldFail(report, failOn)) {
      deps.log(`::error::Accessibility problems at or above "${failOn}" were found. See the job summary.`);
      return 1;
    }
    return 0;
  } catch (err) {
    deps.log(`::error::${commandData((err as Error).message)}`);
    return 2;
  }
}
