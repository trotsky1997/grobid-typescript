import { AffiliationFeatureGenerator, AffiliationLexicon } from "./affiliation_features.js";
import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { CitationFeatureGenerator, CitationLexicon } from "./citation_features.js";
import { CitationParserOnnx } from "./citation_onnx.js";
import { DateFeatureGenerator } from "./date_features.js";
import { DateParserOnnx } from "./date_onnx.js";
import { FigureFeatureGenerator, FigureLexicon } from "./figure_features.js";
import { FigureParserOnnx } from "./figure_onnx.js";
import { FulltextFeatureGenerator } from "./fulltext_features.js";
import { FulltextParserOnnx } from "./fulltext_onnx.js";
import { FundingFeatureGenerator, FundingLexicon } from "./funding_features.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { GruTextClassifierOnnx } from "./text_classifier_onnx.js";
import { HeaderFeatureGenerator, HeaderLexicon } from "./header_features.js";
import { HeaderParserOnnx } from "./header_onnx.js";
import { loadLabelsFromHfConfig, YoloLayoutDetector } from "./layout_detector.js";
import { NameFeatureGenerator, NameLexicon } from "./name_features.js";
import { NameParserOnnx } from "./name_onnx.js";
import {
  getConfiguredFlavor,
  getConfiguredModelFamily,
  GruClassifierArtifacts,
  resolveArtifactsForModel,
  resolveGruClassifierArtifacts,
  resolveLayoutDetectorLabels,
} from "./model_resolution_pipeline.js";
import { GrobidCompiledModelName, GrobidModelFlavor } from "./model_bundle.js";
import { PatentCitationFeatureGenerator } from "./patent_features.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { ReferenceFeatureGenerator, ReferenceLexicon } from "./reference_features.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import { SegmentationFeatureGenerator, SegmentationLexicon } from "./segmentation_features.js";
import { SegmentationParserOnnx } from "./segmentation_onnx.js";
import { createSequenceLabelingModel } from "./sequence_model_factory.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";

export async function createSequenceModel(
  baseDir: string | null,
  modelName: GrobidCompiledModelName,
  flavor: GrobidModelFlavor = "default",
): Promise<SequenceLabelingModel | null> {
  if (!baseDir) {
    return null;
  }
  const family = getConfiguredModelFamily();
  const artifacts = await resolveArtifactsForModel(baseDir, modelName, family, flavor);
  if (!artifacts) {
    return null;
  }
  try {
    return await createSequenceLabelingModel(modelName, family, artifacts);
  } catch {
    return null;
  }
}

export async function createHeaderParser(baseDir: string | null): Promise<HeaderParserOnnx | null> {
  const [model, lexicon] = await Promise.all([
    createSequenceModel(baseDir, "header", getConfiguredFlavor("header")),
    HeaderLexicon.load(),
  ]);
  if (!model) {
    return null;
  }
  return new HeaderParserOnnx(model, new HeaderFeatureGenerator(lexicon));
}

export async function createSegmentationParser(baseDir: string | null): Promise<SegmentationParserOnnx | null> {
  const [model, lexicon] = await Promise.all([
    createSequenceModel(baseDir, "segmentation", getConfiguredFlavor("segmentation")),
    SegmentationLexicon.load(),
  ]);
  if (!model) {
    return null;
  }
  return new SegmentationParserOnnx(model, new SegmentationFeatureGenerator(lexicon));
}

export async function createNameHeaderParser(baseDir: string | null): Promise<NameParserOnnx | null> {
  const [model, lexicon] = await Promise.all([createSequenceModel(baseDir, "name-header"), NameLexicon.load()]);
  if (!model) {
    return null;
  }
  return new NameParserOnnx(model, new NameFeatureGenerator(lexicon, "header"), "header");
}

export async function createAffiliationParser(baseDir: string | null): Promise<AffiliationAddressParserOnnx | null> {
  const [model, lexicon] = await Promise.all([
    createSequenceModel(baseDir, "affiliation-address"),
    AffiliationLexicon.load(),
  ]);
  if (!model) {
    return null;
  }
  return new AffiliationAddressParserOnnx(model, new AffiliationFeatureGenerator(lexicon));
}

export async function createNameCitationParser(baseDir: string | null): Promise<NameParserOnnx | null> {
  const [model, lexicon] = await Promise.all([createSequenceModel(baseDir, "name-citation"), NameLexicon.load()]);
  if (!model) {
    return null;
  }
  return new NameParserOnnx(model, new NameFeatureGenerator(lexicon, "citation"), "citation");
}

