# QWEN.md

Instructional context for AI agents working in the **Open Zread** repository.

> This file complements `CLAUDE.md`, `RULES.md`, and `DESIGN.md`. Read `RULES.md` for project rules and `DESIGN.md` before touching any UI. When instructions conflict, prefer explicit user requests over this file, and prefer `RULES.md`/`DESIGN.md` over generic habits.

---

## 1. Project Overview

**Open Zread** (`@open-zread/cli` on npm) is an open-source, AI-powered codebase navigator. It turns any codebase into a structured Markdown Wiki — with Mermaid diagrams, module boundaries, and architecture notes — in a single command.

The product is not an LLM API wrapper: it ships a complete in-process agent runtime purpose-built for reading code.

Core capabilities:

- **Three-layer Repo Map** — directory topology → high-frequency signatures → on-demand module deep dives. Keeps token usage bounded on large monorepos.
- **Multi-language AST parsing** — `web-tree-sitter` with WASM grammars for TypeScript/TSX, JavaScript/JSX, Vue SFC, Go, Python, Rust, Java, C, C++, C#, Ruby, Swift, Kotlin, PHP.
- **Symbol-level incremental cache** — AST hashes skip unchanged files across runs.
- **Parallel page agents** — `p-limit`-scheduled fan-out; each agent owns one Wiki page and reads only the code it needs.
- **Diff-aware Wiki sync** — pages tagged `new` / `updated` / `unchanged` / `archived`; archived pages snapshotted under `.open-zread/wiki/archived/<timestamp>/`.
- **Provider-agnostic LLM layer** — Anthropic Messages and OpenAI Chat Completions, 19 first-class providers plus LiteLLM registry discovery.
- **Bilingual TUI** — Chinese/English UI and independent Wiki output language.
- **Local web reader** — `open-zread browse` launches a Vite/React app.

Published CLI requires **Node.js >= 18**. Development requires **Bun >= 1.3.0**.

---

## 2. Tech Stack

| Area | Technology |
| --- | --- |
| Runtime / package manager | Bun 1.3+ (`bun.lock`; do **not** use npm/yarn/pnpm) |
| Monorepo orchestration | Turborepo 2.x (`turbo.json`), workspaces `apps/*`, `packages/*` |
| Language | TypeScript (strict, ESM, `moduleResolution: bundler`) |
| Build | `tsup` per package (ESM only, `dts`, sourcemaps, treeshake) |
| CLI TUI | Ink 4 + React 18 + `fullscreen-ink`, React Router 7, Zustand, `use-immer`, Commander |
| Web reader (`apps/browse`) | React 19, Vite 8, Tailwind CSS v4, Mermaid 10, `react-markdown`, Radix UI |
| AST parsing | `web-tree-sitter` 0.20 + WASM grammars, `glob`, `ignore` |
| LLM SDKs | `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`, Zod, `zod-to-json-schema` |
| Config / storage | YAML (`yaml` package), local files under `~/.zread` and `.open-zread/` |
| Tests | `bun:test` (`bun test`), tests colocated in `__tests__/` |
| Lint | ESLint 10 + `typescript-eslint` strict config |
| Release | Changesets (`release.yml` on `main`) |

---

## 3. Repository Layout

```
open-zread/
├── apps/
│   ├── cli/                  # @open-zread/cli — Ink TUI entry point (bin: open-zread)
│   │   ├── scripts/dev.ts    # generates dist/index.js entry for dev
│   │   └── src/
│   │       ├── index.tsx     # Commander CLI: wiki (default) | config | browse
│   │       ├── App.tsx       # fullscreen Ink app + MemoryRouter routes
│   │       ├── commands/     # wiki.tsx, config.tsx, browse.tsx, browse-server.ts, ...
│   │       ├── views/        # wiki-home, wiki-generate, wiki-sync, config-*, browse
│   │       ├── provider/     # React contexts: Config, Wiki, I18n, EscHandler
│   │       ├── layout/       # Layout, ConfigLayout
│   │       ├── components/   # Divider, Spinner, StatusRow, ...
│   │       ├── i18n/         # types.ts + translations/{zh-CN,en-US}.ts
│   │       └── theme.ts
│   └── browse/               # Private Vite + React web reader (server started by CLI)
├── packages/
│   ├── types/                # @open-zread/types — shared types only
│   ├── utils/                # @open-zread/utils — config, cache, storage, file I/O, providers
│   ├── repo-analyzer/        # @open-zread/repo-analyzer — scan, AST parse, Repo Map
│   ├── agent-sdk/            # @open-zread/agent-sdk — in-process agent runtime
│   └── orchestrator/         # @open-zread/orchestrator — Wiki blueprint/content/sync
├── docs/README.zh-CN.md
├── static/                   # README screenshots/assets
├── DESIGN.md                 # Notion-inspired design system (mandatory for UI)
├── RULES.md                  # Project-specific development rules (authoritative)
├── CLAUDE.md                 # Behavioral guidelines; imports RULES.md + DESIGN.md
├── turbo.json / tsconfig.json / eslint.config.mjs
└── .changeset/               # Changesets config
```

