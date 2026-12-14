---
type: Reference
title: Model discovery for pickers and integrations
description: Read installation evidence, model routes and per-model effort options through the Node API, CLI, MCP or Harness SPI.
status: stable
tags: [models, reasoning, thinking, cli, mcp, spi]
generated:
  by: process:harness-detection
  at: "2026-12-14T17:51:00Z"
stale_after: "2027-06-14T17:51:00Z"
---

# Model discovery for pickers and integrations

Harness Detection 0.4.0 introduces model discovery. The CLI, MCP, Node API and Harness SPI all return version 1 of the model snapshot.

To open a picker immediately, read installed coding tools and cached model choices without starting a probe.

```sh
node scripts/harness-detection.mjs models --mode cache-only
```

To update a selection, ask your harness to refresh just Codex and Pi and show the effort choices for each model.

```sh
node scripts/harness-detection.mjs models --harnesses codex,pi --mode refresh
```

The CLI prints JSON. By default the MCP tool `hd_list_models` returns the same snapshot in `structuredContent` and as JSON text in `content[0].text`. Its arguments for the second example are `{"harness_ids":["codex","pi"],"mode":"refresh"}`. Set `HARNESS_DETECTION_NO_AUTOSTART=1` when launching the stdio server if you only need on-demand reads and want to skip the existing watcher bootstrap.

## Compact MCP views

Starting with 0.6.0, check for `view` in the `hd_list_models` input schema. Keep the stdio session open across requests. Skip status, scan and workspace calls for a picker.

| Arguments | Result |
| --- | --- |
| `{"view":"summary","mode":"cache-only"}` | Each harness has `id`, `status`, `freshness` and `count`. A cache miss has freshness `none`. |
| `{"view":"picker","mode":"cache-only","icons":"dark"}` | Adds a harness `iconUri` when available and a `models` array with opaque `routeId`, nullable `provider`, model `id`, `displayName` and nullable `type`. |
| `{"view":"picker","harness_ids":["codex"],"mode":"auto","background_refresh":true}` | Returns cached choices immediately. Schedules a probe on a miss or stale result. |
| `{"view":"full","harness_ids":["codex"],"mode":"auto"}` | Waits for fresh data if needed. Includes effort, variants and installation details. |

Compact responses carry `ok`, `schemaVersion`, `view` and `harnesses` in `structuredContent`. Text gives counts and status. Omit `view` or use `full` for the original JSON text and snapshot. Compact views default to cache-only on the server. Pass the mode explicitly because some clients apply the legacy schema default of auto.

Background refresh requires a compact view, explicit auto mode and exactly one harness ID. Cache-only never probes. Explicit refresh always waits. Concurrent probes for the same cache key share work within a process. Read cache-only later to see the update or use scoped auto to wait. There is no push notification. Probe failures follow the normal failure cache policy. A server exit or unwritable cache can prevent an update.

Request a theme on either compact view to receive `harness-detection://icons/{sha256}`. Discover the template through `resources/templates/list` and pass the returned URI to `resources/read` for a PNG `blob`. Cache it by URI across harnesses and themes. Legacy full requests still embed image data. CLI, Node and SPI keep their existing arguments.

## Provider picker and image cache

In 0.7.0, omit `harness_ids` to list every detected harness and provider. A first launch can use this single MCP request. Use `cache-only` for an immediate read with no probes. The capability-aware cache uses a new key, so an upgrade needs one `auto` or `refresh` read before cached choices appear.

```json
{"view":"picker","mode":"auto","icons":"dark","cached_icon_uris":[],"include_effort":true}
```

Each harness has a `providers` array with one `id`, friendly `name` and optional `iconUri` per group. Match the model's nullable `provider` to that ID within the same harness. A null ID uses the harness label. Keep the opaque `routeId` for selection. A model's `resolvedId` is null when the source has no alias resolution. Set `include_effort` only on picker requests to receive each model's full `effort` and raw `variants`. Clear incompatible effort when changing routes. Never invent a default.

Picker and full rows include `capabilities.kind` (chat, embedding, decision or unknown), `contextWindow` in tokens, `vision` and `tools`. Missing numerical or boolean evidence is null. Use only chat rows for a chat picker. Preserve unknowns separately. Classification uses explicit types, native chat lists, recognized Pi text APIs, OpenCode text output with tools or Ollama metadata. The original nullable `type` stays unchanged for route identity. Names alone never determine capabilities.

With a theme on summary or picker, omit `cached_icon_uris` for references only. Pass an empty array for the first batch. Cache each entry of `structuredContent.images` by its full URI and send up to 128 cached URIs on later reads, including after a theme change. The response contains each missing referenced PNG once and an empty object on a complete hit. Each value has the same fields as a harness icon. Ignore unknown hashes and use `resources/read` for individual misses. No model contains image bytes.

The Node API also exports `verifyGeneration({ harness, routeId, generate })`. Supply a current picker row and an application callback for a user-initiated generation. It receives the harness ID and selected route and returns a receipt with the actual route ID and outcome (`generated`, `denied` or `inconclusive`). Only a matching generation confirms `verified`. A matching denial yields `unavailable`. Other outcomes, exceptions and mismatched receipts yield `unknown`. Missing, stale, non-chat and unreported routes skip the callback. The callback may incur provider charges. Discovery never invokes it or stores generation results.

