import { resolveDocumentHeader } from "./document_header_resolution_pipeline.js";
import type { OnnxPipelineDependencies } from "./document_pipeline.js";

export async function executeDocumentHeaderStage(input: {
  context: any;
  textBundlePlainText: string;
  dependencies: Pick<
    OnnxPipelineDependencies,
    "nameHeaderParser" | "affiliationParser" | "dateParser" | "copyrightClassifier" | "licenseClassifier"
  >;
}) {
  const {
    context,
    textBundlePlainText,
    dependencies: {
      nameHeaderParser,
      affiliationParser,
      dateParser,
      copyrightClassifier,
      licenseClassifier,
    },
  } = input;
  return resolveDocumentHeader({
    headerResult: context.headerResult,
    segmentationResult: context.segmentationResult,
    headerFields: context.headerResult.fields,
    heuristicParsed: context.heuristicParsed,
    bboxLayout: context.bboxLayout,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    rawText: textBundlePlainText,
    copyrightClassifier,
    licenseClassifier,
  });
}
