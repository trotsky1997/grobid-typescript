import { assembleParsedPdfSections } from "./parsed_sections_assembly.js";
import { resolveHeaderMetadata } from "./header_pipeline.js";
import { mergeDocumentStatements } from "./statement_pipeline.js";
import { parseFulltextContent } from "./fulltext_assembly_pipeline.js";
import type { ResolvedReferences } from "./reference_resolution_pipeline.js";
import { StructuredSpan } from "./types.js";

export function finalizeParsedPdfSections(input: {
  headerMetadata: Awaited<ReturnType<typeof resolveHeaderMetadata>>["headerMetadata"];
  mergedStatements: ReturnType<typeof mergeDocumentStatements>;
  copyright: string | undefined;
  copyrightsLicense: Awaited<ReturnType<typeof resolveHeaderMetadata>>["copyrightsLicense"];
  assembledFulltext: Awaited<ReturnType<typeof parseFulltextContent>>["assembledFulltext"];
  fulltextSpans?: StructuredSpan[];
  resolvedReferences: ResolvedReferences;
  heuristicReferences: string[];
  rawText: string;
}) {
  return assembleParsedPdfSections(input);
}