## Harness icons

Harness Detection 0.5.0 adds the optional `harness-icons` feature. Ask your harness to show cached model choices with dark-theme icons.

```sh
node scripts/harness-detection.mjs models --mode cache-only --icons dark
```

Send `{"mode":"cache-only","icons":"dark"}` to `hd_list_models` or use the same object as SPI `list-models` params. Choose `light` or `dark` for the current theme. For releases before 0.5.0, omit `icons`. Omitting it also keeps current responses compact. The option works in every discovery mode.

Each `harnesses[]` row can carry one `icon`. It belongs to the harness or local runtime. Compact picker groups can also reference separate provider artwork.

| Field | Meaning |
| --- | --- |
| `mimeType` | `image/png` for a 64 × 64 image |
| `base64` | Standard Base64 of the PNG bytes without a data URL prefix |
| `sha256` | Lowercase SHA-256 of the decoded bytes, suitable as an image cache key |
| `fallback` | `true` for the generic terminal glyph |

Decode the bytes once per hash. For a web client, set an image element's `src` to `data:image/png;base64,` followed by `icon.base64`. Native clients can pass decoded bytes to their image loader. Keep the harness ID as the identity. On a theme change, use a cache-only read. Treat an absent icon as a request to show the text label.

```js
import { listModels } from './lib/models/index.mjs';

const snapshot = await listModels({ mode: 'cache-only', icons: 'dark' });
for (const { id, icon } of snapshot.harnesses) {
  if (icon) console.log(id, icon.sha256, Buffer.from(icon.base64, 'base64').length);
}
```

The package includes Codex light and dark artwork and shared artwork for Claude Code, Gemini CLI, Ollama and LM Studio. Anthropic and OpenAI Codex reuse the corresponding harness art. OpenCode, MLX, oMLX, Pair and Strata have packaged monograms. Unrecognized IDs receive a generic glyph. A missing or damaged image falls back to that glyph if available. Images load from the installed package without network requests or extra probes. No image bytes are written to model caches, registries or event logs.

The marks identify their respective products and remain the property of their owners. `catalog/icons/manifest.json` records the sources and hashes of the originals and bundled PNGs.

## Node API

Use the public module from the installed plugin root. Its TypeScript declarations export `ModelRequest`, `ModelSnapshot`, `HarnessModels`, `Model`, `Effort`, `IconTheme` and `HarnessIcon`. CLI and MCP independently translate their arguments for the same operation. Neither calls the other.

```js
import { listModels } from './lib/models/index.mjs';

const initial = await listModels({ mode: 'cache-only' });
const selected = await listModels({ harnessIds: ['codex'] });
```

For a picker, render installation evidence and cached choices immediately. On selection, call the default `auto` mode for that harness. Offer `refresh` after login or a provider change. Use the tuple of harness ID, provider and model ID as the route key. Read effort from the selected row each time it changes. Clear the old value if the next row does not support it. Only preselect a reported default. Leave an unreported effort unset. A local inventory may include embedding models. Check `capabilities.kind` before displaying a chat option.

## Harness SPI

Resolve the existing `harness-discovery@1` provider. Check its `features` for `list-models` and, when requesting icons, `harness-icons`. Use its advertised exec transport and timeout. State files do not serve this operation. Older providers may lack the feature. The SPI 0.2 envelope and contract version 1.0.0 stay unchanged. Write one JSON line to the provider's stdin and read the snapshot from `result` when `ok` is true.

```json
{"spi":"0.2","id":"picker-1","contract":"harness-discovery@1","op":"list-models","params":{"harnessIds":["codex","pi"],"mode":"refresh"}}
```

This versioned provider extension needs no separate service. A client that restricts operations to a fixed contract list will need to allow the extension before calling it.

## Version 1 result

The top level contains `ok: true`, `schemaVersion: 1` and `harnesses[]`. An individual failure leaves other sources usable. Omitting the filter returns detected entries. Explicitly selecting a known but absent tool returns an `absent` row. Empty filters, unknown IDs, more than 128 IDs, unknown fields, invalid themes and invalid modes fail validation.

| Field on each harness | Meaning |
| --- | --- |
| `id`, `kind`, `catalogSource` | Catalog ID, `harness` or `local`, and the winning definition layer. Fresh static SPI contributions override bundled and remote entries. Custom definitions win last. Pi, Ollama and LM Studio have native fallbacks when absent from the catalog. |
| `installation`, `binaries`, `app`, `configured` | Strongest evidence in order of `cli`, `app`, `config-only`, `absent`. Binary names and the two flags preserve overlapping signals. A config directory alone cannot launch a probe. |
| `status`, `reason` | `reported` has model rows. `signed-out` requires an explicit sign-in failure. `unavailable` covers a missing CLI, an offline engine, invalid output, timeouts and failures. `unreported` means an empty list or cache miss. `unsupported` means no native adapter. `reason` is a short code or null. |
| `scope`, `source` | `user`, `isolated` or `local` and the exact adapter operation. Both are null without a probe result. An isolated list may omit custom routes. |
| `observedAt`, `expiresAt`, `freshness` | UTC timestamps of the probe and cache expiry, or null. Freshness is `live`, `cached`, `stale` or `none`. |
| `models[]` | Each model has `id`, nullable `provider`, nullable `resolvedId`, nullable `type`, raw variant identifiers in `variants` and its own `effort`. A listed route does not prove authorization or availability for generation. |

