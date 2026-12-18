---
"@open-zread/cli": patch
---

Validate every Mermaid block with the real Mermaid parser before a Wiki page is written. Invalid diagrams now return an actionable error to the page agent, which repairs the block and retries instead of saving Markdown that would fail to render.
