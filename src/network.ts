import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { BrowserContext } from "playwright";

function ipv4Blocked(ip: string): boolean {
  const [a = 0, b = 0, c = 0] = ip.split(".").map(Number);
  if (a === 127) return false;
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/**
 * True for private, link-local, shared, reserved and multicast addresses, including cloud metadata services.
 * Loopback is allowed, because coding agents scan local dev servers.
 */
export function isBlockedAddress(address: string): boolean {
  let ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  // IPv4 inside IPv6 (mapped, NAT64 or compatible) is judged as the IPv4 address it carries.
  const embedded = /^(?:::ffff:|64:ff9b::|::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(ip);
  if (embedded?.[1]) ip = embedded[1];
  else if (embedded?.[2] && embedded[3]) {
    const hi = parseInt(embedded[2], 16);
    const lo = parseInt(embedded[3], 16);
    ip = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  const family = isIP(ip);
  if (family === 4) return ipv4Blocked(ip);
  if (family === 6) {
    if (ip === "::1") return false;
    if (ip === "::") return true;
    const first = parseInt(ip.split(":")[0] || "0", 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00;
  }
  return true;
}

/** Resolves a host name and says whether any of its addresses is blocked. */
export async function hostIsBlocked(hostname: string, cache = new Map<string, Promise<boolean>>()): Promise<boolean> {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(host)) return isBlockedAddress(host);
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  let blocked = cache.get(host);
  if (!blocked) {
    blocked = lookup(host, { all: true }).then(
      (addresses) => addresses.some((a) => isBlockedAddress(a.address)),
      () => false,
    );
    cache.set(host, blocked);
  }
  return blocked;
}

/** Aborts every request the browser makes to a blocked address. */
export async function guardPrivateNetworks(context: BrowserContext): Promise<void> {
  const cache = new Map<string, Promise<boolean>>();
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (/^(https?|wss?):$/.test(url.protocol) && (await hostIsBlocked(url.hostname, cache))) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
}
