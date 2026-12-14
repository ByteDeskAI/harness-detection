---
type: Overview
title: Harness Detection Overview
description: Real-time coding-agent harness discovery plugin writing an atomic ~/.config/harness-detection/ registry with live watchers, self-evolving catalog, push subscribers, and fleet adoption tooling.
status: stable
tags: [overview, architecture, registry, watchers, harnesses]
generated:
  by: harness-detection/0.2.0
  at: "2026-12-14T07:35:00Z"
stale_after: "2027-06-14T07:35:00Z"
---

# Harness Detection Overview

**Harness Detection** is a zero-dependency Node.js (`>=22`) plugin and stdio MCP server that discovers installed AI coding-agent harnesses across your machine and workspaces, maintains real-time filesystem watchers, and publishes an atomic, privacy-safe JSON registry under **`~/.config/harness-detection/`** so every plugin (`rulebook`, `plugin-forge`, `agent-bus`, `helms-ctl`, and custom tools) shares one authoritative live source of truth.

## Built-In 16-Harness Catalog (`catalog/harnesses.json`)

Out of the box, Harness Detection probes and tracks capabilities for **16 coding-agent harnesses**:

- **Core multi-harness platforms:** Claude Code (`claude`), OpenAI Codex (`codex`), Google Antigravity (`antigravity`), Gemini CLI (`gemini-cli`)
- **AI IDEs & extensions:** Cursor (`cursor`), GitHub Copilot (`copilot`), Windsurf (`windsurf`), Cline (`cline`), Roo Code (`roo-code`), Continue (`continue`), Kiro / Amazon Q (`kiro`), Zed AI (`zed`)
- **Agent CLIs:** OpenCode (`opencode`), Aider (`aider`), Goose (`goose`), Sourcegraph Amp (`amp`)

The catalog merges definitions in order of precedence (`bundled < catalog-cache.json < static SPI contributions < custom-harnesses/*.json`), backed by heuristic unknown-harness scanning (`hd_discover_unknown`), prompt-driven registration (`hd_register_harness`), and remote catalog sync (`hd_catalog_update`).

## Model selection

Use [model discovery](../reference/models.md) for fresh installation evidence, model routes and per-model reasoning choices. Registry and watcher scans do not start model probes.

## Privacy & Security Boundary

`~/.config/harness-detection/` is created with owner-only `0700`/`0600` permissions and **never** reads or persists API keys, OAuth tokens, cookies, `.env` files, or MCP `env` secret values. Only structural paths, binary versions, SHA-256 hashes of instruction/policy files, plugin names, and MCP server names are recorded.

## Harness SPI v0.2 integration

Harness Detection is the inaugural reference provider for the open **[Harness SPI](https://harness-spi.helms.ai)** standard:

- **Provides `harness-discovery@1` (`hybrid`: `state` + `exec`):** Registers an atomic `0600` provider descriptor in `~/.config/harness-spi/contracts/harness-discovery@1/providers/harness-detection.json` with sub-millisecond `state` reads and `scripts/spi-provider.mjs` `exec` fallback.
- **Consumes `harness-catalog@1` (`collection`):** Automatically merges external harness definitions dropped into `~/.config/harness-spi/contracts/harness-catalog@1/providers/*.json` alongside the bundled, remote and custom definitions.
- **Contract-Scoped CloudEvents:** Dispatches typed `instruction.changed`, `policy.changed`, `harness.installed`, and `harness.removed` events to `~/.config/harness-spi/contracts/harness-discovery@1/subscriptions/` while honoring contract-scoped `suppressions/`.

## Contributor checks

The plugin coverage suite includes runtime libraries and shipped scripts. CI requires more than 95% each for lines, statements, functions and branches using raw counts. The model API and tests use the site’s TypeScript tooling.

Run `npm run hooks:install` from the repository root to enable the tracked hooks. When you stage version or adoption files, `node scripts/check-lifecycle.mts` checks the Git index for consistent versions and valid Plugin Forge metadata before the existing documentation checks run.

The read-only Plugin Forge workflow compares the checkout with the baseline in `.forge/` on pull requests, on Mondays at 08:17 UTC and on manual runs. Review reported differences before updating the baseline. These checks leave harness discovery and marketplace releases unchanged.

## Website and dependency updates

Both `.rules/config.json` and `site/deploy.config.json` select the public `plugin-full` pack from [ryanhelms/rulebook-global-hub](https://github.com/ryanhelms/rulebook-global-hub). Review the commit and file hashes in `.rules/hub-lock.json` when refreshing the pack. Rulebook 0.8.0 imports `AGENTS.md` through `.claude/rules/rulebook-agent-instructions.md` so project instructions stay out of the plugin root.

Use [Helms-AI/harness-detection](https://github.com/Helms-AI/harness-detection) as the repository in both `site/plugin.site.json` and `site/deploy.config.json`. The shared packages use the `@helms-ai` scope.

The [documentation site](https://harness-detection.helms.ai/docs) uses `@helms-ai/tokens` and `@helms-ai/ui` for the shared Helms design and `@helms-ai/docs` for the OKF browser. The site serves Space Grotesk, Geist and Geist Mono locally with their open font licenses. Keyboard focus appears immediately, and the scroll indicator respects reduced motion. The default homepage and `/docs` work without a guide extension.

With `NODE_AUTH_TOKEN` set to a credential that can read GitHub Packages, run this command from the repository root to preview shared package updates.

```sh
npm --prefix site run sync:deps -- --dry-run
```

In `site/deploy.config.json`, `orgDeps.dirs` limits the preview to `site/package.json`. The dry run leaves the manifest and lockfile unchanged. When applying updates, the synchronizer resolves every eligible package before writing the manifest. If a lookup fails or returns an invalid version, check GitHub Packages read access and retry.

Helms AI Site Sync uses the `HELMS_SITE_APP_PRIVATE_KEY` Actions secret to request a token for this repository only. When adding a site, grant the repository access to both the app installation and the organization secret.

Dependabot checks the root package on npmjs.org and uses GitHub Packages for `/site` only.

The `sync-ryanhelms-deps` workflow checks `site/` on package notifications, daily at 07:00 UTC and on manual runs. Regenerating the workflow preserves `orgDeps.dirs` and `orgDeps.commitMode` from `site/deploy.config.json`.

With `orgDeps.commitMode` set to `direct`, the workflow pushes updates to `main` only if installation, type checking, tests and the build all pass and GitHub issues an App token. If verification fails or the token is unavailable, the workflow opens or updates a pull request for review.

## Related Documentation

- Follow [Installation & Quickstart](installation.md) to install across harnesses and verify live watching.
- Explore [Watchers, Subscribers & Self-Evolving Discovery](../workflows/watchers-and-discovery.md) for LaunchAgent/systemd persistence, unknown-harness discovery, and fleet PR migrations.
- Inspect every JSON file and tool schema in [Registry Contract, CLI & MCP Reference](../reference/registry-and-cli.md).
