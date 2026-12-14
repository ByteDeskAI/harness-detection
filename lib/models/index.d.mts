import type { DiscoveryOptions, ModelRequest, ModelSnapshot } from './contracts.mjs';
export type { Effort, HarnessModels, Mode, Model, ModelRequest, ModelSnapshot, ModelToolArguments } from './contracts.mjs';
export type { HarnessIcon, IconFields, IconIndex, IconRequest, IconTheme } from './contracts.mjs';
export declare class InvalidModelRequest extends Error {}
export declare function listModels(request?: ModelRequest, options?: DiscoveryOptions): Promise<ModelSnapshot>;
export type { ModelView, ModelSummary, PickerModel, PickerRow, CompactSnapshot, ModelToolSnapshot, ModelToolResult } from './contracts.mjs';
