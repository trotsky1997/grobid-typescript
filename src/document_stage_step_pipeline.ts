import { LayoutRegion, ParsedPdfSections } from "./types.js";
import type { OnnxPipelineDependencies, ParseTarget, PdfTextBundleLike } from "./document_pipeline.js";
import { executeDocumentContextStage } from "./document_stage_context_pipeline.js";
import { executeDocumentReferenceStage } from "./document_stage_reference_pipeline.js";
import { executeDocumentHeaderStage } from "./document_stage_header_pipeline.js";
import { executeDocumentFulltextStage } from "./document_stage_fulltext_pipeline.js";
import { executeDocumentFinalizeStage } from "./document_stage_finalize_pipeline.js";
import { extractDocumentStageDependencies } from "./document_stage_dependency_pipeline.js";

export async function executeDocumentStageSteps(input: {
  textBundle: PdfTextBundleLike;
  layoutRegions: LayoutRegion[];
  target: ParseTarget;
  dependencies: OnnxPipelineDependencies;
}): Promise<ParsedPdfSections> {
  const { textBundle, layoutRegions, target } = input;
  const dependencies = extractDocumentStageDependencies(input.dependencies);

  const context = await executeDocumentContextStage({
    textBundle,
    dependencies: {
      headerParser: dependencies.headerParser,
      segmentationParser: dependencies.segmentationParser,
    },
  });

  const resolvedReferences = await executeDocumentReferenceStage({
    target,
    segmentationSpans: context.segmentationResult.spans,
    sections: context.segmentationResult.sections,
    bboxLayout: context.bboxLayout,
    layoutRegions,
    layoutText: textBundle.layoutText,
    normalizedLines: context.normalizedLines,
    dependencies: {
      referenceSegmenter: dependencies.referenceSegmenter,
      citationParser: dependencies.citationParser,
      patentCitationParser: dependencies.patentCitationParser,
    },
  });

  const { headerMetadata, copyright, copyrightsLicense } = await executeDocumentHeaderStage({
    context,
    textBundlePlainText: textBundle.plainText,
    dependencies: {
      nameHeaderParser: dependencies.nameHeaderParser,
      affiliationParser: dependencies.affiliationParser,
      dateParser: dependencies.dateParser,
      copyrightClassifier: dependencies.copyrightClassifier,
      licenseClassifier: dependencies.licenseClassifier,
    },
  });

  const { fulltextResult, assembledFulltext, mergedStatements } = await executeDocumentFulltextStage({
    target,
    context,
    layoutRegions,
    headerMetadata,
    dependencies: {
      fulltextParser: dependencies.fulltextParser,
      figureParser: dependencies.figureParser,
      tableParser: dependencies.tableParser,
      fundingParser: dependencies.fundingParser,
    },
  });

  return executeDocumentFinalizeStage({
    headerMetadata,
    mergedStatements,
    copyright,
    copyrightsLicense,
    assembledFulltext,
    fulltextSpans: fulltextResult?.spans,
    resolvedReferences,
    heuristicReferences: context.heuristicParsed.references,
    rawText: textBundle.plainText,
  });
}
