import { ParsedCitation } from "./types.js";
import {
  looksLikeIdentifierText,
  normalizeArxivId,
  normalizeDoi,
  normalizeIdentifiers,
  promoteIdentifiersFromTextFields,
  stripIdentifierFromVenueFields,
} from "./citation_identifier_pipeline.js";
import {
  inferTrailingPublicationYear,
  normalizeContextualPublicationDate,
  normalizeDateText,
  normalizeWebPublicationDate,
} from "./citation_date_pipeline.js";
import {
  inferTitleFromNarrativeText,
  recoverTitleFromRawContext,
  recoverTitleFromSpans,
  repairCitationTitleFromRaw,
} from "./citation_recovery_pipeline.js";
import {
  collapseCitationNotes,
  countContributorSurnameHits,
  deriveMeetingFromBooktitle,
  extractFirst,
  isShorterDuplicateFragment,
  looksLikeDenseContributorText,
  looksLikeIdentifierText as looksLikeIdentifierTextInText,
  looksLikeJournalTitle,
  looksLikePersonList,
  looksLikeProceedingsTitle,
  normalizeFieldText,
  normalizeLocationText,
  normalizeNumericField,
  normalizePages,
  preferLongestInformative,
  sameFold,
  stripIdentifierFromTitle,
  stripLeadingContributorListFromTitle,
  stripTrailingCitationContext,
} from "./citation_text_pipeline.js";
import { normalizeDateFallback } from "./citation_date_fallback_pipeline.js";

const LOCAL_DOI_RE = /(10\.\d{4,5}\/[\S]+[^;,.\s])/i;
const LOCAL_ARXIV_RE = /(arXiv\s?(?:\.org)?\s?:\s?\d{4}\s?\.\s?\d{4,5}(?:v\d+)?)/i;

