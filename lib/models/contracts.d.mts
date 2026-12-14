/** Stable additive list-models extension of harness-discovery@1. */
export type Mode = 'auto' | 'cache-only' | 'refresh';
export type IconTheme = 'light' | 'dark';
export interface IconRequest {
  readonly icons?: IconTheme;
}
export interface HarnessIcon {
  readonly mimeType: 'image/png';
  readonly base64: string;
  readonly sha256: string;
  readonly fallback: boolean;
}
export interface IconFields {
  readonly icon?: HarnessIcon;
}
export interface IconIndex {
  readonly icons?: Readonly<Record<string, HarnessIcon>>;
}
export interface ModelRequest extends IconRequest {
  readonly harnessIds?: readonly string[];
  readonly mode?: Mode;
}
export interface ModelToolArguments extends IconRequest {
  readonly view?: ModelView;
  readonly background_refresh?: boolean;
  readonly harness_ids?: readonly string[];
  readonly mode?: Mode;
}
export interface Effort {
  readonly status: 'reported' | 'unsupported' | 'unreported';
  readonly values: readonly string[];
  readonly default: string | null;
  readonly source: 'reasoning-levels' | 'effort-levels' | 'variants' | 'pi-ai' | null;
}
export interface Model {
  readonly id: string;
  readonly type: string | null;
  readonly provider: string | null;
  readonly resolvedId: string | null;
  readonly variants: readonly string[];
  readonly effort: Effort;
}
export type Source = 'codex.debug.models' | 'claude.initialize' | 'gemini.list-models'
  | 'kiro.list-models' | 'opencode.model.list' | 'opencode.models'
  | 'pi.get_available_models' | 'pi.list-models' | 'ollama.tags' | 'lms.ls';
export type Failure = 'timeout' | 'output-limit' | 'invalid-response' | 'failed' | 'offline';
export interface Inventory {
  readonly scope: 'user' | 'isolated' | 'local' | null;
  readonly status: 'reported' | 'signed-out' | 'unavailable' | 'unreported' | 'unsupported';
  readonly reason: Failure | 'cache-miss' | 'no-cli' | 'no-adapter' | null;
  readonly source: Source | null;
  readonly models: readonly Model[];
}
export interface HarnessModels extends Inventory, IconFields {
  readonly id: string;
  readonly kind: 'harness' | 'local';
  readonly catalogSource: string;
  readonly installation: 'cli' | 'app' | 'config-only' | 'absent';
  readonly binaries: readonly string[];
  readonly app: boolean;
  readonly configured: boolean;
  readonly observedAt: string | null;
  readonly expiresAt: string | null;
  readonly freshness: 'live' | 'cached' | 'stale' | 'none';
}
export interface ModelSnapshot {
  readonly ok: true;
  readonly schemaVersion: 1;
  readonly harnesses: readonly HarnessModels[];
}
export interface DiscoveryOptions {
  readonly env?: NodeJS.ProcessEnv;
}
export interface Binary {
  readonly name: string;
  readonly path: string;
  readonly resolvedPath: string;
  readonly mtimeMs: number;
}
export interface Definition {
  readonly id: string;
  readonly catalogSource: string;
  readonly binaries: readonly { readonly name: string }[];
  readonly apps: { readonly [platform: string]: readonly string[] | undefined };
  readonly envOverrides?: { readonly configDir: readonly string[] };
  readonly globalPaths: {
    readonly configDir: string;
    readonly altConfigDirs?: readonly string[];
    readonly instructionFiles?: readonly string[];
    readonly rulesDirs?: readonly string[];
    readonly policyDirs?: readonly string[];
  };
}
export interface Evidence {
  readonly binaries: readonly Binary[];
  readonly app: boolean;
  readonly configured: boolean;
}
export interface ProcessRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly input?: string;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly timeoutMs: number;
}
export type Outcome<T> = { ok: true; value: T } | { ok: false; reason: Failure | 'signed-out' };
export type Run = (args: readonly string[], input?: string, command?: string) => Promise<Outcome<string>>;
export interface Adapter {
  readonly binary: string;
  readonly source: Source;
  readonly args: readonly string[];
  readonly input?: string;
  readonly fallback?: { readonly source: Source; readonly args: readonly string[] };
}

export type ModelView = 'summary' | 'picker' | 'full';
export interface ModelSummary extends Pick<HarnessModels, 'id' | 'status' | 'freshness'> {
  readonly count: number;
  readonly iconUri?: string;
}
export interface PickerModel extends Pick<Model, 'id' | 'provider' | 'type'> {
  readonly routeId: string;
  readonly displayName: string;
}
export interface PickerRow extends ModelSummary {
  readonly models: readonly PickerModel[];
}
export interface CompactSnapshot<V extends 'summary' | 'picker', T extends ModelSummary> {
  readonly ok: true;
  readonly schemaVersion: 1;
  readonly view: V;
  readonly harnesses: readonly T[];
}
export type ModelToolSnapshot = ModelSnapshot | CompactSnapshot<'summary', ModelSummary> | CompactSnapshot<'picker', PickerRow>;
export interface ModelToolResult {
  readonly structuredContent: ModelToolSnapshot;
  readonly content: readonly [{ readonly type: 'text'; readonly text: string }];
  readonly isError: false;
}
