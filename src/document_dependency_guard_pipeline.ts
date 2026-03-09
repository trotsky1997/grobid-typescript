import type { OnnxPipelineDependencies } from "./document_pipeline.js";

export function hasExecutableOnnxDependencies(dependencies: OnnxPipelineDependencies): boolean {
  return Boolean(
    dependencies.headerParser ||
      dependencies.nameHeaderParser ||
      dependencies.affiliationParser ||
      dependencies.segmentationParser ||
      dependencies.referenceSegmenter ||
      dependencies.citationParser ||
      dependencies.patentCitationParser ||
      dependencies.fulltextParser ||
      dependencies.figureParser ||
      dependencies.tableParser ||
      dependencies.fundingParser ||
      dependencies.copyrightClassifier ||
      dependencies.licenseClassifier,
  );
}

