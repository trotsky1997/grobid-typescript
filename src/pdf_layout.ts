export interface PdfLayoutWord {
  text: string;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  fontName?: string;
  fontFamily?: string;
  fontWeight?: string;
  fontStyle?: string;
  fontSize?: number;
  flags?: number;
}

export interface PdfLayoutLine {
  text: string;
  words: PdfLayoutWord[];
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  isVertical: boolean;
  pageIndex: number;
  flowIndex: number;
  blockIndex: number;
  lineIndex: number;
  lineIndexInPage: number;
  lineIndexInBlock: number;
  pageWidth: number;
  pageHeight: number;
  fontName?: string;
  fontFamily?: string;
  fontWeight?: string;
  fontStyle?: string;
  fontSize?: number;
  flags?: number;
}

export interface PdfLayoutBlock {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  lines: PdfLayoutLine[];
  pageIndex: number;
  flowIndex: number;
  blockIndex: number;
  type?: string;
}

export interface PdfLayoutPage {
  width: number;
  height: number;
  blocks: PdfLayoutBlock[];
  lines: PdfLayoutLine[];
  pageIndex: number;
}

export interface PdfLayoutDocument {
  pages: PdfLayoutPage[];
  lines: PdfLayoutLine[];
}

interface MuPdfStructuredTextDocument {
  pages?: MuPdfStructuredTextPage[];
}

interface MuPdfStructuredTextPage {
  blocks?: MuPdfStructuredTextBlock[];
  width?: number;
  height?: number;
}

interface MuPdfStructuredTextBlock {
  type?: string;
  bbox?: { x: number; y: number; w: number; h: number };
  lines?: MuPdfStructuredTextLine[];
}

interface MuPdfStructuredTextLine {
  wmode?: number;
  bbox?: { x: number; y: number; w: number; h: number; flags?: number };
  font?: {
    name?: string;
    family?: string;
    weight?: string;
    style?: string;
    size?: number;
  };
  x?: number;
  y?: number;
  text?: string;
}

export function parsePdftotextBboxLayout(html: string): PdfLayoutDocument {
  const pages: PdfLayoutPage[] = [];
  const lines: PdfLayoutLine[] = [];

  for (const pageMatch of html.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)) {
    const attrs = parseAttributes(pageMatch[1] ?? "");
    const pageIndex = pages.length;
    const width = readNumberAttr(attrs, "width");
    const height = readNumberAttr(attrs, "height");
    const pageBody = pageMatch[2] ?? "";
    const flowBodies = collectFlowBodies(pageBody);
    const pageBlocks: PdfLayoutBlock[] = [];
    let pageLineIndex = 0;

    flowBodies.forEach((flowBody, flowIndex) => {
      for (const blockMatch of flowBody.matchAll(/<block\b([^>]*)>([\s\S]*?)<\/block>/g)) {
        const blockAttrs = parseAttributes(blockMatch[1] ?? "");
        const blockIndex = pageBlocks.length;
        const blockLines: PdfLayoutLine[] = [];
        const blockBody = blockMatch[2] ?? "";
        let lineIndexInBlock = 0;

        for (const lineMatch of blockBody.matchAll(/<line\b([^>]*)>([\s\S]*?)<\/line>/g)) {
          const lineAttrs = parseAttributes(lineMatch[1] ?? "");
          const words = collectWords(lineMatch[2] ?? "");
          if (words.length === 0) {
            continue;
          }

          const xMin = readNumberAttr(lineAttrs, "xMin");
          const yMin = readNumberAttr(lineAttrs, "yMin");
          const xMax = readNumberAttr(lineAttrs, "xMax");
          const yMax = readNumberAttr(lineAttrs, "yMax");
          const widthValue = Math.max(0, xMax - xMin);
          const heightValue = Math.max(0, yMax - yMin);

          const line: PdfLayoutLine = {
            text: joinWords(words),
            words,
            xMin,
            yMin,
            xMax,
            yMax,
            width: widthValue,
            height: heightValue,
            centerX: xMin + widthValue / 2,
            centerY: yMin + heightValue / 2,
            isVertical: heightValue > Math.max(widthValue * 2, 24),
            pageIndex,
            flowIndex,
            blockIndex,
            lineIndex: lines.length,
            lineIndexInPage: pageLineIndex,
            lineIndexInBlock,
            pageWidth: width,
            pageHeight: height,
          };

          blockLines.push(line);
          lines.push(line);
          pageLineIndex += 1;
          lineIndexInBlock += 1;
        }

        if (blockLines.length === 0) {
          continue;
        }

        pageBlocks.push({
          xMin: readNumberAttr(blockAttrs, "xMin"),
          yMin: readNumberAttr(blockAttrs, "yMin"),
          xMax: readNumberAttr(blockAttrs, "xMax"),
          yMax: readNumberAttr(blockAttrs, "yMax"),
          lines: blockLines,
          pageIndex,
          flowIndex,
          blockIndex,
        });
      }
    });

    pages.push({
      width,
      height,
      blocks: pageBlocks,
      lines: pageBlocks.flatMap((block) => block.lines),
      pageIndex,
    });
  }

  return { pages, lines };
}

export function parseMupdfStructuredTextJson(json: string): PdfLayoutDocument {
  const parsed = JSON.parse(json) as MuPdfStructuredTextDocument;
  return mupdfStructuredTextToLayoutDocument(parsed);
}

