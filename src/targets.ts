import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";

/** A web address, or a path inside a local folder that the scanner serves on the loopback address. */
export type Target = { url: string } | { dir: string; path: string };

export interface ResolveOptions {
  cwd: string;
  /** Folder to serve; targets that start with "/" are paths inside it. */
  serveDir?: string;
  /** Refuse local folders and files outside cwd, following links (used for requests from coding agents). */
  insideCwd?: boolean;
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?([/?#].*)?$/i;
const BARE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?([/?#]\S*)?$/i;
const NETWORK_PATH = /^[\\/]{2}/;

function webUrl(text: string): Target {
  const url = new URL(text);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`Only http and https addresses can be scanned: ${text}`);
  return { url: url.href };
}

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function resolveTarget(input: string, opts: ResolveOptions): Target {
  const raw = input.trim();
  if (!raw) throw new Error("Cannot read target: it is empty.");

  if (opts.serveDir && raw.startsWith("/")) return { dir: resolve(opts.cwd, opts.serveDir), path: raw };
  if (/^https?:\/\//i.test(raw)) return webUrl(raw);

  // Checked before any file system call: opening \\host\share on Windows would connect to that host.
  const local = resolve(opts.cwd, raw);
  if (NETWORK_PATH.test(raw) || NETWORK_PATH.test(local)) {
    throw new Error(`Network and device paths are not supported: ${raw}. Copy the site to a local folder first.`);
  }
  const outside = () => new Error(`${raw} is outside the working folder, so it cannot be scanned from here.`);
  const localIsPath = !LOCAL_HOST.test(raw) && !BARE_DOMAIN.test(raw);
  if (opts.insideCwd && localIsPath && !within(resolve(opts.cwd), local)) throw outside();

  if (existsSync(local)) {
    if (opts.insideCwd && !within(realpathSync(opts.cwd), realpathSync(local))) throw outside();
    if (statSync(local).isDirectory()) return { dir: local, path: "/" };
    return { dir: dirname(local), path: `/${encodeURIComponent(basename(local))}` };
  }

  if (LOCAL_HOST.test(raw)) return webUrl(`http://${raw}`);
  if (BARE_DOMAIN.test(raw)) return webUrl(`https://${raw}`);
  if (/^[a-z]:[\\/]/i.test(raw)) throw new Error(`Cannot read target "${raw}": no such folder or file.`);
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) throw new Error(`Only http and https addresses can be scanned: ${raw}`);
  throw new Error(`Cannot read target "${raw}": give a web address, a local folder or an HTML file.`);
}
