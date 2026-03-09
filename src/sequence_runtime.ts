import { CompiledOnnxMetadata, ModelTokenLabel, TokenLabel, ViterbiDecodeResult } from './types.js';

export interface SequenceLabelingModel {
  readonly metadata: CompiledOnnxMetadata;
  decodeFeatures(rawFeaturesByToken: string[][], featureColumnsByToken?: string[][]): Promise<ViterbiDecodeResult>;
  labelTokens(tokens: string[], rawFeaturesByToken: string[][], featureColumnsByToken?: string[][]): Promise<TokenLabel[]>;
  labelTokensDetailed(tokens: string[], rawFeaturesByToken: string[][], featureColumnsByToken?: string[][]): Promise<ModelTokenLabel[]>;
}