Each `effort` has `status` (`reported`, `unsupported` or `unreported`), `values[]`, nullable `default` and nullable `source`. Explicitly unsupported effort and missing metadata are distinct. A default must match one of the reported choices.

## Probe boundaries and caching

| Source | Native metadata and limits |
| --- | --- |
| Codex | Debug model catalog, filtered to list visibility. Reasoning levels and default come from that model. |
| Claude Code | Safe-mode initialize control response with user settings, hooks disabled, strict MCP configuration, no tools, no slash commands and no session persistence. Preserves aliases and reported resolutions. |
| Gemini CLI and Kiro CLI | JSON lists. No effort values are synthesized. |
| OpenCode | Standalone plugin inventory first. Only an explicit empty inventory permits user configuration. Otherwise isolate the config directory. Keep enabled provider/model pairs, separate variants and recognize only explicit effort labels. A plain model list can supply routes without effort data. |
| Pi | Extension-free, tool-free, session-free RPC model inventory. The installed Pi AI helper computes supported thinking levels for each runtime row. Missing helpers leave choices unknown. The text list is a fallback. |
| Ollama and LM Studio | Local sources are distinct from harness routes. Ollama reads running loopback tags and requests metadata from `/api/show` for up to 32 tags, four at a time within the shared deadline. Tags remain visible if metadata is unavailable. LM Studio lists disk models only after its daemon reports running. Neither engine is started by discovery. |

Model probes run only on request. Each child has a five-second limit and a combined four MiB output budget. Each source has an eight-second budget across retries. Ollama has a 1.5-second limit. No user message, model load, install or login command is sent. Native tools may consult their own services. The plugin stores only normalized results, never raw CLI output, provider settings, tokens or stderr.

`auto` reuses successful lists for five minutes and other probe results for 30 seconds. `cache-only` reads even expired results, marks them stale and starts no probe. `refresh` bypasses cached results. Concurrent requests within one process share probes. The private per-source cache in `models-v1/` under the [detection home](registry-and-cli.md) is shared across processes with the same binary and user profile. Installation evidence is checked on every call. A missing or invalid cache is safe to discard.

The [watcher](../workflows/watchers-and-discovery.md) and registry scans never populate this cache. New harness definitions contribute installation evidence only. To add model support, implement a fixed native metadata adapter, a validated translator and isolated fixture tests in Harness Detection.

## Reproduce the stdio benchmark

Run from the 0.6.0 repository root with Node 24 on macOS or Linux. The first command group runs the same client against the archived 0.5.0 source. The temporary directory contains only the extracted baseline.

```sh
(
set -e
baseline=$(mktemp -d)
git archive a9d8184 | tar -x -C "$baseline"
client="$PWD/tools/benchmark-models.mts"
(cd "$baseline" && node "$client" --legacy)
rm -r "$baseline"
node "$client"
)
```

The client isolates HOME and PATH, disables watcher bootstrap, and seeds 40 synthetic models each for Codex and Gemini. Cold samples include process startup, MCP initialization and the first cache-only call. Warm samples reuse stdio. Timing ends after parsing, validation and building option strings or count labels. No graphical UI, real provider, model inference or icon fetch is timed. Bytes are maximum tool response sizes including the newline. Request ID length accounts for small differences.

Paired run on Node 24.22.0. Each latency cell shows p50 / p95 in milliseconds.

| Case | Samples | 0.5.0 full | 0.6.0 default | 0.6.0 summary | 0.6.0 picker |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cold, 80 | 20 | 57.017 / 62.613 | 57.623 / 58.799 | 56.192 / 58.025 | 56.461 / 60.121 |
| Warm, 80 | 100 | 0.464 / 0.665 | 0.471 / 0.678 | 0.317 / 0.547 | 0.385 / 0.661 |
| Warm, 40 | 100 | 0.296 / 0.376 | 0.310 / 0.392 | 0.215 / 0.264 | 0.350 / 0.651 |
| Warm bytes, 80 | | 46,092 | 46,092 | 389 | 9,030 |
| Warm bytes, 40 | | 25,153 | 25,153 | 275 | 4,495 |

For 20 expired Codex reads with a 150 ms fixture delay, blocking auto took 186.341 / 189.676 ms (25,148 bytes). Background auto returned stale choices in 0.578 / 0.742 ms (4,492 bytes). Including an immediate blocking auto follow-up to obtain live data took 186.456 / 189.300 ms. Reusing stdio saves startup time. The smaller picker can still be slower for a single cached harness. Submillisecond results vary with host load.
