# Documentation Log

## 2026-12-14

- Version 0.7.1 uses the `helms-ai` marketplace name in install commands. The catalog was renamed from `ryanhelms`.

- Adopted `OperationSpec v1` (`operations.spec.json`, vendored in `vendor.json`), added `HARNESS_DETECTION_READ_ONLY=true` read-only MCP guard support in `lib/mcp.mjs`, and added a 5-layer MCP conformance and launcher test suite (`test/mcp-kit-conformance.test.mjs`).

- [Version 0.7.0](reference/models.md#provider-picker-and-image-cache) — Group models by provider and show capabilities, themed provider icons and optional reasoning controls in one picker request.

- [Version 0.6.0](reference/models.md#compact-mcp-views) — Open model pickers from cached MCP summaries or compact routes, refresh one selection in the background and fetch icons separately by digest. Updated the detection skill to skip unrelated calls.

- [Version 0.5.0](index.md) — Request offline harness icons in light or dark themes through the CLI, MCP, Node API and Harness SPI. Each icon includes a Base64 PNG, a SHA-256 digest and a fallback indicator.

- Documented [optional harness icons](reference/models.md#harness-icons), theme selection, fallback behavior and [response locations](reference/registry-and-cli.md#optional-harness-icons).

- [Version 0.4.0](index.md) — Discover installed harnesses, model routes and per-model reasoning levels and defaults through the CLI, MCP, Node API and Harness SPI. Reuse cached results or refresh metadata on demand.

- Added [model discovery](reference/models.md) with per-model effort choices, an on-demand cache and matching Node, CLI, MCP and Harness SPI interfaces. Documented the regression coverage gate.

## 2026-12-13

- Updated GitHub links and setup examples for the repositories now owned by Helms-AI. The installed marketplace alias remains `ryanhelms`.

- Added [Plugin Forge contributor checks](getting-started/overview.md) for staged metadata and repository drift.
- Switched the [project and site](getting-started/overview.md) to the public `plugin-full` pack from `ryanhelms/rulebook-global-hub` and regenerated the lockfile and harness instructions.

## 2026-12-12

- Preserved both URL and file alternatives in the [catalog update command](reference/registry-and-cli.md).

- Scoped [Dependabot registry access](getting-started/overview.md) to npm directories configured for GitHub Packages.
- Updated [site dependency sync](getting-started/overview.md) and its workflow generator to request a repository-scoped token from Helms AI Site Sync.
- Updated [package setup](getting-started/overview.md) to use the `@helms-ai` scope on GitHub Packages. Other dependencies continue to install from npm. Website provisioning now uses `Helms-AI/plugin-deploy-vault`.
- [Version 0.3.2](getting-started/overview.md) — Updated the plugin and website repository links to Helms-AI/harness-detection after the transfer.
- Updated the [website configuration](getting-started/overview.md) to point to `Helms-AI/harness-detection` after the GitHub transfer.
- Updated the [site overview](getting-started/overview.md) to cover the shared Helms design, locally served fonts and licenses, and the optional guide extension.
- Documented `npm --prefix site run sync:deps -- --dry-run`, how failed package lookups prevent partial updates, and when the workflow opens a pull request instead of pushing directly.
- Aligned the local dependency preview with the workflow. Both check only `site/`. Regenerating the workflow preserves that scope and `direct` mode.

## 2026-12-11

- Released `0.3.1`: guarded `registerHarnessDiscoveryProvider()` in `lib/spi.mjs` against clobbering `~/.config/harness-spi/contracts/harness-discovery@1/providers/harness-detection.json` when `HARNESS_DETECTION_HOME` is explicitly set without `HARNESS_SPI_HOME` (unless `HARNESS_DETECTION_FORCE_SPI_REGISTER=1`); aligned `scripts/spi-provider.mjs` wire envelope (`spi: "0.2"`, `contractVersion: "1.0.0"`) and `get-harness` output fields; and added `harness-discovery@1` schema and isolation regression tests in `test/spi-conformance.test.mjs`.
- Released `0.3.0` completing Wave 1 SPI cleanup: rewrote `harness-adopt` (`lib/repo-auditor.mjs` + `skills/harness-adopt/SKILL.md`) to detect `harness-discovery@1` SPI adoption, flag direct `~/.config/harness-detection/registry.json` coupling, and emit a zero-dependency Harness SPI Level 0-1 consumer reader; enforced `isSpiPathSuppressed()` in `lib/watcher.mjs` before watcher rescans and events; removed `rulebookInitialized` / `.rules/config.json` probing from `lib/scanner.mjs`; and deprecated `rulebookAdapter` in favor of generic `adapter` + `metadata` across `lib/scanner.mjs`, `lib/catalog.mjs`, `lib/spi.mjs`, `catalog/harnesses.json`, and `catalog/schema.json`.
- Released `0.2.1` adopting Harness SPI v0.2 Option C SemVer (`spiVersion: "0.2"`, `contractVersion: "1.0.0"` on `harness-discovery@1` provider descriptor & CloudEvents, and `contractRange: "^1.0.0"` on `harness-catalog@1` consumer capabilities).
- Released `0.2.0` with full Harness SPI v0.1 support (`capabilities.json`, `lib/spi.mjs`, `scripts/spi-provider.mjs`): registers `harness-detection` as a hybrid (`state` + `exec`) `harness-discovery@1` provider under `~/.config/harness-spi/`, consumes `harness-catalog@1` collection contributions in `lib/catalog.mjs`, and dispatches contract-scoped CloudEvents honoring SPI echo-loop suppressions (9/9 TCK verified against `https://harness-spi.helms.ai`).
- Initialized `Helms-AI/harness-detection` (`0.1.0`) with a 16-harness self-evolving 3-layer catalog (`catalog/harnesses.json`, `catalog/schema.json`, remote `catalog-cache.json`, `custom-harnesses/*.json`), atomic `~/.config/harness-detection/` registry, hybrid real-time filesystem watcher daemon + macOS LaunchAgent / Linux systemd user service, declarative push subscribers with echo suppression, heuristic unknown-harness discovery, prompt-driven registration, interactive `harness-adopt` fleet PR wizard, 11 `hd_*` MCP tools, dual `SessionStart` hooks, OKF 0.2 docs bundle, and `harness-detection.helms.ai` Cloudflare portal.
