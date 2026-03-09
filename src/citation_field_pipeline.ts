import { ParsedCitation } from "./types.js";
import { dedupe, normalizeFieldText, sameFold } from "./citation_text_pipeline.js";

export function normalizeCitationBaseFields(citation: ParsedCitation): ParsedCitation {
  const normalized: ParsedCitation = { ...citation };
  normalized.title = normalizeFieldText(normalized.title, [/^title\s*[:\-]\s*/i]);
  normalized.journal = normalizeFieldText(normalized.journal, [/^journal\s*[:\-]\s*/i]);
  normalized.booktitle = normalizeFieldText(normalized.booktitle, [/^booktitle\s*[:\-]\s*/i, /^in\s+/i]);
  normalized.series = normalizeFieldText(normalized.series, [/^series\s*[:\-]\s*/i]);
  normalized.publisher = normalizeFieldText(normalized.publisher, [/^publisher\s*[:\-]\s*/i]);
  normalized.institution = normalizeFieldText(normalized.institution, [/^institution\s*[:\-]\s*/i]);
  normalized.location = normalizeFieldText(normalized.location, [/^location\s*[:\-]\s*/i, /^address\s*[:\-]\s*/i]);
  normalized.event = normalizeFieldText(normalized.event, [/^event\s*[:\-]\s*/i, /^meeting\s*[:\-]\s*/i]);
  normalized.collaboration = normalizeFieldText(normalized.collaboration, [/^collaboration\s*[:\-]\s*/i]);
  normalized.note = normalizeFieldText(normalized.note);
  if (sameFold(normalized.title, normalized.booktitle)) normalized.booktitle = undefined;
  if (sameFold(normalized.title, normalized.journal)) normalized.journal = undefined;
  if (sameFold(normalized.booktitle, normalized.journal)) normalized.booktitle = undefined;
  if (sameFold(normalized.publisher, normalized.institution)) normalized.institution = undefined;
  normalized.authors = dedupe(normalized.authors.map((value) => normalizeFieldText(value)).filter(Boolean) as string[]);
  normalized.editors = dedupe(normalized.editors.map((value) => normalizeFieldText(value)).filter(Boolean) as string[]);
  return normalized;
}
