import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MARKER, codeBlock, codeSpan, shouldFail, summarize, toAgentText, toMarkdown, toText } from "../src/report.js";
import MarkdownIt from "markdown-it";
import { finding, page, report } from "./helpers.js";

const longestBacktickRun = (s: string) => Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));

const md = new MarkdownIt({ html: true });

/** Renders Markdown the way GitHub would, then drops code, leaving only what readers see as live text and HTML. */
function liveHtml(markdown: string): string {
  return md
    .render(markdown)
    .replace(/<pre[\s\S]*?<\/pre>/g, "")
    .replace(/<code>[\s\S]*?<\/code>/g, "");
}

const tricky = fc.string({ unit: fc.constantFrom("`", "a", "\n", "\r", " ", "@", "<", ">", "/", "#", "|", "*", "_", "[", "]", "(", ")", "!") });

describe("codeBlock", () => {
  it("keeps any text intact inside a fence longer than its backtick runs", () => {
    fc.assert(
      fc.property(tricky, (s) => {
        const block = codeBlock(s);
        const fence = block.split("\n")[0]!.match(/^`+/)![0];
        expect(fence.length).toBeGreaterThan(longestBacktickRun(s));
        expect(fence.length).toBeGreaterThanOrEqual(3);
        expect(block).toContain(s.replace(/\r/g, ""));
        expect(block.endsWith(fence)).toBe(true);
      }),
    );
  });
});

describe("codeSpan", () => {
  it("is one line and fenced longer than its backtick runs", () => {
    fc.assert(
      fc.property(tricky, (s) => {
        const span = codeSpan(s);
        expect(span).not.toMatch(/[\r\n]/);
        const fence = span.match(/^`+/)![0];
        expect(fence.length).toBeGreaterThan(longestBacktickRun(s.replace(/\s+/g, " ")));
      }),
    );
  });
});

describe("summarize and shouldFail", () => {
  const r = report([
    page("https://a.test/", [finding("image-alt", "critical", ["img"]), finding("color-contrast", "serious", ["p", "span"])]),
    page("https://a.test/about", [finding("list", "minor", ["ul"])]),
  ]);

  it("counts affected elements by impact", () => {
    const s = summarize(r);
    expect(s.pages).toBe(2);
    expect(s.rules).toBe(3);
    expect(s.elements).toBe(4);
    expect(s.byImpact).toEqual({ critical: 1, serious: 2, moderate: 0, minor: 1 });
  });

  it("fails at or above the chosen impact", () => {
    expect(shouldFail(r, "critical")).toBe(true);
    expect(shouldFail(r, "minor")).toBe(true);
    expect(shouldFail(r, "none")).toBe(false);
    const onlyMinor = report([page("https://a.test/", [finding("list", "minor", ["ul"])])]);
    expect(shouldFail(onlyMinor, "serious")).toBe(false);
    expect(shouldFail(onlyMinor, "moderate")).toBe(false);
    expect(shouldFail(onlyMinor, "minor")).toBe(true);
  });
});

describe("toMarkdown", () => {
  it("starts with the comment marker and lists findings", () => {
    const md = toMarkdown(report([page("https://a.test/", [finding("image-alt", "critical", ["img"])])]));
    expect(md.startsWith(MARKER)).toBe(true);
    expect(md).toContain("image-alt");
    expect(md).toContain("Fix image-alt");
    expect(md).toContain("1 critical");
  });

  it("keeps text from the scanned page inside code, so it cannot mention people or break the comment", () => {
    const hostile = finding("image-alt", "critical", ["img"], {
      nodes: [{ target: "@octocat ``` </details>", html: "<img alt=\"@octocat\"> ``` </details>\n# Title", summary: "@octocat [x](https://evil.test)" }],
    });
    const live = liveHtml(toMarkdown(report([page("https://a.test/@octocat", [hostile], "@octocat </details> ```")])));
    expect(live).not.toContain("octocat");
    expect(live).not.toContain("</details>");
    expect(live).not.toContain("evil.test");
    expect(live).not.toContain(">Title<");
  });

  it("never lets any page text escape code, whatever it contains", () => {
    fc.assert(
      fc.property(tricky, tricky, tricky, tricky, (title, target, html, summary) => {
        const hostile = finding("label", "serious", [], { nodes: [{ target: `zq${target}`, html: `zq${html}`, summary: `zq${summary}` }] });
        const markdown = toMarkdown(report([page("https://a.test/", [hostile], `zq${title}`)]));
        expect(liveHtml(markdown)).not.toContain("zq");
      }),
      { numRuns: 300 },
    );
  });

  it("stays under the GitHub comment limit with a note when cut", () => {
    const many = Array.from({ length: 400 }, (_, i) => finding(`rule-${i}`, "serious", Array.from({ length: 20 }, (_, j) => `#el-${i}-${j}`)));
    const md = toMarkdown(report([page("https://a.test/", many)]));
    expect(md.length).toBeLessThanOrEqual(60_000);
    expect(md).toContain("cut short");
  });

  it("never claims the page is compliant", () => {
    const md = toMarkdown(report([page("https://a.test/", [])]));
    expect(md.toLowerCase()).not.toMatch(/\bcompliant\b/);
    expect(md).toContain("manual review");
  });
});

describe("toText", () => {
  it("says when automated checks found nothing, with the limit", () => {
    const t = toText(report([page("https://a.test/", [])]));
    expect(t).toContain("No problems found by automated checks");
    expect(t).toContain("manual review");
  });

  it("lists each finding with its fix and element", () => {
    const t = toText(report([page("https://a.test/", [finding("button-name", "critical", ["form > button"])])]));
    expect(t).toContain("button-name");
    expect(t).toContain("form > button");
    expect(t).toContain("Fix button-name");
  });
});

describe("toAgentText", () => {
  it("labels page snippets as untrusted data and tells the agent what to do next", () => {
    const t = toAgentText(report([page("https://a.test/", [finding("label", "critical", ["#email"])])]));
    expect(t).toContain("#email");
    expect(t.toLowerCase()).toContain("untrusted");
    expect(t.toLowerCase()).toContain("scan again");
  });
});

describe("served pages", () => {
  it("are shown by their local folder, not the passing loopback address", () => {
    const served = { ...page("http://127.0.0.1:51234/about.html", []), source: "dist/about.html" };
    const r = report([served]);
    expect(toMarkdown(r)).toContain("dist/about.html");
    expect(toMarkdown(r)).not.toContain("51234");
    expect(toText(r)).toContain("dist/about.html");
    expect(toText(r)).not.toContain("51234");
  });
});
