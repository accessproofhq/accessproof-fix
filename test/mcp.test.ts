import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpServer } from "../src/mcp.js";
import { scan as realScan } from "../src/scan.js";
import type { ScanReport } from "../src/types.js";
import { finding, page, report } from "./helpers.js";

type Scan = typeof realScan;
let close: (() => Promise<void>) | undefined;

async function connect(scan: Scan) {
  const server = createMcpServer({ scan });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  close = async () => {
    await client.close();
    await server.close();
  };
  return client;
}

const text = (result: Awaited<ReturnType<Client["callTool"]>>) =>
  (result.content as Array<{ type: string; text: string }>).map((c) => c.text).join("\n");

afterEach(async () => {
  await close?.();
  close = undefined;
});

describe("MCP server", () => {
  it("offers the scan and explain tools", async () => {
    const client = await connect(realScan);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["explain_rule", "scan_accessibility"]);
  });

  it("scans a local folder in a real browser and hands back fixes, with page text marked untrusted", async () => {
    const client = await connect(realScan);
    const result = await client.callTool({ name: "scan_accessibility", arguments: { targets: ["examples/broken-site"] } });
    expect(result.isError).toBeFalsy();
    const out = text(result);
    expect(out).toContain("image-alt");
    expect(out).toContain("button-name");
    expect(out.toLowerCase()).toContain("untrusted");
  });

  it("refuses folders outside the working folder", async () => {
    const seen: unknown[] = [];
    const client = await connect((async (targets: unknown) => {
      seen.push(targets);
      return report([]);
    }) as Scan);
    const result = await client.callTool({ name: "scan_accessibility", arguments: { targets: [".."] } });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/working folder/);
    expect(seen).toHaveLength(0);
  });

  it("reports a scan failure as a tool error rather than crashing", async () => {
    const client = await connect((async () => {
      throw new Error("Could not load https://down.test/");
    }) as Scan);
    const result = await client.callTool({ name: "scan_accessibility", arguments: { targets: ["https://down.test/"] } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Could not load https://down.test/");
    expect(text(result).toLowerCase()).toContain("untrusted");
  });

  it("runs one scan at a time and blocks private networks", async () => {
    let active = 0;
    let most = 0;
    const options: unknown[] = [];
    const client = await connect((async (_targets: unknown, opts: unknown) => {
      options.push(opts);
      active += 1;
      most = Math.max(most, active);
      await new Promise((r) => setTimeout(r, 50));
      active -= 1;
      return report([]);
    }) as Scan);
    const call = () => client.callTool({ name: "scan_accessibility", arguments: { targets: ["https://a.test/"] } });
    await Promise.all([call(), call(), call()]);
    expect(most).toBe(1);
    expect(options[0]).toMatchObject({ blockPrivateNetworks: true });
  });

  it("explains a rule with its fix and WCAG criterion, and says when a rule is unknown", async () => {
    const fake: ScanReport = report([page("https://a.test/", [finding("label", "critical", ["#e"])])]);
    const client = await connect((async () => fake) as Scan);
    const known = text(await client.callTool({ name: "explain_rule", arguments: { rule_id: "image-alt" } }));
    expect(known).toContain("Images must have alternative text");
    expect(known).toContain("1.1.1");
    expect(known.toLowerCase()).toContain("alt");
    const unknown = await client.callTool({ name: "explain_rule", arguments: { rule_id: "no-such-rule" } });
    expect(unknown.isError).toBe(true);
  });
});
