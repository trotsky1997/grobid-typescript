import { execFile as execFileCallback } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { mupdfStructuredTextToLayoutDocument, PdfLayoutDocument } from "./pdf_layout.js";

const execFile = promisify(execFileCallback);

export interface LayoutExtractionResult {
  plainText: string;
  layoutText: string;
  bboxLayoutHtml?: string;
  layoutDocument?: PdfLayoutDocument;
}

export interface LayoutEngine {
  extractPdf(pdfPath: string, start: number, end: number): Promise<LayoutExtractionResult>;
}

export class PopplerLayoutEngine implements LayoutEngine {
  async extractPdf(pdfPath: string, start: number, end: number): Promise<LayoutExtractionResult> {
    const [plainText, layoutText, bboxLayoutHtml] = await Promise.all([
      extractPdftotextOutput(pdfPath, { mode: "plain", start, end }),
      extractPdftotextOutput(pdfPath, { mode: "layout", start, end }),
      extractPdftotextOutput(pdfPath, { mode: "bbox-layout", start, end }),
    ]);

    return {
      plainText: plainText || layoutText,
      layoutText: layoutText || plainText,
      bboxLayoutHtml: bboxLayoutHtml || undefined,
    };
  }
}

export class MuPdfLayoutEngine implements LayoutEngine {
  async extractPdf(pdfPath: string, start: number, end: number): Promise<LayoutExtractionResult> {
    const mupdfModule = await import("mupdf").catch(() => null);
    if (!mupdfModule) {
      throw new Error("MuPDF layout engine requested but `mupdf` is not installed");
    }

    const mupdf = (mupdfModule as { default?: any }).default ?? mupdfModule;
    const source = await readFile(pdfPath);
    const document = mupdf.Document.openDocument(source, "application/pdf");
    const pageCount = Number(document.countPages?.() ?? 0);
    const firstPage = start > 0 ? Math.max(0, start - 1) : 0;
    const lastPage = end > 0 ? Math.min(pageCount - 1, end - 1) : pageCount - 1;
    const pages: Array<{ width: number; height: number; blocks: MuPdfStructuredTextBlock[] }> = [];
    const plainPages: string[] = [];
    const layoutPages: string[] = [];

    for (let pageIndex = firstPage; pageIndex <= lastPage; pageIndex += 1) {
      const page = document.loadPage(pageIndex);
      const bounds = normalizeMuPdfBounds(page.getBounds?.() ?? page.bounds?.() ?? { x0: 0, y0: 0, x1: 0, y1: 0 });
      const structured = page.toStructuredText();
      const json = JSON.parse(String(structured.asJSON?.() ?? "{}")) as { blocks?: MuPdfStructuredTextBlock[] };
      pages.push({
        width: Math.max(bounds.x1 - bounds.x0, 0),
        height: Math.max(bounds.y1 - bounds.y0, 0),
        blocks: Array.isArray(json.blocks) ? json.blocks : [],
      });

      const text = String(structured.asText?.() ?? "");
      plainPages.push(text.trim());
      layoutPages.push(rebuildMuPdfLayoutText(json));
    }

    const layoutDocument = mupdfStructuredTextToLayoutDocument({ pages });
    return {
      plainText: plainPages.join("\f"),
      layoutText: layoutPages.join("\f"),
      layoutDocument,
    };
  }
}

async function extractPdftotextOutput(
  pdfPath: string,
  options: { mode: "plain" | "layout" | "bbox-layout"; start: number; end: number },
): Promise<string> {
  const args = buildPdftotextArgs(pdfPath, options);
  try {
    const { stdout } = await execFile("pdftotext", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  } catch {
    return "";
  }
}

function buildPdftotextArgs(
  pdfPath: string,
  options: { mode: "plain" | "layout" | "bbox-layout"; start: number; end: number },
): string[] {
  const args: string[] = [];
  if (options.mode === "layout") {
    args.push("-layout");
  }
  if (options.mode === "bbox-layout") {
    args.push("-bbox-layout");
  }
  if (options.start > 0) {
    args.push("-f", String(options.start));
  }
  if (options.end > 0) {
    args.push("-l", String(options.end));
  }
  args.push(pdfPath, "-");
  return args;
}

function rebuildMuPdfLayoutText(json: { blocks?: Array<{ lines?: Array<{ text?: string }> }> }): string {
  return (json.blocks ?? [])
    .map((block) =>
      (block.lines ?? [])
        .map((line) => String(line.text ?? "").trim())
        .filter(Boolean)
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n");
}

interface MuPdfStructuredTextBlock {
  lines?: Array<{ text?: string }>;
}

function normalizeMuPdfBounds(bounds: unknown): { x0: number; y0: number; x1: number; y1: number } {
  if (Array.isArray(bounds) && bounds.length >= 4) {
    return {
      x0: Number(bounds[0] ?? 0),
      y0: Number(bounds[1] ?? 0),
      x1: Number(bounds[2] ?? 0),
      y1: Number(bounds[3] ?? 0),
    };
  }
  if (typeof bounds === "object" && bounds !== null) {
    const box = bounds as Record<string, unknown>;
    return {
      x0: Number(box.x0 ?? 0),
      y0: Number(box.y0 ?? 0),
      x1: Number(box.x1 ?? 0),
      y1: Number(box.y1 ?? 0),
    };
  }
  return { x0: 0, y0: 0, x1: 0, y1: 0 };
}
