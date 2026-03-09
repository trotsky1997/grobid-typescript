import { PdfLayoutDocument } from "./pdf_layout.js";
import { HeaderParserOnnx } from "./header_onnx.js";
import { SegmentationParserOnnx } from "./segmentation_onnx.js";
import { HeaderParseResult, SegmentationParseResult } from "./types.js";

export async function parseDocumentStructure(input: {
  headerParser: HeaderParserOnnx | null;
  segmentationParser: SegmentationParserOnnx | null;
  bboxLayout: PdfLayoutDocument | null;
  headerSource: string;
  layoutOrPlainText: string;
}): Promise<[HeaderParseResult, SegmentationParseResult]> {
  const { headerParser, segmentationParser, bboxLayout, headerSource, layoutOrPlainText } = input;
  return Promise.all([
    headerParser
      ? bboxLayout && bboxLayout.pages.length > 0
        ? headerParser.parseLayoutDetailed(bboxLayout)
        : headerParser.parseTextDetailed(headerSource)
      : Promise.resolve(emptyHeaderParseResult()),
    segmentationParser
      ? bboxLayout && bboxLayout.pages.length > 0
        ? segmentationParser.parseLayoutDetailed(bboxLayout)
        : segmentationParser.parseTextDetailed(layoutOrPlainText)
      : Promise.resolve(emptySegmentationParseResult()),
  ]);
}

export function normalizePlainLines(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function extractHeaderWindow(text: string): string {
  const firstPage = text.split("\f")[0] ?? text;
  const lines = firstPage.split(/\r?\n/).slice(0, 40);
  return lines.join("\n");
}

function emptyHeaderParseResult(): HeaderParseResult {
  return {
    fields: {},
    spans: [],
    tokens: [],
  };
}

function emptySegmentationParseResult(): SegmentationParseResult {
  return {
    sections: {},
    spans: [],
    lines: [],
  };
}
