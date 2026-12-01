# AccessProof Fix: brief and plan

## Brief

**For:** web developers and agencies who ship sites for clients and get asked "is this accessible?" or receive a
demand letter.

**What it does:** finds WCAG 2.2 A and AA problems on real rendered pages and hands each one to the developer's own
coding agent with the element, the evidence and the fix, so the fix lands in the source code, not in an overlay.

**Done means:**
1. `accessproof-fix scan <url|file|dir>` prints findings, writes JSON or Markdown, and exits non-zero at a chosen
   severity.
2. A baseline file lets an existing site adopt it without failing on old problems.
3. A GitHub Action scans on every pull request, writes the job summary and keeps one updated PR comment.
4. `accessproof-fix mcp` is an MCP server that Claude Code, Cursor or any MCP client can call to scan and to explain
   a rule.
5. Tests, types, lint and build pass in one command (`npm run check`), with real browser scans of a broken and a
   fixed example site.

**Never:** claim a page is compliant. Automated checks find part of the problems; the output says so.

## Decisions

| Decision | Chosen | Rejected, and why |
|---|---|---|
| Engine | axe-core 4.14 in Playwright Chromium | Hand-written HTML rules: they miss rendered problems such as contrast and cannot be trusted by experts |
| Licence | AGPL v3 (axe-core is MPL 2.0, compatible as a dependency) | MIT: lets a rival host it as a closed service |
| MCP | Official TypeScript SDK | Hand-rolled JSON-RPC: smaller, but protocol drift breaks clients |
| Fixing | The user's own coding agent edits the source, guided by the MCP output | An LLM call inside the tool: needs a key, costs money, and cannot see the source |
| CLI parsing | `node:util` parseArgs | A CLI framework: one more dependency for four flags |
| Action | Composite action that builds from source | A committed `dist/`: drift between source and build |
| Page text in output | Treated as untrusted: fenced in Markdown, labelled as data for agents | Raw interpolation: mentions, broken comments and prompt injection |

## Limits, said once

- Top frame only; content inside cross-origin iframes is not scanned.
- One page load per target; pages behind a login need a reachable preview URL.
