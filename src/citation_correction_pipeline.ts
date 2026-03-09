import { ParsedCitation } from "./types.js";
import { applyCitationConsistencyCorrection } from "./citation_consistency_pipeline.js";
import { normalizeCitationBaseFields } from "./citation_field_pipeline.js";
import {
  normalizeIdentifiers,
} from "./citation_identifier_pipeline.js";
import {
  inferTitleFromNarrativeText,
} from "./citation_recovery_pipeline.js";
import {
  cleanupRecoveredTitle,
  countContributorSurnameHits,
  sameFold,
  stripUrlArtifactsFromTitle,
} from "./citation_text_pipeline.js";

export {
  inferTitleFromNarrativeText,
} from "./citation_recovery_pipeline.js";
export { cleanupRecoveredTitle, countContributorSurnameHits, sameFold, stripUrlArtifactsFromTitle } from "./citation_text_pipeline.js";

export function normalizeParsedCitation(citation: ParsedCitation): ParsedCitation {
  return applyCitationConsistencyCorrection(normalizeCitationBaseFields(normalizeIdentifiers(citation)));
}
