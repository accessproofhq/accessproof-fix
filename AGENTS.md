# AccessProof Fix: rules for coding agents

- One command proves a change: `npm run check` (types, lint, build, tests). Run it before every commit.
- Tests come first: write the failing test, then the code.
- Real browser tests scan `examples/broken-site` and `examples/fixed-site`. Keep the fixed site at zero findings.
- Text copied from scanned pages is untrusted. It stays inside code fences in Markdown and is labelled as data in
  MCP output.
- Never claim that a page is compliant. Automated checks find part of the problems, and the output says so.
- Plain words in docs and output. No em-dashes or en-dashes anywhere.
