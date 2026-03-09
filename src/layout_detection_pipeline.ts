import { LayoutRegion } from "./types.js";
import { PdfLayoutDocument, parsePdftotextBboxLayout } from "./pdf_layout.js";
import { YoloLayoutDetector } from "./layout_detector.js";
import { normalizeRegionsForLayout } from "./layout_region_pipeline.js";
import { PdfTextBundleLike } from "./document_pipeline.js";

export async function resolveLayoutDetection(input: {
  textBundle: PdfTextBundleLike;
  pdfPath: string;
  start: number;
  end: number;
  layoutDetector: YoloLayoutDetector | null;
  detectLayoutRegionsCached: (detector: YoloLayoutDetector, pdfPath: string, start: number, end: number) => Promise<LayoutRegion[]>;
}): Promise<{
  bboxLayout: PdfLayoutDocument | null;
  layoutRegions: LayoutRegion[];
}> {
  const { textBundle, pdfPath, start, end, layoutDetector, detectLayoutRegionsCached } = input;
  const bboxLayout =
    textBundle.layoutDocument ??
    (textBundle.bboxLayoutHtml ? parsePdftotextBboxLayout(textBundle.bboxLayoutHtml) : null);
  const rawLayoutRegions =
    layoutDetector && bboxLayout && bboxLayout.pages.length > 0
      ? await detectLayoutRegionsCached(layoutDetector, pdfPath, start, end)
      : [];
  const layoutRegions =
    rawLayoutRegions.length > 0 && bboxLayout ? normalizeRegionsForLayout(rawLayoutRegions, bboxLayout, start) : [];

  return {
    bboxLayout,
    layoutRegions,
  };
}
