---
name: harness-detect
description: Inspect live detected AI coding harnesses on this machine and in the current workspace, including model choices, per-model effort, binary versions, config/rule/policy paths, capabilities, installed plugins, and MCP server names from ~/.config/harness-detection/.
---

# Inspect Detected Harnesses (`harness-detect`)

Choose the single call that answers the question. Skip registry scans, watcher checks and workspace inspection for model requests.

## Models

Use `hd_list_models` on the same stdio session. Omit `harness_ids` for all providers. Scope only when the user selects a harness. Read compact results from `structuredContent`.

- For counts or availability, use `{"view":"summary","mode":"cache-only"}`.
- For choices, go directly to `{"view":"picker","mode":"cache-only"}`. Keep providers distinct using `routeId`. Preserve stale labels and distinguish missing, signed-out, unsupported and unavailable rows.
- When a selected harness may refresh in the background, use `{"view":"picker","harness_ids":["codex"],"mode":"auto","background_refresh":true}`. Render immediately. Read cache-only again when needed. If fresh choices are required now, omit `background_refresh` and wait for scoped auto. Use `refresh` only on explicit request.
- On 0.7.0 and later, add `include_effort:true` to picker calls for reasoning controls. Use `providers` for labels and `capabilities.kind` for filtering. Keep unknowns separate. Discovery cannot confirm generation access.
- For installation details or effort on older versions, use `{"view":"full","harness_ids":["codex"],"mode":"cache-only"}`. Show only reported values for the selected route.
- Only for images, add `"icons":"dark"` or `"icons":"light"` to a compact request. For a batch on 0.7.0, send `cached_icon_uris:[]` initially and cached URI keys later. Cache the returned `images` by URI. Otherwise read each missing `iconUri` via `resources/read` once. Keep image bytes out of chat.
- On older servers without `view`, use scoped cache-only and read the full snapshot.

## Other questions

- Use `hd_status` for detected IDs, watcher state, catalog layers and subscriber count.
- Use `hd_get_harness` with an ID for paths, file fingerprints, capabilities and installed plugins.
- Use `hd_scan_workspace` with `repo_path` to record repository markers.
- Run `hd_scan` only for a requested registry refresh. Set `include_unknown` when looking for unknown tools.

Never collect keys, tokens, cookies or MCP environment values.
