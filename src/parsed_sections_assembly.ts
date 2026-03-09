import { resolveHeaderMetadata } from "./header_pipeline.js";
import { mergeDocumentStatements } from "./statement_pipeline.js";
import { ParsedPdfSections, StructuredSpan } from "./types.js";
import type { ResolvedReferences } from "./reference_resolution_pipeline.js";
import { parseFulltextContent } from "./fulltext_assembly_pipeline.js";

export function assembleParsedPdfSections(input: {
  headerMetadata: Awaited<ReturnType<typeof resolveHeaderMetadata>>["headerMetadata"];
  mergedStatements: ReturnType<typeof mergeDocumentStatements>;
  copyright: string | undefined;
  copyrightsLicense: Awaited<ReturnType<typeof resolveHeaderMetadata>>["copyrightsLicense"];
  assembledFulltext: Awaited<ReturnType<typeof parseFulltextContent>>["assembledFulltext"];
  fulltextSpans?: StructuredSpan[];
  resolvedReferences: ResolvedReferences;
  heuristicReferences: string[];
  rawText: string;
}): ParsedPdfSections {
  const {
    headerMetadata,
    mergedStatements,
    copyright,
    copyrightsLicense,
    assembledFulltext,
    fulltextSpans,
    resolvedReferences,
    heuristicReferences,
    rawText,
  } = input;
  return {
    ...headerMetadata,
    availability: mergedStatements.availability,
    conflict: mergedStatements.conflict,
    contribution: mergedStatements.contribution,
    fundingNote: mergedStatements.fundingNote,
    copyright,
    copyrightsLicense,
    body: assembledFulltext.body,
    fulltextSpans,
    figures: assembledFulltext.figures,
    tables: assembledFulltext.tables,
    funding: assembledFulltext.funding,
    references: resolvedReferences.references.length > 0 ? resolvedReferences.references : heuristicReferences,
    structuredReferences:
      resolvedReferences.structuredReferences.length > 0
        ? resolvedReferences.structuredReferences
        : heuristicReferences.map((reference) => ({ raw: reference, authors: [], editors: [], spans: [] })),
    patentCitations: resolvedReferences.patentCitations,
    rawText,
  };
}