### Package dependency graph

```
@open-zread/cli
├── @open-zread/orchestrator
│   ├── @open-zread/agent-sdk
│   ├── @open-zread/repo-analyzer
│   ├── @open-zread/utils
│   └── @open-zread/types
├── @open-zread/repo-analyzer
├── @open-zread/types
└── @open-zread/utils
```

`types` is pure type-only. `utils` depends only on `types`. `repo-analyzer` depends on `types` + `utils`. `agent-sdk` is self-contained. `orchestrator` ties the SDK and analyzer together. The CLI is the only published executable.

---

## 4. Architecture / Data Flow

1. **Scan** — `packages/repo-analyzer/src/scanner/`: recursive directory walk plus `.gitignore`, `.svnignore`, `.open-zread-ignore`, and `scan.exclude` produce a `FileManifest`.
2. **Parse** — `packages/repo-analyzer/src/parser/`: `web-tree-sitter` extracts exports, signatures, imports, docstrings into `SymbolManifest`. Language registration lives in `language-map.ts`, WASM loading in `wasm-loader.ts`, Vue SFC extraction in `vue-handler.ts`.
3. **Cache** — `packages/utils/src/cache/symbol-cache.ts` stores AST-hash-based symbol cache; unchanged files are skipped.
4. **Blueprint** — `packages/orchestrator/src/orchestrator.ts` `generateWikiCatalog()` builds the three-layer Repo Map and asks the planning agent to produce `wiki.json` (pages, sections, tech-stack summary).
5. **Generate** — `packages/orchestrator/src/wiki/generate-wiki.ts` launches N parallel page agents (`p-limit`, configurable concurrency). Prompts live in `packages/orchestrator/src/prompts/`; page/repo-map/output tools in `packages/orchestrator/src/tools/`.
6. **Sync** — `packages/orchestrator/src/wiki/sync-wiki.ts` rehashes files, diffs against the manifest, tags pages, and regenerates only touched pages.
7. **Render/read** — output is plain Markdown + Mermaid; `open-zread browse` serves it through `apps/browse`.

### Runtime output locations

| Path | Contents |
| --- | --- |
| `~/.zread/config.yaml` | User config: language, `doc_language`, LLM provider/model/API key/base URL, concurrency, retries |
| `~/.zread/providers.json` | Cached provider metadata (24h TTL, bundled fallback) |
| `<project>/.open-zread/wiki/wiki.json` | Blueprint: pages, sections, tech stack |
| `<project>/.open-zread/wiki/{section}/{page}.md` | Generated Wiki pages |
| `<project>/.open-zread/cache/manifest.json` | File scan results |
| `<project>/.open-zread/cache/symbols.json` | AST-hashed symbol cache |
| `<project>/.open-zread/wiki/archived/<timestamp>/` | Archived pages from sync |

### Agent SDK (`packages/agent-sdk`)

- High-level API: `Agent`, `createAgent`, `query` (`src/agent.ts`); engine in `src/engine.ts`.
- Providers under `src/providers/` (`anthropic.ts`, `openai.ts`, unified `types.ts`).
- 30+ tools under `src/tools/` (Bash, Read, Write, Edit, Glob, Grep, WebFetch, WebSearch, Agent, Task, Team, Cron, Skill, MCP, LSP, Worktree, Plan, Todo, AskUser, ToolSearch). Tool definitions use Zod schemas via `tool()` / `defineTool()`.
- Skills in `src/skills/` (`bundled/`: commit, debug, review, simplify, test), hooks in `src/hooks.ts`, sessions in `src/session.ts`.
- Utilities: retry/backoff (`utils/retry.ts`), compaction (`utils/compact.ts`), token/cost estimation (`utils/tokens.ts`), LRU file cache (`utils/fileCache.ts`).
- MCP client supports stdio, SSE, and streamable HTTP (`src/mcp/client.ts`); external tools appear as `mcp__<server>__<tool>`.

