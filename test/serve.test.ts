import { mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveDirectory } from "../src/serve.js";

const root = resolve(import.meta.dirname, "../examples/broken-site");

/** Sends a raw path, without the URL clean-up fetch would do, so traversal tricks reach the server as written. */
function get(base: string, path: string, headers: Record<string, string> = {}): Promise<{ status: number; type: string; body: string }> {
  const { hostname, port } = new URL(base);
  return new Promise((done, fail) => {
    const req = request({ hostname, port, path, method: "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => done({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body }));
    });
    req.on("error", fail);
    req.end();
  });
}

describe("serveDirectory", () => {
  let server: { url: string; close: () => Promise<void> };
  beforeAll(async () => {
    server = await serveDirectory(root);
  });
  afterAll(async () => {
    await server.close();
  });

  it("listens on the loopback address only", () => {
    expect(new URL(server.url).hostname).toBe("127.0.0.1");
  });

  it("serves index.html for the folder and files with their type", async () => {
    const home = await get(server.url, "/");
    expect(home.status).toBe(200);
    expect(home.type).toContain("text/html");
    expect(home.body).toContain("<form");
    const logo = await get(server.url, "/logo.svg?v=2");
    expect(logo.status).toBe(200);
    expect(logo.type).toContain("image/svg+xml");
  });

  it("answers only requests addressed to itself, so a rebound domain cannot read it", async () => {
    expect((await get(server.url, "/", { Host: "evil.example" })).status).not.toBe(200);
  });

  it("answers 404 for a missing file", async () => {
    expect((await get(server.url, "/missing.html")).status).toBe(404);
  });

  it.each(["/../fixed-site/index.html", "/%2e%2e/fixed-site/index.html", "/..%2ffixed-site/index.html", "/..%5cfixed-site%5cindex.html", "/%00", "//etc/passwd"])(
    "never serves a file outside the folder: %s",
    async (path) => {
      const res = await get(server.url, path);
      expect(res.status).not.toBe(200);
      expect(res.body).not.toContain("Get offers");
    },
  );
});

describe("serveDirectory and hidden files", () => {
  it("never serves dot files such as .env", async () => {
    const dir = mkdtempSync(join(tmpdir(), "apf-dot-"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>x</title>");
    writeFileSync(join(dir, ".env"), "SECRET=1");
    const s = await serveDirectory(dir);
    try {
      const res = await get(s.url, "/.env");
      expect(res.status).toBe(404);
      expect(res.body).not.toContain("SECRET");
      expect((await get(s.url, "/")).status).toBe(200);
    } finally {
      await s.close();
    }
  });
});
