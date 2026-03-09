import process from "node:process";
import {
  compiledArtifactBasename,
  GROBID_ALL_WAPITI_MODEL_NAMES,
  GROBID_CORE_MODEL_NAMES,
  GROBID_MODEL_FAMILIES,
  GROBID_MODEL_FLAVORS,
} from "./model_bundle.js";
import {
  getConfiguredFlavor,
  getConfiguredModelFamily,
  getFlavorForModel,
  hasCompiledArtifactsSync,
  isRunnableForFamily,
} from "./model_resolution_pipeline.js";
import { hasEmbeddingProviderConfigured } from "./embedding_provider.js";

export function buildExtractorHealth(configuredModelDir: string, version: string): Record<string, unknown> {
  const modelFamily = getConfiguredModelFamily();
  const activeFlavors = {
    header: getConfiguredFlavor("header"),
    segmentation: getConfiguredFlavor("segmentation"),
    fulltext: getConfiguredFlavor("fulltext"),
  };
  const discoveredModels = GROBID_ALL_WAPITI_MODEL_NAMES.filter((modelName) =>
    hasCompiledArtifactsSync(configuredModelDir, modelName, modelFamily, getFlavorForModel(modelName)),
  );
  const runnableModels = discoveredModels.filter((modelName) => isRunnableForFamily(modelName, modelFamily));
  return {
    ok: true,
    engine: "pure-typescript-onnx",
    layoutEngine: process.env.GROBID_TS_LAYOUT_ENGINE === "mupdf" ? "mupdf" : "poppler",
    layoutDetector: process.env.GROBID_TS_LAYOUT_DETECTOR_MODEL ? "onnx" : "disabled",
    layoutDetectorModel: process.env.GROBID_TS_LAYOUT_DETECTOR_MODEL ?? null,
    version,
    runtime: process.version,
    modelDir: configuredModelDir,
    embeddingsConfigured: hasEmbeddingProviderConfigured(),
    modelFamily,
    activeFlavors,
    resolvedCoreArtifacts: {
      header: hasCompiledArtifactsSync(configuredModelDir, "header", modelFamily, activeFlavors.header)
        ? compiledArtifactBasename("header", modelFamily, activeFlavors.header)
        : null,
      segmentation: hasCompiledArtifactsSync(configuredModelDir, "segmentation", modelFamily, activeFlavors.segmentation)
        ? compiledArtifactBasename("segmentation", modelFamily, activeFlavors.segmentation)
        : null,
      fulltext: hasCompiledArtifactsSync(configuredModelDir, "fulltext", modelFamily, activeFlavors.fulltext)
        ? compiledArtifactBasename("fulltext", modelFamily, activeFlavors.fulltext)
        : null,
    },
    coreModels: GROBID_CORE_MODEL_NAMES,
    discoveredModels,
    runnableModels,
    compiledModels: runnableModels,
    availableFamilies: Object.fromEntries(
      GROBID_MODEL_FAMILIES.map((family) => [
        family,
        {
          discoveredModels: GROBID_ALL_WAPITI_MODEL_NAMES.filter((modelName) =>
            hasCompiledArtifactsSync(configuredModelDir, modelName, family, getFlavorForModel(modelName)),
          ),
          runnableModels: GROBID_ALL_WAPITI_MODEL_NAMES.filter((modelName) =>
            hasCompiledArtifactsSync(configuredModelDir, modelName, family, getFlavorForModel(modelName)),
          ).filter((modelName) => isRunnableForFamily(modelName, family)),
        },
      ]),
    ),
    supportedFlavors: GROBID_MODEL_FLAVORS,
  };
}

