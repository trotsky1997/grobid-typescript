import { readFile, stat } from "node:fs/promises";
import pdf from "pdf-parse";
import { LayoutEngine, MuPdfLayoutEngine, PopplerLayoutEngine } from "./layout_engine.js";
import { LayoutRegion } from "./types.js";
import { YoloLayoutDetector } from "./layout_detector.js";
import { PdfLayoutDocument } from "./pdf_layout.js";

export interface PdfTextBundle {
  plainText: string;
  layoutText: string;
  bboxLayoutHtml?: string;
  layoutDocument?: PdfLayoutDocument;
}

export function defaultLayoutEngine(): LayoutEngine {
  return process.env.GROBID_TS_LAYOUT_ENGINE === "mupdf" ? new MuPdfLayoutEngine() : new PopplerLayoutEngine();
}

export async function extractPdfTextsUncached(
  layoutEngine: LayoutEngine,
  pdfPath: string,
  start: number,
  end: number,
): Promise<PdfTextBundle> {
  const extracted = await layoutEngine.extractPdf(pdfPath, start, end);
  if (extracted.plainText || extracted.layoutText) {
    return extracted;
  }

  const buffer = await readFile(pdfPath);
  const parsed = await pdf(buffer);
  const fallback = parsed.text || "";
  return {
    plainText: fallback,
    layoutText: fallback,
    bboxLayoutHtml: undefined,
    layoutDocument: undefined,
  };
}

export async function buildFileCacheKey(
  kind: string,
  pdfPath: string,
  start: number,
  end: number,
): Promise<string | null> {
  try {
    const info = await stat(pdfPath);
    return `${kind}:${pdfPath}:${info.size}:${info.mtimeMs}:${start}:${end}`;
  } catch {
    return null;
  }
}

export async function getCachedPdfTexts(
  cache: Map<string, Promise<PdfTextBundle>>,
  layoutEngine: LayoutEngine,
  pdfPath: string,
  start: number,
  end: number,
): Promise<PdfTextBundle> {
  const cacheKey = await buildFileCacheKey("text", pdfPath, start, end);
  if (cacheKey) {
    const cached = cache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const task = extractPdfTextsUncached(layoutEngine, pdfPath, start, end).catch((error) => {
      cache.delete(cacheKey);
      throw error;
    });
    cache.set(cacheKey, task);
    return task;
  }
  return extractPdfTextsUncached(layoutEngine, pdfPath, start, end);
}

export async function getCachedLayoutRegions(
  cache: Map<string, Promise<LayoutRegion[]>>,
  detector: YoloLayoutDetector,
  pdfPath: string,
  start: number,
  end: number,
): Promise<LayoutRegion[]> {
  const cacheKey = await buildFileCacheKey("regions", pdfPath, start, end);
  if (cacheKey) {
    const cached = cache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const task = detector.detectPdf(pdfPath, start, end).catch((error) => {
      cache.delete(cacheKey);
      throw error;
    });
    cache.set(cacheKey, task);
    return task;
  }
  return detector.detectPdf(pdfPath, start, end);
}