When extending the SDK, preserve provider abstraction, Zod-based tool schemas, and the `SkillDefinition` contract.

---

## 5. Build, Run, and Test Commands

All commands run from the repository root.

```bash
bun install                 # install workspace dependencies
bun run build               # turbo build (build depends on typecheck + lint of dependencies)
bun run dev                 # turbo dev (browse Vite server + CLI dev entry)
bun run typecheck           # turbo run typecheck — REQUIRED after code changes
bun run lint                # eslint . — REQUIRED after code changes
bun run lint:fix            # eslint . --fix
bun test                    # bun:test suite (coverage enabled via bunfig.toml)
```

Filtered package operations:

```bash
bun run build --filter=@open-zread/cli
bun run dev --filter=@open-zread/orchestrator
bun run typecheck --filter=@open-zread/types
```

CLI debugging with live source:

```bash
cd apps/cli
bun link                    # once, registers `open-zread` globally
open-zread                  # restart after source changes; no rebuild needed in dev
```

Production CLI build: `bun run build` (runs `tsup` in each package; CLI also bundles the browse app through the turbo `@open-zread/cli#build` dependency).

### Critical workflow rule (from `RULES.md`)

- **After every code modification**, run `bun run typecheck` **and** `bun run lint`. Both must pass.
- **Do not run `bun run dev` or `bun run build` yourself after code edits** unless the user asks. The user tests with `bun run dev`. Focus on correct source changes and static verification.
- `turbo.json` makes `lint` and `typecheck` depend on `^build`, so downstream checks may build dependency packages automatically.

---

## 6. Coding Conventions

### TypeScript / modules

- ESM only (`"type": "module"`); use `import`/`export`, no CommonJS.
- Relative imports inside packages use explicit `.js` extensions (e.g. `import { x } from './utils.js'`), even from `.ts` files.
- Cross-package imports use `@open-zread/*` workspace names; root `tsconfig.json` maps them to `packages/*/src/index.ts`.
- `strict: true`, `noEmit: true`; build output generated by `tsup`.
- **`any` is forbidden** (`@typescript-eslint/no-explicit-any: error`). Use precise types, generics, or `unknown` + narrowing.
- Unused identifiers trigger warnings; prefix intentionally unused bindings with `_` (args, vars, caught errors).
- ESLint ignores all `.js` files, `dist/`, `node_modules/`, `.wasm`, lockfiles, and `.turbo/`.
- Prefer pure type definitions in `packages/types`; do not add runtime dependencies there.
- Keep public APIs exported through each package's `src/index.ts`.

### Style

- Follow surrounding code; formatting is enforced by ESLint, not a separate formatter. Match existing quote/indent style in the file you edit.
- Comments: default to none. Add a comment only for non-obvious constraints or workarounds. Existing Chinese comments are common — do not rewrite them gratuitously.
- Avoid speculative abstractions and unrelated refactors. Every changed line should trace to the request (`CLAUDE.md`).

### CLI / UI

- CLI is Ink + React; routes are declared centrally in `apps/cli/src/App.tsx`. Add new screens under `src/views/<feature>/` and register the route there.
- State: Zustand + `use-immer` contexts under `src/provider/` (`config`, `wiki`, `i18n`, `esc-handler`).
- All user-facing strings must exist in **both** `apps/cli/src/i18n/translations/zh-CN.ts` and `en-US.ts`; update `i18n/types.ts` when adding keys. Access translations via `useI18n()`.
- `DESIGN.md` is mandatory for any UI work: Notion-style warm neutrals, `#0075de` accent, whisper borders `1px solid rgba(0,0,0,0.1)`, layered shadows with opacity ≤ 0.05, NotionInter typography with negative display tracking, 8px spacing base.
- CLI version is injected as `CLI_VERSION` by `tsup` (prod) and `scripts/dev.ts` (dev); read it through `src/utils`.