export async function createDateParser(baseDir: string | null): Promise<DateParserOnnx | null> {
  const model = await createSequenceModel(baseDir, "date");
  if (!model) {
    return null;
  }
  return new DateParserOnnx(model, new DateFeatureGenerator());
}

export async function createCitationParser(
  baseDir: string | null,
  deps: { nameCitationParser: NameParserOnnx | null; dateParser: DateParserOnnx | null },
): Promise<CitationParserOnnx | null> {
  const [model, lexicon] = await Promise.all([createSequenceModel(baseDir, "citation"), CitationLexicon.load()]);
  if (!model) {
    return null;
  }
  return new CitationParserOnnx(
    model,
    new CitationFeatureGenerator(lexicon),
    deps.nameCitationParser ?? undefined,
    deps.dateParser ?? undefined,
  );
}

export async function createPatentCitationParser(baseDir: string | null): Promise<PatentCitationParserOnnx | null> {
  const model = await createSequenceModel(baseDir, "patent-citation");
  if (!model) {
    return null;
  }
  return new PatentCitationParserOnnx(model, new PatentCitationFeatureGenerator());
}

export async function createFulltextParser(baseDir: string | null): Promise<FulltextParserOnnx | null> {
  const model = await createSequenceModel(baseDir, "fulltext", getConfiguredFlavor("fulltext"));
  if (!model) {
    return null;
  }
  return new FulltextParserOnnx(model, new FulltextFeatureGenerator());
}

export async function createFigureParser(baseDir: string | null): Promise<FigureParserOnnx | null> {
  const [model, lexicon] = await Promise.all([createSequenceModel(baseDir, "figure"), FigureLexicon.load()]);
  if (!model) {
    return null;
  }
  return new FigureParserOnnx(model, new FigureFeatureGenerator(lexicon), "figure");
}

export async function createFundingParser(baseDir: string | null): Promise<FundingParserOnnx | null> {
  const [model, lexicon] = await Promise.all([
    createSequenceModel(baseDir, "funding-acknowledgement"),
    FundingLexicon.load(),
  ]);
  if (!model) {
    return null;
  }
  return new FundingParserOnnx(model, new FundingFeatureGenerator(lexicon));
}

export async function createTableParser(baseDir: string | null): Promise<FigureParserOnnx | null> {
  const [model, lexicon] = await Promise.all([createSequenceModel(baseDir, "table"), FigureLexicon.load()]);
  if (!model) {
    return null;
  }
  return new FigureParserOnnx(model, new FigureFeatureGenerator(lexicon), "table");
}

export async function createReferenceSegmenter(baseDir: string | null): Promise<ReferenceSegmenterOnnx | null> {
  const [model, lexicon] = await Promise.all([
    createSequenceModel(baseDir, "reference-segmenter"),
    ReferenceLexicon.load(),
  ]);
  if (!model) {
    return null;
  }
  return new ReferenceSegmenterOnnx(model, new ReferenceFeatureGenerator(lexicon));
}

export async function createLayoutDetector(): Promise<YoloLayoutDetector | null> {
  const modelPath = process.env.GROBID_TS_LAYOUT_DETECTOR_MODEL;
  if (!modelPath) {
    return null;
  }

  const labels = await resolveLayoutDetectorLabels();
  if (labels.length === 0) {
    return null;
  }

  const detectorSize = Number(process.env.GROBID_TS_LAYOUT_DETECTOR_SIZE ?? 640);
  const confidenceThreshold = Number(process.env.GROBID_TS_LAYOUT_DETECTOR_THRESHOLD ?? 0.25);
  const iouThreshold = Number(process.env.GROBID_TS_LAYOUT_DETECTOR_IOU ?? 0.45);
  return YoloLayoutDetector.create({
    modelPath,
    labels,
    inputWidth: detectorSize,
    inputHeight: detectorSize,
    confidenceThreshold,
    iouThreshold,
  });
}

export async function createGruClassifier(
  baseDir: string | null,
  modelName: "copyright_gru" | "license_gru",
): Promise<GruTextClassifierOnnx | null> {
  if (!baseDir) {
    return null;
  }
  const artifacts: GruClassifierArtifacts | null = await resolveGruClassifierArtifacts(baseDir, modelName);
  if (!artifacts) {
    return null;
  }
  return GruTextClassifierOnnx.create(artifacts.modelPath, artifacts.configPath);
}

