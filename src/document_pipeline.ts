import { PdfLayoutDocument } from "./pdf_layout.js";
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
import { LayoutRegion, ParsedPdfSections } from "./types.js";
import { executeDocumentGraph } from "./document_graph_pipeline.js";

export type ParseTarget = "header" | "references" | "fulltext";

export interface PdfTextBundleLike {
  plainText: string;
  layoutText: string;
  bboxLayoutHtml?: string;
  layoutDocument?: PdfLayoutDocument;
}

export interface OnnxPipelineDependencies {
  headerParser: HeaderParserOnnx | null;
  nameHeaderParser: NameParserOnnx | null;
  affiliationParser: AffiliationAddressParserOnnx | null;
  dateParser: DateParserOnnx | null;
  segmentationParser: SegmentationParserOnnx | null;
  referenceSegmenter: ReferenceSegmenterOnnx | null;
  citationParser: CitationParserOnnx | null;
  patentCitationParser: PatentCitationParserOnnx | null;
  fulltextParser: FulltextParserOnnx | null;
  figureParser: FigureParserOnnx | null;
  tableParser: FigureParserOnnx | null;
  fundingParser: FundingParserOnnx | null;
  copyrightClassifier: GruTextClassifierOnnx | null;
  licenseClassifier: GruTextClassifierOnnx | null;
}

export async function runOnnxParsingPipeline(input: {
  textBundle: PdfTextBundleLike;
  layoutRegions: LayoutRegion[];
  target: ParseTarget;
  dependencies: OnnxPipelineDependencies;
}): Promise<ParsedPdfSections | null> {
  return executeDocumentGraph(input);
}