export function applyCitationConsistencyCorrection(citation: ParsedCitation): ParsedCitation {
  const normalized: ParsedCitation = { ...citation };
  normalized.title = stripIdentifierFromVenueFields(normalized.title);
  normalized.journal = stripIdentifierFromVenueFields(normalized.journal);
  normalized.booktitle = stripIdentifierFromVenueFields(normalized.booktitle);
  normalized.series = stripIdentifierFromVenueFields(normalized.series);
  normalized.event = stripIdentifierFromVenueFields(normalized.event);
  normalized.title = preferLongestInformative(normalized.title, normalized.booktitle, normalized.journal);
  if (sameFold(normalized.title, normalized.booktitle)) normalized.booktitle = undefined;
  if (sameFold(normalized.title, normalized.journal)) normalized.journal = undefined;

  if (normalized.journal && normalized.booktitle) {
    if (looksLikeJournalTitle(normalized.booktitle) && !looksLikeJournalTitle(normalized.journal)) {
      const swap = normalized.journal;
      normalized.journal = normalized.booktitle;
      normalized.booktitle = swap;
    } else if (looksLikeProceedingsTitle(normalized.journal) && !looksLikeProceedingsTitle(normalized.booktitle)) {
      const swap = normalized.booktitle;
      normalized.booktitle = normalized.journal;
      normalized.journal = swap;
    } else if (sameFold(normalized.journal, normalized.booktitle)) {
      normalized.booktitle = undefined;
    }
  }

  if (normalized.title && normalized.booktitle && isShorterDuplicateFragment(normalized.booktitle, normalized.title)) normalized.booktitle = undefined;
  if (normalized.title && normalized.journal && isShorterDuplicateFragment(normalized.journal, normalized.title)) normalized.journal = undefined;
  if (normalized.publisher && normalized.location && sameFold(normalized.publisher, normalized.location)) normalized.location = undefined;
  if (normalized.event && normalized.booktitle && sameFold(normalized.event, normalized.booktitle)) normalized.event = undefined;
  if (normalized.event && normalized.journal && sameFold(normalized.event, normalized.journal)) normalized.event = undefined;

  normalized.pages = normalizePages(normalized.pages);
  normalized.volume = normalizeNumericField(normalized.volume, "volume");
  normalized.issue = normalizeNumericField(normalized.issue, "issue");
  normalized.publicationDate = normalizeDateText(normalized.publicationDate);
  normalized.normalizedDate = normalizeDateFallback(normalized.publicationDate);

  const webPublicationDate = normalizeWebPublicationDate(normalized.publicationDate, normalized.raw, normalized.web);
  if (webPublicationDate !== normalized.publicationDate) {
    normalized.publicationDate = webPublicationDate;
    normalized.normalizedDate = normalizeDateFallback(normalized.publicationDate);
  }
  const contextualPublicationDate = normalizeContextualPublicationDate(normalized.publicationDate, normalized.raw);
  if (contextualPublicationDate !== normalized.publicationDate) {
    normalized.publicationDate = contextualPublicationDate;
    normalized.normalizedDate = normalizeDateFallback(normalized.publicationDate);
  }
  const trailingPublicationYear = inferTrailingPublicationYear(normalized.raw);
  if (trailingPublicationYear && (!normalized.normalizedDate?.year || normalized.normalizedDate.year !== trailingPublicationYear)) {
    normalized.publicationDate = String(trailingPublicationYear);
    normalized.normalizedDate = normalizeDateFallback(normalized.publicationDate);
  }

  normalized.location = normalizeLocationText(normalized.location);
  normalized.publisher = normalizeFieldText(normalized.publisher, [/^publisher\s*[:\-]\s*/i, /^published by\s+/i]);
  normalized.institution = normalizeFieldText(normalized.institution, [/^institution\s*[:\-]\s*/i, /^school of\s+/i]);
  normalized.note = collapseCitationNotes(normalized.note, normalized);

  const promotedIdentifiers = promoteIdentifiersFromTextFields(normalized, { normalizeFieldText });
  normalized.pubnum = promotedIdentifiers.pubnum;
  normalized.doi = promotedIdentifiers.doi;
  normalized.arxiv = promotedIdentifiers.arxiv;
  normalized.pmid = promotedIdentifiers.pmid;
  normalized.pmcid = promotedIdentifiers.pmcid;
  normalized.issn = promotedIdentifiers.issn;
  normalized.isbn = promotedIdentifiers.isbn;
  normalized.title = promotedIdentifiers.title;
  normalized.journal = promotedIdentifiers.journal;
  normalized.booktitle = promotedIdentifiers.booktitle;
  normalized.series = promotedIdentifiers.series;
  normalized.event = promotedIdentifiers.event;
  normalized.note = promotedIdentifiers.note;

  if (looksLikePersonList(normalized.journal) || sameFold(normalized.journal, normalized.title)) normalized.journal = undefined;
  if (looksLikePersonList(normalized.booktitle) || sameFold(normalized.booktitle, normalized.title)) normalized.booktitle = undefined;
  if (looksLikePersonList(normalized.event) || sameFold(normalized.event, normalized.booktitle) || sameFold(normalized.event, normalized.journal)) normalized.event = undefined;

  if (looksLikeIdentifierText(normalized.title) && !normalized.pubnum) {
    normalized.pubnum = normalized.title;
    normalized.title = undefined;
  }
  if (normalized.pubnum) {
    const reparsed = normalizeIdentifiers({ ...normalized });
    normalized.pubnum = reparsed.pubnum;
    normalized.doi = reparsed.doi;
    normalized.arxiv = reparsed.arxiv;
    normalized.pmid = reparsed.pmid;
    normalized.pmcid = reparsed.pmcid;
    normalized.issn = reparsed.issn;
    normalized.isbn = reparsed.isbn;
  }
  if (!normalized.pubnum && !normalized.doi && normalized.title && LOCAL_DOI_RE.test(normalized.title)) {
    normalized.doi = normalizeDoi(normalized.title);
    normalized.title = stripIdentifierFromTitle(normalized.title, LOCAL_DOI_RE);
  }
  if (!normalized.pubnum && !normalized.arxiv && normalized.note && LOCAL_ARXIV_RE.test(normalized.note)) {
    normalized.arxiv = normalizeArxivId(extractFirst(normalized.note, LOCAL_ARXIV_RE));
  }

  if (normalized.booktitle && !normalized.title && looksLikeProceedingsTitle(normalized.booktitle) && normalized.journal) {
    normalized.title = normalized.journal;
    normalized.journal = undefined;
  }
  if (!normalized.event && normalized.booktitle && looksLikeProceedingsTitle(normalized.booktitle)) {
    normalized.event = deriveMeetingFromBooktitle(normalized.booktitle);
  }
  if (normalized.journal && /\bpress\b|\bspringer\b|\belsevier\b|\bacm\b|\bieee\b/i.test(normalized.journal) && !normalized.publisher) {
    normalized.publisher = normalized.journal;
    normalized.journal = undefined;
  }

  normalized.title = stripLeadingContributorListFromTitle(normalized.title, normalized.authors, normalized.editors);
  normalized.title = stripTrailingCitationContext(normalized.title);
  normalized.journal = stripTrailingCitationContext(normalized.journal);
  normalized.booktitle = stripTrailingCitationContext(normalized.booktitle);
  normalized.series = stripTrailingCitationContext(normalized.series);
  normalized.event = stripTrailingCitationContext(normalized.event);
  normalized.note = stripTrailingCitationContext(normalized.note);

  if (normalized.title && normalized.journal && isShorterDuplicateFragment(normalized.journal, normalized.title)) normalized.journal = undefined;
  if (normalized.title && normalized.booktitle && isShorterDuplicateFragment(normalized.booktitle, normalized.title)) normalized.booktitle = undefined;

  normalized.title = repairCitationTitleFromRaw(normalized);
  const recoveredFromRaw = recoverTitleFromRawContext(normalized.raw);
  const recoveredFromSpans = recoverTitleFromSpans(normalized);
  if (
    (recoveredFromSpans || recoveredFromRaw) &&
    (
      !normalized.title ||
      sameFold(normalized.title, normalized.institution) ||
      sameFold(normalized.title, normalized.publisher) ||
      /^\d{4}$/.test(normalized.title) ||
      /^(?:\d+|[a-z0-9_-]{1,8})$/i.test(normalized.title) ||
      (normalized.title.includes(",") && countContributorSurnameHits(normalized.title, normalized.authors, normalized.editors) >= 1) ||
      looksLikeDenseContributorText(normalized.title)
    )
  ) {
    normalized.title = recoveredFromSpans ?? recoveredFromRaw;
  }

  if (looksLikePersonList(normalized.publisher)) normalized.publisher = undefined;
  if (looksLikePersonList(normalized.institution)) normalized.institution = undefined;
  if (normalized.note && looksLikePersonList(normalized.note) && normalized.note.length > 160) normalized.note = undefined;
  if (!normalized.title && normalized.note) {
    const inferredFromNote = inferTitleFromNarrativeText(normalized.note);
    if (inferredFromNote) normalized.title = inferredFromNote;
  }
  if (normalized.title && /^\d{4}$/.test(normalized.title)) {
    const inferredFromRaw = inferTitleFromNarrativeText(normalized.raw);
    if (inferredFromRaw) normalized.title = inferredFromRaw;
  }

  if (normalized.title && looksLikeIdentifierTextInText(normalized.title) && !normalized.pubnum && !normalized.doi && !normalized.arxiv) {
    normalized.title = undefined;
  }

  return normalized;
}