### Web reader (`apps/browse`)

- React 19 + Vite + Tailwind v4. Components in `src/components`, pages in `src/pages`, feature logic in `src/features`, contexts in `src/context`.
- Build is `tsc -b && vite build`; dev is `vite`.
- The CLI starts/serves it via `apps/cli/src/commands/browse-server.ts` and opens the browser with `open`.

### Orchestrator prompts and concurrency

- Prompt templates belong in `packages/orchestrator/src/prompts/`; do not inline large prompts in engine code.
- Concurrency uses `p-limit`; respect `concurrency.max_concurrent` and `max_retries` from config.
- Wiki output must conform to `WikiOutput` / `WikiPage` in `@open-zread/types`; sync statuses are `SyncPageStatus`.

---

## 7. Testing

- Test runner: **`bun test`**. Tests import from `bun:test` (`describe`, `test`, `expect`).
- Place tests in a `__tests__/` directory next to the module under test (see `packages/repo-analyzer/src/repo-map/__tests__/`, `apps/cli/src/views/wiki-sync/__tests__/`).
- Existing coverage focuses on Repo Map building, signature extraction, and wiki-sync state/mapping. Add tests when changing those areas or when a bug needs a regression test.
- Coverage is enabled globally by `bunfig.toml` (`[test] coverage = true`).
- `CONTRIBUTING.md` expects all tests to pass before a PR: `bun test` plus `bun run typecheck` and `bun run lint`.

---

## 8. Git, Commits, and Release

- Conventional Commits required: `<type>(<scope>): <description>`.
  - Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `chore`, `ci`.
  - Scopes: `cli`, `browse`, `types`, `utils`, `repo-analyzer`, `agent-sdk`, `orchestrator` (or omit for repo-wide).
- Feature branches from `main`; PRs target `main`. Do not force-push during review.
- Releases use **Changesets**:
  ```bash
  bun run changeset   # create a changeset for user-visible changes
  bun run version     # bump versions (CI does this)
  bun run release     # publish to npm (CI does this)
  ```
- CI (`.github/workflows/release.yml`) runs on pushes to `main` with Bun 1.3.3: install → build → Changesets action (Release PR or npm publish).
- Only `@open-zread/cli` is published publicly (`publishConfig.access: public`); other workspace packages are currently private.

---

## 9. Configuration Notes

- Config path is hardcoded in `packages/utils/src/config/index.ts`: `~/.zread/config.yaml`. Defaults: UI language `en`, doc language `en`, no provider/model/key, `max_concurrent: 1`, `max_retries: 0`.
- First-run detection: `config.llm.api_key === null`.
- Provider registry metadata is cached in `~/.zread/providers.json` with a 24h TTL and bundled fallback for offline use.
- API keys are stored as plain YAML — never log config values or commit user config.
- To add a language parser: register the grammar/WASM/SCM query in `packages/repo-analyzer/src/parser/` and update `language-map.ts`.
- To add an LLM provider: extend the provider registry under `packages/utils/src/provider-registry/` and/or the TUI custom-provider flow.

---

## 10. Common Pitfalls

- **Wrong package manager**: using npm/yarn/pnpm breaks workspace resolution. Always `bun`.
- **Running dev/build after edits**: contrary to `RULES.md`; only `typecheck` + `lint` are required. Leave runtime testing to the user.
- **Import extensions**: omitting `.js` in relative package imports can break ESM builds even when the dev runtime tolerates it.
- **`any` leaks**: ESLint fails on `any`; do not silence with `eslint-disable` unless truly necessary and justified.
- **i18n drift**: adding a key to only one translation catalog causes type/runtime gaps; always update both.
- **UI without DESIGN.md**: color, border, shadow, and typography choices are prescribed; ad-hoc styling will be rejected.
- **Stale docs**: `README.md` is the marketing overview and may describe features ahead of code; verify behavior in `packages/*/src` before asserting it works. `RULES.md` paths such as "cli" refer to `apps/cli`.
- **Touching generated files**: `dist/`, `node_modules/`, `.turbo/`, lockfiles, and WASM assets are ignored by lint/build tooling; never hand-edit them.
- **Protected user state**: `~/.zread/` and `.open-zread/` contain user config/cache/wiki output. Treat them as user-owned; do not delete or overwrite without explicit request.
