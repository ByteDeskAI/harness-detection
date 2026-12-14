import type { DiscoveryOptions, GenerationCheck, GenerationResult, ModelRequest, ModelSnapshot } from './contracts.mjs';
export type { Effort, HarnessModels, Mode, Model, ModelRequest, ModelSnapshot, ModelToolArguments } from './contracts.mjs';
export type { HarnessIcon, IconFields, IconIndex, IconRequest, IconTheme } from './contracts.mjs';
export declare class InvalidModelRequest extends Error {}
export declare function listModels(request?: ModelRequest, options?: DiscoveryOptions): Promise<ModelSnapshot>;
export type { ModelCapabilities, PickerProvider, ModelView, ModelSummary, PickerModel, PickerRow, CompactSnapshot, ModelToolSnapshot, ModelToolResult } from './contracts.mjs';
export type { GenerationCheck, GenerationResult, GenerationReceipt } from './contracts.mjs';
export declare function verifyGeneration(check: GenerationCheck): Promise<GenerationResult>;
