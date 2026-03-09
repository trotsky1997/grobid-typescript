import { finalizeParsedPdfSections } from "./document_sections_finalize_pipeline.js";

export function executeDocumentFinalizeStage(input: Parameters<typeof finalizeParsedPdfSections>[0]) {
  return finalizeParsedPdfSections(input);
}
