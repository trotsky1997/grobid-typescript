import * as fulltextPipeline from "./fulltext_pipeline.js";
import { StructuredSpan } from "./types.js";

export function mergeDocumentStatements(input: {
  headerAvailability?: string;
  headerConflict?: string;
  headerContribution?: string;
  headerFundingNote?: string;
  segmentationSpans: StructuredSpan[];
  sections: Record<string, string[]>;
  fulltextSpans?: StructuredSpan[];
}): {
  availability?: string;
  conflict?: string;
  contribution?: string;
  fundingNote?: string;
} {
  const {
    headerAvailability,
    headerConflict,
    headerContribution,
    headerFundingNote,
    segmentationSpans,
    sections,
    fulltextSpans,
  } = input;

  return {
    availability: mergeStatementValues(
      headerAvailability,
      statementCandidateFromFulltext(fulltextSpans, ["availability"]),
      statementCandidateFromSegmentation(segmentationSpans, sections, ["availability"]),
    ),
    conflict: mergeStatementValues(
      headerConflict,
      statementCandidateFromFulltext(fulltextSpans, ["conflict"]),
      statementCandidateFromSegmentation(segmentationSpans, sections, ["conflict"]),
    ),
    contribution: mergeStatementValues(
      headerContribution,
      statementCandidateFromFulltext(fulltextSpans, ["contribution"]),
      statementCandidateFromSegmentation(segmentationSpans, sections, ["contribution"]),
    ),
    fundingNote: mergeStatementValues(
      headerFundingNote,
      statementCandidateFromFulltext(fulltextSpans, ["funding", "acknowledgement"]),
      statementCandidateFromSegmentation(segmentationSpans, sections, ["funding", "acknowledgement"]),
    ),
  };
}

function statementCandidateFromSegmentation(
  segmentationSpans: StructuredSpan[],
  sections: Record<string, string[]>,
  keys: string[],
): string | undefined {
  return cleanStatementText(
    fulltextPipeline.selectSectionTextFromSpans(segmentationSpans, keys) ??
      fulltextPipeline.selectSectionText(sections, keys),
  );
}

function statementCandidateFromFulltext(fulltextSpans: StructuredSpan[] | undefined, keys: string[]): string | undefined {
  if (!fulltextSpans || fulltextSpans.length === 0) {
    return undefined;
  }
  const normalizedKeys = new Set(keys.map((key) => key.toLowerCase()));
  const chunks = fulltextSpans
    .filter((span) => normalizedKeys.has(span.label.replace(/^<|>$/g, "").toLowerCase()))
    .map((span) => span.text.trim())
    .filter(Boolean);
  return cleanStatementText(chunks.length > 0 ? chunks.join("\n\n") : undefined);
}

function mergeStatementValues(...values: Array<string | undefined>): string | undefined {
  const cleaned = values
    .map((value) => cleanStatementText(value))
    .filter((value): value is string => Boolean(value));
  if (cleaned.length === 0) {
    return undefined;
  }
  const merged: string[] = [];
  for (const value of cleaned) {
    const signature = normalizeComparableText(value);
    if (!signature) {
      continue;
    }
    const duplicate = merged.some((existing) => {
      const existingSignature = normalizeComparableText(existing);
      return (
        signature === existingSignature ||
        signature.includes(existingSignature) ||
        existingSignature.includes(signature)
      );
    });
    if (!duplicate) {
      merged.push(value);
    }
  }
  return merged.sort((left, right) => right.length - left.length)[0];
}

function cleanStatementText(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const normalized = value
    .replace(/\u00ad/g, "")
    .replace(/([A-Za-z])-\s+([a-z])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(availability|data availability|conflicts? of interest|conflict|author contributions?|contributions?|funding|funding statement|acknowledg?ements?)\s*[:\-]\s*/i, "")
    .trim();
  return normalized || undefined;
}

function normalizeComparableText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
