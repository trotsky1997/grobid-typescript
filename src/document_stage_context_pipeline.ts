import { resolveDocumentContext } from "./document_context_resolution_pipeline.js";
import type { OnnxPipelineDependencies, PdfTextBundleLike } from "./document_pipeline.js";

export async function executeDocumentContextStage(input: {
  textBundle: PdfTextBundleLike;
  dependencies: Pick<OnnxPipelineDependencies, "headerParser" | "segmentationParser">;
}) {
  const { textBundle, dependencies: { headerParser, segmentationParser } } = input;
  return resolveDocumentContext({
    plainText: textBundle.plainText,
    layoutText: textBundle.layoutText,
    bboxLayoutHtml: textBundle.bboxLayoutHtml,
    layoutDocument: textBundle.layoutDocument,
    headerParser,
    segmentationParser,
  });
}
