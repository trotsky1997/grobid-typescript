import { CitationParserOnnx } from "./citation_onnx.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { ParsedCitation, ParsedPatentCitation } from "./types.js";

export async function resolveStructuredReferenceEntries(input: {
  needsReferences: boolean;
  references: string[];
  citationParser: CitationParserOnnx | null;
  patentCitationParser: PatentCitationParserOnnx | null;
}): Promise<{ structuredReferences: ParsedCitation[]; patentCitations: ParsedPatentCitation[] }> {
  const { needsReferences, references, citationParser, patentCitationParser } = input;

  const structuredReferences =
    needsReferences && citationParser
      ? await Promise.all(references.map((reference) => citationParser.parseTextDetailed(reference)))
      : references.map((reference) => ({ raw: reference, authors: [], editors: [], spans: [] } satisfies ParsedCitation));

  const patentCitations =
    needsReferences && patentCitationParser
      ? (await Promise.all(references.map((reference) => patentCitationParser.parseTextDetailed(reference))))
          .filter((item) => item.patents.length > 0 || item.npl.length > 0)
      : [];

  return {
    structuredReferences,
    patentCitations,
  };
}
