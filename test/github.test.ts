import { describe, expect, it } from "vitest";
import { upsertPrComment } from "../src/github.js";
import { MARKER } from "../src/report.js";

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
type Reply = { status: number; json?: unknown };

/** Answers by "METHOD path", so tests say what GitHub returns for each endpoint. */
function fakeGitHub(routes: Record<string, Reply>) {
  const calls: Call[] = [];
  const impl = async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    calls.push({ url: u.href, method, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: init?.body as string | undefined });
    const reply = routes[`${method} ${u.pathname}`] ?? { status: 500, json: { message: "unexpected" } };
    return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), { status: reply.status });
  };
  return { calls, impl: impl as typeof fetch };
}

const base = { token: "ghs_secret", repository: "acme/site", issueNumber: 7, body: `${MARKER}\nReport`, apiUrl: "https://api.github.com" };
const LIST = "GET /repos/acme/site/issues/7/comments";
const POST = "POST /repos/acme/site/issues/7/comments";
const bot = { login: "github-actions[bot]" };

describe("upsertPrComment", () => {
  it("creates a comment when none of ours exists", async () => {
    const gh = fakeGitHub({ [LIST]: { status: 200, json: [{ id: 1, body: "Nice work", user: { login: "dev" } }] }, [POST]: { status: 201, json: { id: 2 } } });
    expect(await upsertPrComment({ ...base, fetchImpl: gh.impl })).toBe("created");
    expect(gh.calls[0]!.url).toBe("https://api.github.com/repos/acme/site/issues/7/comments?per_page=100&page=1");
    const post = gh.calls.find((c) => c.method === "POST")!;
    expect(JSON.parse(post.body!)).toEqual({ body: base.body });
    expect(post.headers.authorization).toBe("Bearer ghs_secret");
    expect(gh.calls.every((c) => c.url.startsWith("https://api.github.com/"))).toBe(true);
  });

  it("updates its own earlier comment instead of adding another", async () => {
    const gh = fakeGitHub({
      [LIST]: { status: 200, json: [{ id: 1, body: "Nice", user: { login: "dev" } }, { id: 44, body: `${MARKER}\nold`, user: bot }] },
      "GET /user": { status: 403, json: { message: "Resource not accessible by integration" } },
      "PATCH /repos/acme/site/issues/comments/44": { status: 200, json: { id: 44 } },
    });
    expect(await upsertPrComment({ ...base, fetchImpl: gh.impl })).toBe("updated");
    expect(gh.calls.at(-1)!.method).toBe("PATCH");
  });

  it("matches the token's own login when it is a personal token", async () => {
    const gh = fakeGitHub({
      [LIST]: { status: 200, json: [{ id: 9, body: `${MARKER}\nold`, user: { login: "dev" } }] },
      "GET /user": { status: 200, json: { login: "dev" } },
      "PATCH /repos/acme/site/issues/comments/9": { status: 200, json: { id: 9 } },
    });
    expect(await upsertPrComment({ ...base, fetchImpl: gh.impl })).toBe("updated");
  });

  it("ignores a comment someone else planted with the marker", async () => {
    const gh = fakeGitHub({
      [LIST]: { status: 200, json: [{ id: 5, body: `${MARKER}\nplanted`, user: { login: "mallory" } }] },
      "GET /user": { status: 403 },
      [POST]: { status: 201, json: { id: 6 } },
    });
    expect(await upsertPrComment({ ...base, fetchImpl: gh.impl })).toBe("created");
    expect(gh.calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("skips quietly when the token may not comment, as on pull requests from forks", async () => {
    const gh = fakeGitHub({ [LIST]: { status: 200, json: [] }, [POST]: { status: 403, json: { message: "Resource not accessible by integration" } } });
    expect(await upsertPrComment({ ...base, fetchImpl: gh.impl })).toBe("skipped");
  });

  it("throws on other failures without leaking the token", async () => {
    const gh = fakeGitHub({ [LIST]: { status: 500, json: { message: "boom" } } });
    const err = await upsertPrComment({ ...base, fetchImpl: gh.impl }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("500");
    expect((err as Error).message).not.toContain("ghs_secret");
  });

  it("refuses a repository name that is not owner/name", async () => {
    const gh = fakeGitHub({});
    await expect(upsertPrComment({ ...base, repository: "../../evil", fetchImpl: gh.impl })).rejects.toThrow(/repository/);
    expect(gh.calls).toHaveLength(0);
  });
});
