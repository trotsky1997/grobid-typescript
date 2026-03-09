import { resolveLayoutDetection } from "./layout_detection_pipeline.js";
import { resolveOnnxPipelineDependencies } from "./onnx_dependency_pipeline.js";
import { runOnnxParsingPipeline } from "./document_pipeline.js";
import { LayoutRegion, ParsedPdfSections } from "./types.js";
import { PdfTextBundle } from "./pdf_io_pipeline.js";
import { ParserRegistry } from "./parser_registry_pipeline.js";
import { YoloLayoutDetector } from "./layout_detector.js";

export interface ExtractorParsePipelineOptions {
  textBundle: PdfTextBundle;
  pdfPath: string;
  start: number;
  end: number;
  target: "header" | "references" | "fulltext";
  parserRegistry: ParserRegistry;
  detectLayoutRegionsCached: (
    detector: YoloLayoutDetector,
    pdfPath: string,
    start: number,
    end: number,
  ) => Promise<LayoutRegion[]>;
}

export async function parsePdfWithOnnxPipeline(
  options: ExtractorParsePipelineOptions,
): Promise<ParsedPdfSections | null> {
  const { textBundle, pdfPath, start, end, target, parserRegistry, detectLayoutRegionsCached } = options;

  const { dependencies, layoutDetector } = await resolveOnnxPipelineDependencies({
    target,
    getHeaderParser: () => parserRegistry.getHeaderParser(),
    getNameHeaderParser: () => parserRegistry.getNameHeaderParser(),
    getAffiliationParser: () => parserRegistry.getAffiliationParser(),
    getDateParser: () => parserRegistry.getDateParser(),
    getSegmentationParser: () => parserRegistry.getSegmentationParser(),
    getReferenceSegmenter: () => parserRegistry.getReferenceSegmenter(),
    getCitationParser: () => parserRegistry.getCitationParser(),
    getPatentCitationParser: () => parserRegistry.getPatentCitationParser(),
    getFulltextParser: () => parserRegistry.getFulltextParser(),
    getFigureParser: () => parserRegistry.getFigureParser(),
    getTableParser: () => parserRegistry.getTableParser(),
    getFundingParser: () => parserRegistry.getFundingParser(),
    getCopyrightClassifier: () => parserRegistry.getCopyrightClassifier(),
    getLicenseClassifier: () => parserRegistry.getLicenseClassifier(),
    getLayoutDetector: () => parserRegistry.getLayoutDetector(),
  });

  const { layoutRegions } = await resolveLayoutDetection({
    textBundle,
    pdfPath,
    start,
    end,
    layoutDetector,
    detectLayoutRegionsCached,
  });

  return runOnnxParsingPipeline({
    textBundle,
    layoutRegions,
    target,
    dependencies,
  });
}

