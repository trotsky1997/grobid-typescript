import type { OnnxPipelineDependencies } from "./document_pipeline.js";

export function canExecuteDocumentStages(dependencies: OnnxPipelineDependencies): boolean {
  return Boolean(
    dependencies.headerParser ||
      dependencies.segmentationParser ||
      dependencies.referenceSegmenter ||
      dependencies.citationParser ||
      dependencies.patentCitationParser ||
      dependencies.fulltextParser,
  );
}

export function extractDocumentStageDependencies(dependencies: OnnxPipelineDependencies) {
  const {
    headerParser,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    segmentationParser,
    referenceSegmenter,
    citationParser,
    patentCitationParser,
    fulltextParser,
    figureParser,
    tableParser,
    fundingParser,
    copyrightClassifier,
    licenseClassifier,
  } = dependencies;
  return {
    headerParser,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    segmentationParser,
    referenceSegmenter,
    citationParser,
    patentCitationParser,
    fulltextParser,
    figureParser,
    tableParser,
    fundingParser,
    copyrightClassifier,
    licenseClassifier,
  };
}
