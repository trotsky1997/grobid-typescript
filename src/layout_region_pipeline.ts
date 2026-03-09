import { PdfLayoutDocument } from "./pdf_layout.js";
import { LayoutRegion } from "./types.js";

export function normalizeRegionsForLayout(regions: LayoutRegion[], layout: PdfLayoutDocument, start: number): LayoutRegion[] {
  if (regions.length === 0 || layout.pages.length === 0) {
    return regions;
  }

  const firstLayoutPageIndex = layout.pages[0]?.pageIndex ?? 0;
  if (firstLayoutPageIndex === 0 && start > 1) {
    const offset = start - 1;
    return regions.map((region) => ({
      ...region,
      pageIndex: region.pageIndex - offset,
    }));
  }
  return regions;
}
