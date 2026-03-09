export type GrobidCompiledModelName =
  | "affiliation-address"
  | "citation"
  | "copyright_gru"
  | "date"
  | "figure"
  | "fulltext"
  | "funding-acknowledgement"
  | "header"
  | "license_gru"
  | "name-citation"
  | "name-header"
  | "patent-citation"
  | "reference-segmenter"
  | "segmentation"
  | "table";

export type GrobidModelFamily = "wapiti" | "gru";
export type GrobidModelFlavor = "default" | "blank" | "article/light" | "article/light-ref" | "sdo/ietf" | "sdo/3gpp";

export const GROBID_MODEL_FAMILIES: GrobidModelFamily[] = [
  "wapiti",
  "gru",
];

export const GROBID_MODEL_FLAVORS: GrobidModelFlavor[] = [
  "default",
  "blank",
  "article/light",
  "article/light-ref",
  "sdo/ietf",
  "sdo/3gpp",
];

export const GROBID_WAPITI_MODEL_SOURCES: Record<GrobidCompiledModelName, string> = {
  "affiliation-address": "affiliation-address/model.wapiti",
  citation: "citation/model.wapiti",
  "copyright_gru": "copyright_gru/model_weights.hdf5",
  date: "date/model.wapiti",
  figure: "figure/model.wapiti",
  fulltext: "fulltext/model.wapiti",
  "funding-acknowledgement": "funding-acknowledgement/model.wapiti",
  header: "header/model.wapiti",
  "license_gru": "license_gru/model_weights.hdf5",
  "name-citation": "name/citation/model.wapiti",
  "name-header": "name/header/model.wapiti",
  "patent-citation": "patent/citation/model.wapiti",
  "reference-segmenter": "reference-segmenter/model.wapiti",
  segmentation: "segmentation/model.wapiti",
  table: "table/model.wapiti",
};

export const GROBID_CORE_MODEL_NAMES: GrobidCompiledModelName[] = [
  "segmentation",
  "header",
  "name-header",
  "affiliation-address",
  "date",
  "reference-segmenter",
  "name-citation",
  "citation",
  "fulltext",
];

export const GROBID_ALL_WAPITI_MODEL_NAMES: GrobidCompiledModelName[] = Object.keys(
  GROBID_WAPITI_MODEL_SOURCES,
) as GrobidCompiledModelName[];

export interface CompiledArtifactSet {
  modelPath: string;
  metadataPath?: string;
  featureVocabPath?: string;
  configPath?: string;
  preprocessorPath?: string;
  runtimePath?: string;
}

const FLAVOR_SUFFIXES: Partial<Record<GrobidCompiledModelName, Partial<Record<GrobidModelFlavor, string>>>> = {
  header: {
    "article/light": "header-article-light",
    "article/light-ref": "header-article-light-ref",
    "sdo/ietf": "header-sdo-ietf",
    "sdo/3gpp": "header-sdo-3gpp",
  },
  segmentation: {
    "article/light": "segmentation-article-light",
    "article/light-ref": "segmentation-article-light-ref",
    "sdo/ietf": "segmentation-sdo-ietf",
    "sdo/3gpp": "segmentation-sdo-3gpp",
  },
  fulltext: {
    "article/light": "fulltext-article-light",
    "article/light-ref": "fulltext-article-light-ref",
  },
};

const FAMILY_SUFFIXES: Record<GrobidModelFamily, Partial<Record<GrobidCompiledModelName, string>>> = {
  wapiti: {},
  gru: {
    "copyright_gru": "copyright_gru",
    "license_gru": "license_gru",
  },
};
export function compiledArtifactSet(baseDir: string, modelName: GrobidCompiledModelName): CompiledArtifactSet {
  return {
    modelPath: `${baseDir}/${modelName}.onnx`,
    metadataPath: `${baseDir}/${modelName}.metadata.json`,
    featureVocabPath: `${baseDir}/${modelName}.features.tsv`,
  };
}

export function compiledArtifactSetForFamily(
  baseDir: string,
  modelName: GrobidCompiledModelName,
  family: GrobidModelFamily,
  flavor: GrobidModelFlavor = "default",
): CompiledArtifactSet[] {
  const names = familyArtifactNames(modelName, family, flavor);
  if (names.length === 0) {
    return [];
  }
  if (family === 'wapiti') {
    return names.flatMap((name) => [
      {
        modelPath: `${baseDir}/${name}.onnx`,
        metadataPath: `${baseDir}/${name}.metadata.json`,
        featureVocabPath: `${baseDir}/${name}.features.tsv`,
      },
      {
        modelPath: `${baseDir}/${name}/model.onnx`,
        metadataPath: `${baseDir}/${name}/metadata.json`,
        featureVocabPath: `${baseDir}/${name}/features.tsv`,
      },
      {
        modelPath: `${baseDir}/${name}/model.onnx`,
        metadataPath: `${baseDir}/${name}/${name}.metadata.json`,
        featureVocabPath: `${baseDir}/${name}/${name}.features.tsv`,
      },
      {
        modelPath: `${baseDir}/${name}-scoring.onnx`,
        metadataPath: `${baseDir}/${name}-scoring.metadata.json`,
        featureVocabPath: `${baseDir}/${name}-scoring.features.tsv`,
      },
    ]);
  }

  return names.flatMap((name) => [
    {
      modelPath: `${baseDir}/${name}.onnx`,
      configPath: `${baseDir}/${name}.config.json`,
    },
    {
      modelPath: `${baseDir}/${name}/model.onnx`,
      configPath: `${baseDir}/${name}/config.json`,
    },
  ]);
}

export function sourcePathForModel(
  modelName: GrobidCompiledModelName,
  flavor: GrobidModelFlavor = "default",
): string | null {
  if (flavor === "default" || flavor === "blank") {
    return GROBID_WAPITI_MODEL_SOURCES[modelName];
  }
  switch (modelName) {
    case "header":
    case "segmentation":
    case "fulltext":
      return `${modelName}/${flavor}/model.wapiti`;
    default:
      return GROBID_WAPITI_MODEL_SOURCES[modelName];
  }
}

export function compiledArtifactBasename(
  modelName: GrobidCompiledModelName,
  family: GrobidModelFamily,
  flavor: GrobidModelFlavor = "default",
): string | null {
  return familyArtifactNames(modelName, family, flavor)[0] ?? null;
}

function familyFlavorSuffix(_family: GrobidModelFamily): string | null {
  return null;
}

function flavoredFamilyVariantName(
  modelName: GrobidCompiledModelName,
  family: GrobidModelFamily,
  flavor: GrobidModelFlavor,
): string | null {
  if (flavor === "default" || flavor === "blank") {
    return null;
  }
  const flavoredName = FLAVOR_SUFFIXES[modelName]?.[flavor];
  const suffix = familyFlavorSuffix(family);
  if (!flavoredName || !suffix) {
    return null;
  }
  return `${flavoredName}${suffix}`;
}

function familyArtifactNames(
  modelName: GrobidCompiledModelName,
  family: GrobidModelFamily,
  flavor: GrobidModelFlavor,
): string[] {
  if (family === "wapiti") {
    const flavoredName = flavor !== "default" && flavor !== "blank" ? FLAVOR_SUFFIXES[modelName]?.[flavor] : undefined;
    return [flavoredName ?? modelName];
  }
  if (family === "gru") {
    const variant = FAMILY_SUFFIXES[family][modelName];
    return variant ? [variant] : [];
  }
  return [];
}
