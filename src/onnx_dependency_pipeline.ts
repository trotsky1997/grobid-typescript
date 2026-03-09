import { GruTextClassifierOnnx } from "./text_classifier_onnx.js";
import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { CitationParserOnnx } from "./citation_onnx.js";
import { DateParserOnnx } from "./date_onnx.js";
import { FigureParserOnnx } from "./figure_onnx.js";
import { FulltextParserOnnx } from "./fulltext_onnx.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { HeaderParserOnnx } from "./header_onnx.js";
import { NameParserOnnx } from "./name_onnx.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import { SegmentationParserOnnx } from "./segmentation_onnx.js";
import { ParseTarget, OnnxPipelineDependencies } from "./document_pipeline.js";
import { YoloLayoutDetector } from "./layout_detector.js";

export async function resolveOnnxPipelineDependencies(input: {
  target: ParseTarget;
  getHeaderParser: () => Promise<HeaderParserOnnx | null>;
  getNameHeaderParser: () => Promise<NameParserOnnx | null>;
  getAffiliationParser: () => Promise<AffiliationAddressParserOnnx | null>;
  getDateParser: () => Promise<DateParserOnnx | null>;
  getSegmentationParser: () => Promise<SegmentationParserOnnx | null>;
  getReferenceSegmenter: () => Promise<ReferenceSegmenterOnnx | null>;
  getCitationParser: () => Promise<CitationParserOnnx | null>;
  getPatentCitationParser: () => Promise<PatentCitationParserOnnx | null>;
  getFulltextParser: () => Promise<FulltextParserOnnx | null>;
  getFigureParser: () => Promise<FigureParserOnnx | null>;
  getTableParser: () => Promise<FigureParserOnnx | null>;
  getFundingParser: () => Promise<FundingParserOnnx | null>;
  getCopyrightClassifier: () => Promise<GruTextClassifierOnnx | null>;
  getLicenseClassifier: () => Promise<GruTextClassifierOnnx | null>;
  getLayoutDetector: () => Promise<YoloLayoutDetector | null>;
}): Promise<{ dependencies: OnnxPipelineDependencies; layoutDetector: YoloLayoutDetector | null }> {
  const {
    target,
    getHeaderParser,
    getNameHeaderParser,
    getAffiliationParser,
    getDateParser,
    getSegmentationParser,
    getReferenceSegmenter,
    getCitationParser,
    getPatentCitationParser,
    getFulltextParser,
    getFigureParser,
    getTableParser,
    getFundingParser,
    getCopyrightClassifier,
    getLicenseClassifier,
    getLayoutDetector,
  } = input;

  const needsHeader = target === "header" || target === "fulltext";
  const needsReferences = target === "references" || target === "fulltext";
  const needsBody = target === "fulltext";
  const needsSegmentation = target !== "header";
  const needsLayoutDetector = target === "references" || target === "fulltext";

  const [
    headerParser,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    segmentationParser,
    referenceSegmenter,
    citationParser,
    patentCitationParser,
    fulltextParser,
    figureParser,
    tableParser,
    fundingParser,
    copyrightClassifier,
    licenseClassifier,
    layoutDetector,
  ] = await Promise.all([
    needsHeader ? getHeaderParser() : Promise.resolve(null),
    needsHeader ? getNameHeaderParser() : Promise.resolve(null),
    needsHeader ? getAffiliationParser() : Promise.resolve(null),
    needsHeader ? getDateParser() : Promise.resolve(null),
    needsSegmentation ? getSegmentationParser() : Promise.resolve(null),
    needsReferences ? getReferenceSegmenter() : Promise.resolve(null),
    needsReferences ? getCitationParser() : Promise.resolve(null),
    needsReferences ? getPatentCitationParser() : Promise.resolve(null),
    needsBody ? getFulltextParser() : Promise.resolve(null),
    needsBody ? getFigureParser() : Promise.resolve(null),
    needsBody ? getTableParser() : Promise.resolve(null),
    needsBody ? getFundingParser() : Promise.resolve(null),
    needsHeader ? getCopyrightClassifier() : Promise.resolve(null),
    needsHeader ? getLicenseClassifier() : Promise.resolve(null),
    needsLayoutDetector ? getLayoutDetector() : Promise.resolve(null),
  ]);

  return {
    dependencies: {
      headerParser,
      nameHeaderParser,
      affiliationParser,
      dateParser,
      segmentationParser,
      referenceSegmenter,
      citationParser,
      patentCitationParser,
      fulltextParser,
      figureParser,
      tableParser,
      fundingParser,
      copyrightClassifier,
      licenseClassifier,
    },
    layoutDetector,
  };
}
