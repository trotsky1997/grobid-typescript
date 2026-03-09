import { existsSync } from "node:fs";
import { access } from "node:fs/promises";
import { CompiledArtifactSet, compiledArtifactSetForFamily, GROBID_ALL_WAPITI_MODEL_NAMES, GROBID_CORE_MODEL_NAMES, GrobidCompiledModelName, GrobidModelFamily, GrobidModelFlavor } from "./model_bundle.js";
import { hasEmbeddingProviderConfigured } from "./embedding_provider.js";
import { loadLabelsFromHfConfig } from "./layout_detector.js";

export interface GruClassifierArtifacts {
  modelPath: string;
  configPath: string;
}

export async function hasAnyCompiledModels(baseDir: string, family = getConfiguredModelFamily()): Promise<boolean> {
  return GROBID_ALL_WAPITI_MODEL_NAMES.some((modelName) =>
    hasCompiledArtifactsSync(baseDir, modelName, family, getFlavorForModel(modelName)),
  );
}

export async function hasAllCoreModels(baseDir: string): Promise<boolean> {
  const family = getConfiguredModelFamily();
  for (const modelName of GROBID_CORE_MODEL_NAMES) {
    const artifacts = await resolveArtifactsForModel(baseDir, modelName, family);
    if (!artifacts) {
      return false;
    }
  }
  return true;
}

export async function resolveModelDirFromCandidates(
  candidates: string[],
  family = getConfiguredModelFamily(),
): Promise<string | null> {
  for (const candidate of candidates) {
    if (family === "wapiti") {
      if (await hasAllCoreModels(candidate)) {
        return candidate;
      }
      continue;
    }
    if (await hasAnyCompiledModels(candidate, family)) {
      return candidate;
    }
  }
  return null;
}

export async function resolveConfiguredModelDir(
  explicitModelDir: string | undefined,
  defaultModelDir: string,
  fallbackDir = "/tmp",
): Promise<string | null> {
  const candidates = [explicitModelDir, process.env.GROBID_TS_ONNX_MODEL_DIR, defaultModelDir, fallbackDir].filter(
    (value): value is string => Boolean(value),
  );
  return resolveModelDirFromCandidates(candidates, getConfiguredModelFamily());
}

export async function resolveArtifactsForModel(
  baseDir: string,
  modelName: GrobidCompiledModelName,
  family = getConfiguredModelFamily(),
  flavor: GrobidModelFlavor = "default",
): Promise<CompiledArtifactSet | null> {
  const candidates = compiledArtifactSetForFamily(baseDir, modelName, family, flavor);
  for (const candidate of candidates) {
    const required = artifactRequiredPaths(candidate, family);
    if (await filesExist(...required)) {
      return candidate;
    }
  }
  return null;
}

export function getConfiguredModelFamily(): GrobidModelFamily {
  const family = (process.env.GROBID_TS_MODEL_FAMILY ?? "wapiti").toLowerCase();
  if (family === "wapiti" || family === "gru") {
    return family;
  }
  return "wapiti";
}

export function getConfiguredFlavor(kind: "header" | "segmentation" | "fulltext"): GrobidModelFlavor {
  const envName =
    kind === "header"
      ? process.env.GROBID_TS_HEADER_FLAVOR
      : kind === "segmentation"
        ? process.env.GROBID_TS_SEGMENTATION_FLAVOR
        : process.env.GROBID_TS_FULLTEXT_FLAVOR;
  return normalizeConfiguredFlavor(envName);
}

export function normalizeConfiguredFlavor(value: string | undefined): GrobidModelFlavor {
  const normalized = (value ?? "default").trim().toLowerCase();
  switch (normalized) {
    case "":
    case "default":
      return "default";
    case "blank":
      return "blank";
    case "article/light":
    case "article-light":
    case "light":
    case "header-article-light":
    case "segmentation-article-light":
    case "fulltext-article-light":
      return "article/light";
    case "article/light-ref":
    case "article-light-ref":
    case "light-ref":
    case "header-article-light-ref":
    case "segmentation-article-light-ref":
    case "fulltext-article-light-ref":
      return "article/light-ref";
    case "sdo/ietf":
    case "sdo-ietf":
    case "ietf":
      return "sdo/ietf";
    case "sdo/3gpp":
    case "sdo-3gpp":
    case "3gpp":
      return "sdo/3gpp";
    default:
      return "default";
  }
}

export function getFlavorForModel(modelName: GrobidCompiledModelName): GrobidModelFlavor {
  if (modelName === "header") {
    return getConfiguredFlavor("header");
  }
  if (modelName === "segmentation") {
    return getConfiguredFlavor("segmentation");
  }
  if (modelName === "fulltext") {
    return getConfiguredFlavor("fulltext");
  }
  return "default";
}

export async function resolveGruClassifierArtifacts(
  baseDir: string,
  modelName: "copyright_gru" | "license_gru",
): Promise<GruClassifierArtifacts | null> {
  const candidates = [
    {
      modelPath: `${baseDir}/${modelName}.onnx`,
      configPath: `${baseDir}/${modelName}.config.json`,
    },
    {
      modelPath: `${baseDir}/${modelName}/model.onnx`,
      configPath: `${baseDir}/${modelName}/config.json`,
    },
  ];
  for (const candidate of candidates) {
    if (await filesExist(candidate.modelPath, candidate.configPath)) {
      return candidate;
    }
  }
  return null;
}

export function hasCompiledArtifactsSync(
  baseDir: string,
  modelName: GrobidCompiledModelName,
  family = getConfiguredModelFamily(),
  flavor: GrobidModelFlavor = "default",
): boolean {
  if (family === "gru") {
    if (modelName !== "copyright_gru" && modelName !== "license_gru") {
      return false;
    }
    const candidates = [
      [`${baseDir}/${modelName}.onnx`, `${baseDir}/${modelName}.config.json`],
      [`${baseDir}/${modelName}/model.onnx`, `${baseDir}/${modelName}/config.json`],
    ];
    return candidates.some((candidate) => candidate.every((path) => existsSync(path)));
  }
  return compiledArtifactSetForFamily(baseDir, modelName, family, flavor).some((candidate) =>
    artifactRequiredPaths(candidate, family).every((path) => existsSync(path)),
  );
}

export function artifactRequiredPaths(candidate: CompiledArtifactSet, family: GrobidModelFamily): string[] {
  if (family === "wapiti") {
    return [candidate.modelPath, candidate.metadataPath!, candidate.featureVocabPath!];
  }
  if (family === "gru") {
    return [candidate.modelPath, candidate.configPath!];
  }
  return [candidate.modelPath];
}

export function isRunnableForFamily(
  modelName: GrobidCompiledModelName,
  family: GrobidModelFamily,
): boolean {
  if (family === "wapiti") {
    return true;
  }
  if (family === "gru") {
    return (modelName === "copyright_gru" || modelName === "license_gru") && hasEmbeddingProviderConfigured();
  }
  return false;
}

export async function resolveLayoutDetectorLabels(): Promise<string[]> {
  const rawLabels = process.env.GROBID_TS_LAYOUT_DETECTOR_LABELS;
  if (rawLabels) {
    return rawLabels
      .split(",")
      .map((label) => label.trim())
      .filter(Boolean);
  }

  const configPath = process.env.GROBID_TS_LAYOUT_DETECTOR_CONFIG;
  if (configPath) {
    return loadLabelsFromHfConfig(configPath);
  }

  return [];
}

async function filesExist(...paths: string[]): Promise<boolean> {
  try {
    await Promise.all(paths.map((path) => access(path)));
    return true;
  } catch {
    return false;
  }
}
