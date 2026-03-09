import { resolveHeaderMetadata } from "./header_pipeline.js";
import { resolveDocumentOutputContent } from "./document_output_pipeline.js";
import * as referencePipeline from "./reference_pipeline.js";
import { mergeDocumentStatements } from "./statement_pipeline.js";
import { GruTextClassifierOnnx } from "./text_classifier_onnx.js";
import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { CitationParserOnnx } from "./citation_onnx.js";
import { DateParserOnnx } from "./date_onnx.js";
import { FigureParserOnnx } from "./figure_onnx.js";
import { FulltextParserOnnx } from "./fulltext_onnx.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { NameParserOnnx } from "./name_onnx.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import { LayoutRegion } from "./types.js";
import { DocumentPipelineContext } from "./document_context_pipeline.js";

export async function analyzeDocumentPipeline(input: {
  context: DocumentPipelineContext;
  layoutRegions: LayoutRegion[];
  needsReferences: boolean;
  needsBody: boolean;
  nameHeaderParser: NameParserOnnx | null;
  affiliationParser: AffiliationAddressParserOnnx | null;
  dateParser: DateParserOnnx | null;
  referenceSegmenter: ReferenceSegmenterOnnx | null;
  citationParser: CitationParserOnnx | null;
  patentCitationParser: PatentCitationParserOnnx | null;
  fulltextParser: FulltextParserOnnx | null;
  figureParser: FigureParserOnnx | null;
  tableParser: FigureParserOnnx | null;
  fundingParser: FundingParserOnnx | null;
  copyrightClassifier: GruTextClassifierOnnx | null;
  licenseClassifier: GruTextClassifierOnnx | null;
  rawText: string;
  layoutText: string;
}): Promise<{
  headerMetadata: Awaited<ReturnType<typeof resolveHeaderMetadata>>["headerMetadata"];
  copyright: string | undefined;
  copyrightsLicense: Awaited<ReturnType<typeof resolveHeaderMetadata>>["copyrightsLicense"];
  resolvedReferences: Awaited<ReturnType<typeof referencePipeline.resolveDocumentReferences>>;
  fulltextResult: Awaited<ReturnType<typeof resolveDocumentOutputContent>>["fulltextResult"];
  assembledFulltext: Awaited<ReturnType<typeof resolveDocumentOutputContent>>["assembledFulltext"];
  mergedStatements: ReturnType<typeof mergeDocumentStatements>;
}> {
  const {
    context,
    layoutRegions,
    needsReferences,
    needsBody,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    referenceSegmenter,
    citationParser,
    patentCitationParser,
    fulltextParser,
    figureParser,
    tableParser,
    fundingParser,
    copyrightClassifier,
    licenseClassifier,
    rawText,
    layoutText,
  } = input;

  const sections = context.segmentationResult.sections;
  const resolvedReferences = await referencePipeline.resolveDocumentReferences({
    needsReferences,
    segmentationSpans: context.segmentationResult.spans,
    sections,
    bboxLayout: context.bboxLayout,
    normalizedLayout: context.normalizedLayout,
    layoutRegions,
    layoutText,
    normalizedLines: context.normalizedLines,
    referenceSegmenter,
    citationParser,
    patentCitationParser,
  });

  const { headerMetadata, copyright, copyrightsLicense } = await resolveHeaderMetadata({
    headerResult: context.headerResult,
    segmentationResult: context.segmentationResult,
    headerFields: context.headerResult.fields,
    heuristicParsed: context.heuristicParsed,
    bboxLayout: context.bboxLayout,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    rawText,
    copyrightClassifier,
    licenseClassifier,
  });

  const { fulltextResult, assembledFulltext, mergedStatements } = await resolveDocumentOutputContent({
    needsBody,
    fulltextParser,
    bboxLayout: context.bboxLayout,
    layoutRegions,
    segmentationSpans: context.segmentationResult.spans,
    sections,
    heuristicBody: context.heuristicParsed.body,
    figureParser,
    tableParser,
    fundingParser,
    headerAvailability: headerMetadata.availability,
    headerConflict: headerMetadata.conflict,
    headerContribution: headerMetadata.contribution,
    headerFundingNote: headerMetadata.fundingNote,
  });

  return {
    headerMetadata,
    copyright,
    copyrightsLicense,
    resolvedReferences,
    fulltextResult,
    assembledFulltext,
    mergedStatements,
  };
}
