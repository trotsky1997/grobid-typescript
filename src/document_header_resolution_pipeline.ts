import { resolveHeaderMetadata } from "./header_pipeline.js";
import { GruTextClassifierOnnx } from "./text_classifier_onnx.js";
import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { DateParserOnnx } from "./date_onnx.js";
import { NameParserOnnx } from "./name_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { HeaderFieldMap, HeaderParseResult, ParsedPdfSections, SegmentationParseResult } from "./types.js";

export async function resolveDocumentHeader(input: {
  headerResult: HeaderParseResult;
  segmentationResult: SegmentationParseResult;
  headerFields: HeaderFieldMap;
  heuristicParsed: ParsedPdfSections;
  bboxLayout: PdfLayoutDocument | null;
  nameHeaderParser: NameParserOnnx | null;
  affiliationParser: AffiliationAddressParserOnnx | null;
  dateParser: DateParserOnnx | null;
  rawText: string;
  copyrightClassifier: GruTextClassifierOnnx | null;
  licenseClassifier: GruTextClassifierOnnx | null;
}) {
  return resolveHeaderMetadata(input);
}

