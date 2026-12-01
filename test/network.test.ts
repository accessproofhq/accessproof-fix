import { describe, expect, it } from "vitest";
import { isBlockedAddress } from "../src/network.js";

describe("isBlockedAddress", () => {
  it.each([
    "10.0.0.1",
    "172.16.5.4",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "[fe80::1]",
  ])("blocks the private or reserved address %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(["127.0.0.1", "127.8.8.8", "::1", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "[::1]"])(
    "allows loopback and public address %s",
    (ip) => {
      expect(isBlockedAddress(ip)).toBe(false);
    },
  );
});