export function mupdfStructuredTextToLayoutDocument(parsed: MuPdfStructuredTextDocument): PdfLayoutDocument {
  const pages: PdfLayoutPage[] = [];
  const lines: PdfLayoutLine[] = [];
  const rawPages = parsed.pages ?? [];

  for (const [pageIndex, rawPage] of rawPages.entries()) {
    const width = Number(rawPage.width ?? 0);
    const height = Number(rawPage.height ?? 0);
    const pageBlocks: PdfLayoutBlock[] = [];
    let pageLineIndex = 0;

    for (const [blockIndex, rawBlock] of (rawPage.blocks ?? []).entries()) {
      const blockLines: PdfLayoutLine[] = [];
      const blockBox = rawBlock.bbox ?? { x: 0, y: 0, w: 0, h: 0 };
      let lineIndexInBlock = 0;

      for (const rawLine of rawBlock.lines ?? []) {
        const text = (rawLine.text ?? "").trim();
        if (!text) {
          continue;
        }

        const lineBox = rawLine.bbox ?? { x: rawLine.x ?? 0, y: rawLine.y ?? 0, w: 0, h: rawLine.font?.size ?? 0 };
        const font = rawLine.font ?? {};
        const words = splitMuPdfLineIntoWords(text, lineBox, font);
        if (words.length === 0) {
          continue;
        }

        const xMin = lineBox.x;
        const yMin = lineBox.y;
        const xMax = lineBox.x + lineBox.w;
        const yMax = lineBox.y + lineBox.h;
        const widthValue = Math.max(0, xMax - xMin);
        const heightValue = Math.max(0, yMax - yMin);

        const line: PdfLayoutLine = {
          text,
          words,
          xMin,
          yMin,
          xMax,
          yMax,
          width: widthValue,
          height: heightValue,
          centerX: xMin + widthValue / 2,
          centerY: yMin + heightValue / 2,
          isVertical: rawLine.wmode === 1 || heightValue > Math.max(widthValue * 2, 24),
          pageIndex,
          flowIndex: 0,
          blockIndex,
          lineIndex: lines.length,
          lineIndexInPage: pageLineIndex,
          lineIndexInBlock,
          pageWidth: width,
          pageHeight: height,
          fontName: font.name,
          fontFamily: font.family,
          fontWeight: font.weight,
          fontStyle: font.style,
          fontSize: font.size,
          flags: lineBox.flags,
        };

        blockLines.push(line);
        lines.push(line);
        pageLineIndex += 1;
        lineIndexInBlock += 1;
      }

      if (blockLines.length === 0) {
        continue;
      }

      pageBlocks.push({
        xMin: blockBox.x,
        yMin: blockBox.y,
        xMax: blockBox.x + blockBox.w,
        yMax: blockBox.y + blockBox.h,
        lines: blockLines,
        pageIndex,
        flowIndex: 0,
        blockIndex,
        type: rawBlock.type,
      });
    }

    pages.push({
      width,
      height,
      blocks: pageBlocks,
      lines: pageBlocks.flatMap((block) => block.lines),
      pageIndex,
    });
  }

  return { pages, lines };
}

function collectFlowBodies(pageBody: string): string[] {
  const flows = Array.from(pageBody.matchAll(/<flow\b[^>]*>([\s\S]*?)<\/flow>/g), (match) => match[1] ?? "");
  return flows.length > 0 ? flows : [pageBody];
}

function collectWords(lineBody: string): PdfLayoutWord[] {
  const words: PdfLayoutWord[] = [];
  for (const wordMatch of lineBody.matchAll(/<word\b([^>]*)>([\s\S]*?)<\/word>/g)) {
    const attrs = parseAttributes(wordMatch[1] ?? "");
    const text = decodeHtmlEntities((wordMatch[2] ?? "").trim());
    if (!text) {
      continue;
    }
    words.push({
      text,
      xMin: readNumberAttr(attrs, "xMin"),
      yMin: readNumberAttr(attrs, "yMin"),
      xMax: readNumberAttr(attrs, "xMax"),
      yMax: readNumberAttr(attrs, "yMax"),
    });
  }
  return words;
}

function joinWords(words: PdfLayoutWord[]): string {
  let out = "";
  for (const word of words) {
    if (!out) {
      out = word.text;
      continue;
    }
    if (/^[,.;:!?%)\]}]+$/.test(word.text)) {
      out += word.text;
      continue;
    }
    if (/^['"`]+$/.test(word.text) && /[A-Za-z0-9]$/.test(out)) {
      out += word.text;
      continue;
    }
    out += ` ${word.text}`;
  }
  return out.trim();
}

function parseAttributes(serialized: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of serialized.matchAll(/([A-Za-z][A-Za-z0-9]*)="([^"]*)"/g)) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

function readNumberAttr(attrs: Record<string, string>, key: string): number {
  const raw = attrs[key];
  if (!raw) {
    return 0;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9A-Fa-f]+|[A-Za-z]+);/g, (_match, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return "\"";
      case "apos":
        return "'";
      default:
        if (entity.startsWith("#x")) {
          return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
        }
        if (entity.startsWith("#")) {
          return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
        }
        return `&${entity};`;
    }
  });
}

function splitMuPdfLineIntoWords(
  text: string,
  lineBox: { x: number; y: number; w: number; h: number },
  font: { name?: string; family?: string; weight?: string; style?: string; size?: number },
): PdfLayoutWord[] {
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return [];
  }

  let cursor = 0;
  return parts.map((part) => {
    const widthShare = lineBox.w > 0 ? (part.length / Math.max(text.replace(/\s+/g, "").length, 1)) * lineBox.w : 0;
    const word: PdfLayoutWord = {
      text: part,
      xMin: lineBox.x + cursor,
      yMin: lineBox.y,
      xMax: lineBox.x + cursor + widthShare,
      yMax: lineBox.y + lineBox.h,
      fontName: font.name,
      fontFamily: font.family,
      fontWeight: font.weight,
      fontStyle: font.style,
      fontSize: font.size,
    };
    cursor += widthShare + Math.max(lineBox.w * 0.01, 3);
    return word;
  });
}
