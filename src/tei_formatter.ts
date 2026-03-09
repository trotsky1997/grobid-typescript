import { renderFulltextBackMatter, renderFulltextBody } from "./tei_fulltext_formatter.js";
import { renderTeiHeader } from "./tei_header_render_pipeline.js";
import { renderReferenceEntryTei } from "./tei_reference_render_pipeline.js";
import { ParsedCitation, ParsedPdfSections } from "./types.js";

export function buildHeaderTei(
  parsed: ParsedPdfSections,
  opts: { includeRawAffiliations: boolean },
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<TEI xmlns="http://www.tei-c.org/ns/1.0">\n  ${renderTeiHeader(parsed, { includeRawAffiliations: opts.includeRawAffiliations, includeStatementNotes: true })}\n  <text><body/></text>\n</TEI>`;
}

export function buildReferencesTei(parsed: ParsedPdfSections, includeRaw: boolean): string {
  const refs = parsed.structuredReferences ?? parsed.references.map((ref) => ({ raw: ref, authors: [], editors: [], spans: [] } satisfies ParsedCitation));
  const items = refs
    .map((ref, idx) => renderReferenceEntryTei(ref, parsed.patentCitations?.[idx], idx, includeRaw))
    .join("\n      ");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<TEI xmlns="http://www.tei-c.org/ns/1.0">\n  <text>\n    <back>\n      <listBibl>\n      ${items}\n      </listBibl>\n    </back>\n  </text>\n</TEI>`;
}

export function buildFulltextTei(
  parsed: ParsedPdfSections,
  opts: { includeRawCitations: boolean; segmentSentences: boolean; generateIDs: boolean },
): string {
  const bodyXml = renderFulltextBody(parsed, opts);
  const backMatterXml = renderFulltextBackMatter(parsed);

  const refs = parsed.references
    .map((ref, idx) => renderReferenceEntryTei(
      parsed.structuredReferences?.[idx] ?? ({ raw: ref, authors: [], editors: [], spans: [] } satisfies ParsedCitation),
      parsed.patentCitations?.[idx],
      idx,
      opts.includeRawCitations,
    ))
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<TEI xmlns="http://www.tei-c.org/ns/1.0">\n  ${renderTeiHeader(parsed, { includeStatementNotes: false })}\n  <text>\n    <body>\n      ${bodyXml}\n    </body>\n    <back>\n      ${backMatterXml}\n      <listBibl>${refs}</listBibl>\n    </back>\n  </text>\n</TEI>`;
}
