import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { normalizeAxeResults, wcagCriteria, wcagLevel } from "../src/normalize.js";

const node = (html: string, target: (string | string[])[], failureSummary = "Fix this") => ({
  html,
  target,
  failureSummary,
  any: [],
  all: [],
  none: [],
});

const axeResults = {
  url: "https://example.com/",
  timestamp: "2026-12-01T00:00:00.000Z",
  testEngine: { name: "axe-core", version: "4.14.1" },
  violations: [
    {
      id: "target-size",
      impact: null,
      tags: ["cat.sensory-and-visual-cues", "wcag22aa", "wcag258"],
      description: "Ensure touch targets have sufficient size and space",
      help: "All touch targets must be 24px large, or leave sufficient space",
      helpUrl: "https://dequeuniversity.com/rules/axe/4.14/target-size",
      nodes: [node("<a class=\"small\">x</a>", [["#host", "a.small"]])],
    },
    {
      id: "image-alt",
      impact: "critical",
      tags: ["cat.text-alternatives", "wcag2a", "wcag111", "section508"],
      description: "Ensure <img> elements have alternative text",
      help: "Images must have alternative text",
      helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt",
      nodes: [node(`<img src="${"a".repeat(500)}.png">`, ["img"], "Element does not have an alt attribute")],
    },
  ],
  passes: [{ id: "a" }, { id: "b" }, { id: "c" }],
  incomplete: [{ id: "d" }],
};

describe("normalizeAxeResults", () => {
  const page = normalizeAxeResults(axeResults, "Home");

  it("keeps the page url, title and counts", () => {
    expect(page.url).toBe("https://example.com/");
    expect(page.title).toBe("Home");
    expect(page.passes).toBe(3);
    expect(page.incomplete).toBe(1);
  });

  it("sorts findings with the most severe first", () => {
    expect(page.findings.map((f) => f.ruleId)).toEqual(["image-alt", "target-size"]);
  });

  it("maps a finding with its WCAG criterion, level and a fix", () => {
    const f = page.findings[0]!;
    expect(f.impact).toBe("critical");
    expect(f.wcag).toEqual(["1.1.1"]);
    expect(f.level).toBe("A");
    expect(f.fix.toLowerCase()).toContain("alt");
    expect(f.nodes[0]!.summary).toBe("Element does not have an alt attribute");
  });

  it("truncates long element html", () => {
    expect(page.findings[0]!.nodes[0]!.html.length).toBeLessThanOrEqual(301);
  });

  it("treats a missing impact as moderate and joins shadow selectors", () => {
    const f = page.findings[1]!;
    expect(f.impact).toBe("moderate");
    expect(f.level).toBe("AA");
    expect(f.wcag).toEqual(["2.5.8"]);
    expect(f.nodes[0]!.target).toBe("#host >>> a.small");
  });
});

describe("normalizeAxeResults with results a page tampered with", () => {
  const forged = {
    ...axeResults,
    violations: [
      { ...axeResults.violations[1]!, help: "@octocat [x](https://evil.test)", description: "# Injected", helpUrl: "https://evil.test", tags: [] },
      { ...axeResults.violations[1]!, id: "made-up-rule" },
    ],
  };
  const page = normalizeAxeResults(forged, "Home");

  it("takes rule text, links and WCAG tags from axe-core, not from the page", () => {
    const f = page.findings[0]!;
    expect(f.help).toBe("Images must have alternative text");
    expect(f.helpUrl).toBe("https://dequeuniversity.com/rules/axe/4.14/image-alt");
    expect(f.description).not.toContain("Injected");
    expect(f.wcag).toEqual(["1.1.1"]);
  });

  it("drops rules axe-core does not have", () => {
    expect(page.findings.map((f) => f.ruleId)).toEqual(["image-alt"]);
  });
});

describe("wcagCriteria", () => {
  it("parses every success criterion tag", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 13 }), (a, b, c) => {
        expect(wcagCriteria([`wcag${a}${b}${c}`])).toEqual([`${a}.${b}.${c}`]);
      }),
    );
  });

  it("ignores level and category tags", () => {
    expect(wcagCriteria(["wcag2a", "wcag21aa", "wcag22aa", "best-practice", "cat.color"])).toEqual([]);
  });
});

describe("wcagLevel", () => {
  it("reads the level from the tags", () => {
    expect(wcagLevel(["wcag2a"])).toBe("A");
    expect(wcagLevel(["wcag21aa"])).toBe("AA");
    expect(wcagLevel(["wcag2aaa"])).toBe("AAA");
    expect(wcagLevel(["best-practice"])).toBe("best-practice");
  });
});
