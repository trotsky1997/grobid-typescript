import { CompiledArtifactSet, GrobidCompiledModelName, GrobidModelFamily } from './model_bundle.js';
import { SequenceLabelingModel } from './sequence_runtime.js';
import { CompiledWapitiOnnxModel } from './wapiti_runtime.js';

export async function createSequenceLabelingModel(
  modelName: GrobidCompiledModelName,
  family: GrobidModelFamily,
  artifacts: CompiledArtifactSet,
): Promise<SequenceLabelingModel> {
  switch (family) {
    case 'wapiti':
      if (!artifacts.metadataPath || !artifacts.featureVocabPath) {
        throw new Error(`Missing Wapiti artifacts for ${modelName}`);
      }
      return CompiledWapitiOnnxModel.create({
        modelPath: artifacts.modelPath,
        metadataPath: artifacts.metadataPath,
        featureVocabPath: artifacts.featureVocabPath,
      });
    case 'gru':
      throw new Error(`Sequence runtime for gru is not valid for ${modelName}`);
    default:
      throw new Error(`Unsupported model family: ${family satisfies never}`);
  }
}
