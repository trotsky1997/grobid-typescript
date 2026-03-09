import { assembleHeaderMetadata, selectBestSpanText } from "./header_metadata.js";
import { classifyCopyrights, GruTextClassifierOnnx } from "./text_classifier_onnx.js";
import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { DateParserOnnx } from "./date_onnx.js";
import { NameParserOnnx } from "./name_onnx.js";
import { PdfLayoutDocument } from "./pdf_layout.js";
import { HeaderFieldMap, HeaderParseResult, ParsedPdfSections, SegmentationParseResult } from "./types.js";

export async function resolveHeaderMetadata(input: {
  headerResult: HeaderParseResult;
  segmentationResult: SegmentationParseResult;
  headerFields: HeaderFieldMap;
  heuristicParsed: ParsedPdfSections;
  bboxLayout: PdfLayoutDocument | null;
  nameHeaderParser: NameParserOnnx | null;
  affiliationParser: AffiliationAddressParserOnnx | null;
  dateParser: DateParserOnnx | null;
  rawText: string;
  copyrightClassifier: GruTextClassifierOnnx | null;
  licenseClassifier: GruTextClassifierOnnx | null;
}): Promise<{
  headerMetadata: Awaited<ReturnType<typeof assembleHeaderMetadata>>;
  copyright: string | undefined;
  copyrightsLicense: Awaited<ReturnType<typeof classifyCopyrights>>;
}> {
  const {
    headerResult,
    segmentationResult,
    headerFields,
    heuristicParsed,
    bboxLayout,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    rawText,
    copyrightClassifier,
    licenseClassifier,
  } = input;
  const headerMetadata = await assembleHeaderMetadata({
    headerResult,
    segmentationResult,
    headerFields,
    heuristicParsed,
    bboxLayout,
    nameHeaderParser,
    affiliationParser,
    dateParser,
    rawText,
  });
  const copyright = firstNonEmpty(headerFields.copyright) ?? selectBestSpanText(headerResult.spans, ["copyright"], 0.01);
  const copyrightsLicense = await classifyCopyrights(copyrightClassifier, licenseClassifier, copyright);
  return {
    headerMetadata,
    copyright,
    copyrightsLicense,
  };
}

function firstNonEmpty(values?: string[]): string | undefined {
  return values?.map((value) => value.trim()).find(Boolean);
}
