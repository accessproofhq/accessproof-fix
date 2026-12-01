import { MARKER } from "./report.js";
import { NAME, VERSION } from "./version.js";

export type CommentResult = "created" | "updated" | "skipped";

export interface CommentArgs {
  token: string;
  repository: string;
  issueNumber: number;
  body: string;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
}

const MAX_PAGES = 10;
/** The account the workflow's own GITHUB_TOKEN comments as. */
const ACTIONS_BOT = "github-actions[bot]";

type Comment = { id: number; body?: unknown; user?: { login?: unknown } | null };

/** The login of the token's account. The workflow token may not read /user, so it falls back to the Actions bot. */
async function ownLogin(base: string, headers: Record<string, string>, doFetch: typeof fetch): Promise<string> {
  try {
    const res = await doFetch(`${base}/user`, { headers });
    if (res.ok) {
      const user = (await res.json()) as { login?: unknown };
      if (typeof user.login === "string" && user.login) return user.login;
    }
  } catch {
    // Fall back below.
  }
  return ACTIONS_BOT;
}

/** Adds the report as one pull request comment, or updates the one an earlier run made. */
export async function upsertPrComment(args: CommentArgs): Promise<CommentResult> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(args.repository) || args.repository.includes("..")) {
    throw new Error(`Not a GitHub repository name (owner/name): ${args.repository}`);
  }
  if (!Number.isInteger(args.issueNumber) || args.issueNumber < 1) throw new Error(`Not a pull request number: ${args.issueNumber}`);
  const api = new URL(args.apiUrl ?? "https://api.github.com");
  if (api.protocol !== "https:") throw new Error("The GitHub API address must use https.");
  const base = api.href.replace(/\/+$/, "");
  const doFetch = args.fetchImpl ?? fetch;
  const headers = {
    Authorization: `Bearer ${args.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": `${NAME}/${VERSION}`,
    "Content-Type": "application/json",
  };
  const denied = (status: number) => status === 401 || status === 403 || status === 404;

  const marked: Comment[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const res = await doFetch(`${base}/repos/${args.repository}/issues/${args.issueNumber}/comments?per_page=100&page=${page}`, { headers });
    if (denied(res.status)) return "skipped";
    if (!res.ok) throw new Error(`GitHub answered ${res.status} when listing pull request comments.`);
    const comments = (await res.json()) as Comment[];
    marked.push(...comments.filter((c) => typeof c.body === "string" && c.body.startsWith(MARKER)));
    if (comments.length < 100) break;
  }
  // Anyone can post the marker, so only a comment this token's own account wrote is updated.
  let existing: number | undefined;
  if (marked.length > 0) {
    const login = await ownLogin(base, headers, doFetch);
    existing = marked.find((c) => c.user?.login === login)?.id;
  }

  const body = JSON.stringify({ body: args.body });
  const res =
    existing === undefined
      ? await doFetch(`${base}/repos/${args.repository}/issues/${args.issueNumber}/comments`, { method: "POST", headers, body })
      : await doFetch(`${base}/repos/${args.repository}/issues/comments/${existing}`, { method: "PATCH", headers, body });
  if (denied(res.status)) return "skipped";
  if (!res.ok) throw new Error(`GitHub answered ${res.status} when saving the pull request comment.`);
  return existing === undefined ? "created" : "updated";
}
