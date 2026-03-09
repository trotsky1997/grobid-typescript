import { PdfLayoutDocument } from "./pdf_layout.js";
import { HeaderParserOnnx } from "./header_onnx.js";
import { SegmentationParserOnnx } from "./segmentation_onnx.js";
import { HeaderParseResult, SegmentationParseResult } from "./types.js";
import { parseDocumentStructure } from "./document_structure_pipeline.js";
import { prepareDocumentInputs } from "./document_input_pipeline.js";
import { buildLayoutDocument } from "./layout_document.js";

export interface DocumentPipelineContextInput {
  plainText: string;
  layoutText: string;
  bboxLayoutHtml?: string;
  layoutDocument?: PdfLayoutDocument;
  headerParser: HeaderParserOnnx | null;
  segmentationParser: SegmentationParserOnnx | null;
}

export interface DocumentPipelineContext {
  normalizedLines: string[];
  heuristicParsed: ReturnType<typeof prepareDocumentInputs>["heuristicParsed"];
  headerSource: string;
  bboxLayout: PdfLayoutDocument | null;
  normalizedLayout: ReturnType<typeof buildLayoutDocument> | null;
  headerResult: HeaderParseResult;
  segmentationResult: SegmentationParseResult;
}

export async function prepareDocumentPipelineContext(input: DocumentPipelineContextInput): Promise<DocumentPipelineContext> {
  const { plainText, layoutText, bboxLayoutHtml, layoutDocument, headerParser, segmentationParser } = input;
  const prepared = prepareDocumentInputs({
    plainText,
    layoutText,
    bboxLayoutHtml,
    layoutDocument,
  });
  const [headerResult, segmentationResult] = await parseDocumentStructure({
    headerParser,
    segmentationParser,
    bboxLayout: prepared.bboxLayout,
    headerSource: prepared.headerSource,
    layoutOrPlainText: layoutText || plainText,
  });
  return {
    ...prepared,
    headerResult,
    segmentationResult,
  };
}
