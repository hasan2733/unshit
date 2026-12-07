# `unshit` Master Plan: Surpassing SonarJS & Leading the AI-Native Code Quality Market

> [!IMPORTANT]
> **Current Baseline:** `unshit` v1.0.0 is tagged and pushed to `main` (`bfcd4ac`), with 902/902 tests passing, `96/100 (Grade A)` self-score, and top-level `main`/`module`/`types` metadata added for npm.io & TypeScript consumers.

---

## 1. Competitive Landscape: What We Must Leapfrog

| Competitor | Core Strength | Where They Fall Short (Our Opportunity) |
|---|---|---|
| **`eslint-plugin-sonarjs`** | Deep file-level bug, security & cognitive-complexity rules for JS/TS (~26.6M/mo downloads). | JS/TS-only, ESLint-coupled, **zero whole-repo awareness** (no dead files, no unused deps, no architecture cycles/layers, no AI-agent guardrails). |
| **`Knip`** | Best-in-class JS/TS dead-code, unused-export, and unused-dependency detection. | No code-quality/AI-slop rules, no CSS/i18n checks, no multi-language support, no gated auto-fixer. |
| **`Biome` / `oxlint`** | Sub-second Rust-powered linting & formatting. | File-level lint rules only; no repo-wide architecture, clone detection, or AI-agent verification loop. |
| **`Semgrep` / `SonarQube`** | Multi-language SAST & enterprise quality gates. | Heavy setup/infra, noisy without tuning, not built for local AI coding agents (`MCP` / hooks). |

---

## 2. Four Pillars to Make `unshit` #1 in the Market

### Pillar 1: True Multi-Language Depth (Not Just Regexes)
Right now `unshit` has strong TypeScript AST analysis plus regex/lexer-based rules for Rust, Python, and Dart. To beat SonarQube/Semgrep for modern polyglot teams:
- **Phase A (Tree-sitter / WASM ASTs):** Add lightweight WASM Tree-sitter parsers (zero native-build pain) for **Python, Rust, Go, Dart, and Java/Kotlin** so complexity, dead code, clone detection, and architecture graphs work with 100% AST precision across all languages.
- **Phase B (Unified Cross-Language Rules):** Port `code/high-complexity`, `code/duplicate-block`, `arch/import-cycle`, and `dead-code/unused-file` uniformly across every supported language.

### Pillar 2: The Universal AI-Agent Guardrail (Our Moat)
Traditional linters were built for humans typing in an IDE. `unshit` is built for **AI agents writing 1,000 lines/minute**:
- **Universal MCP + Hook Layer:** First-class, zero-config presets for **Claude Code, Cursor, Antigravity, OpenCode, and Windsurf** (`unshit init --auto`).
- **Fail-Closed Verification (`#49`, `#43`):** Guarantee `unshit guard` never reports `PASS` if a plugin fails or source files were skipped/unparsed.
- **Gated Auto-Fixer + Rollback:** Keep expanding deterministic safe fixes (unused imports/exports/deps, CSS `!important` cleanup, bare `except`, `catch (e: any)`) with automatic snapshot rollback on test failure.

### Pillar 3: Whole-Repo Intelligence Beyond ESLint
Double down on what `eslint-plugin-sonarjs` cannot do:
- **Architecture & Layer Enforcement:** Auto-detect FSD, Clean/Hexagonal, MVC, and monorepo boundaries with `ARCHITECTURE.md` contracts.
- **UI/UX & Frontend Slop (`#37`, `#61`, `#57`):** Opt-in orphan `.vue`/`.svelte`/`.astro` component detection, design-token drift across component `<style>` blocks, and missing loading/error states.
- **First-Party vs. Vendored Separation (`#28`):** Cleanly separate generated/vendored noise from first-party source findings.

### Pillar 4: Viral Distribution & Ecosystem Adoption
- **1-Line GitHub Action + Live README Badge:** Let any repo add `uses: elbayoumi/unshit-action@v1` and display `Code Health: 96/100 (A)` in their README.
- **Benchmark Showcase:** Run `unshit` vs. `sonarjs` + `Knip` on 5 popular open-source repos and publish real Before/After findings on **Hacker News (`Show HN`)**, **Reddit (`r/typescript`, `r/ClaudeAI`, `r/LocalLLaMA`)**, and **X**.
- **MCP Directory Listings:** Submit `unshit` MCP server to **Glama**, **Smithery**, and **PulseMCP**.

---

## 3. Immediate Next Roadmap (`v1.1` → `v1.3`)

| Release | Focus | Issues / Deliverables |
|---|---|---|
| **`v1.0.0`** (Now) | Stability & NPM Health | 902/902 tests, ESM + `types` metadata, OIDC npm release, close resolved PRs/issues. |
| **`v1.1.0`** | Fail-Closed & Coverage | `#43` (report unanalyzed files), `#49` (fail-closed verdicts & SARIF ingestion), `#28` (vendored separation). |
| **`v1.2.0`** | Frontend & UI Slop | Opt-in `#37` (orphan `.vue`/`.svelte`/`.astro`), `#61` (empty-state without loading), `#55` (UI-state test evidence). |
| **`v1.3.0`** | GitHub Action & Multi-Lang | Official `unshit-action` + README badge + Go/Python/Rust AST upgrades. |
