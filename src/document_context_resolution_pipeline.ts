import { prepareDocumentPipelineContext } from "./document_context_pipeline.js";
import { HeaderParserOnnx } from "./header_onnx.js";
import { SegmentationParserOnnx } from "./segmentation_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";

export async function resolveDocumentContext(input: {
  plainText: string;
  layoutText: string;
  bboxLayoutHtml?: string;
  layoutDocument?: PdfLayoutDocument;
  headerParser: HeaderParserOnnx | null;
  segmentationParser: SegmentationParserOnnx | null;
}) {
  return prepareDocumentPipelineContext(input);
}

