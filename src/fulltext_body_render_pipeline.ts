import { compareStructuredSpans } from "./span_provenance.js";
import { ParsedFigure, ParsedPdfSections, StructuredSpan } from "./types.js";
import { xmlEscape } from "./tei_xml_utils.js";

export function renderStructuredFulltextBody(
  parsed: ParsedPdfSections,
  opts: { includeRawCitations: boolean; segmentSentences: boolean; generateIDs: boolean },
): string {
  const spans = filterRenderableBodySpans(parsed.fulltextSpans ?? [])
    .filter((span) => {
      const key = span.label.replace(/^<|>$/g, "").toLowerCase();
      return key === "section" || key === "section_marker" || key === "paragraph";
    })
    .sort(compareStructuredSpans);
  if (spans.length === 0) {
    return toParagraphs(parsed.body)
      .map((paragraph, i) => renderParagraph(paragraph, i, opts))
      .join("\n      ");
  }

  const chunks: string[] = [];
  let paraIndex = 0;
  const sectionStack: Array<"section" | "annex"> = [];
  let openAnnex = false;
  let divIndex = 0;
  let pendingSectionMarker: string | undefined;

  const closeSectionsToLevel = (level: number): void => {
    while (sectionStack.length > level) {
      chunks.push("</div>");
      sectionStack.pop();
    }
  };

  const closeAnnex = (): void => {
    if (openAnnex) {
      closeSectionsToLevel(0);
      chunks.push("</div>");
      openAnnex = false;
    }
  };

  for (const span of spans) {
    const key = span.label.replace(/^<|>$/g, "").toLowerCase();
    if (key === "section_marker") {
      const marker = span.text.replace(/\s+/g, " ").trim();
      pendingSectionMarker = marker || pendingSectionMarker;
      continue;
    }
    if (key === "section" && looksLikeSectionHeading(span.text)) {
      const headText = pendingSectionMarker ? `${pendingSectionMarker} ${span.text}`.trim() : span.text;
      pendingSectionMarker = undefined;
      if (isAnnexHeading(headText)) {
        closeSectionsToLevel(0);
        if (!openAnnex) {
          chunks.push(`<div type="annex"${opts.generateIDs ? ` xml:id="annex${divIndex++}"` : ""}>`);
          openAnnex = true;
        }
        chunks.push(`<div${opts.generateIDs ? ` xml:id="div${divIndex++}"` : ""}><head>${xmlEscape(headText)}</head>`);
        sectionStack.push("annex");
        continue;
      }
      if (openAnnex) {
        closeAnnex();
      }
      const level = getSectionLevel(headText);
      closeSectionsToLevel(Math.max(0, level - 1));
      chunks.push(`<div${opts.generateIDs ? ` xml:id="div${divIndex++}"` : ""}><head>${xmlEscape(headText)}</head>`);
      sectionStack.push("section");
      continue;
    }
    pendingSectionMarker = undefined;
    chunks.push(renderParagraph(span.text, paraIndex++, opts));
  }
  closeAnnex();
  closeSectionsToLevel(0);
  for (const figure of parsed.figures ?? []) {
    chunks.push(renderFigureTei(figure));
  }
  for (const table of parsed.tables ?? []) {
    chunks.push(renderFigureTei(table));
  }
  return chunks.join("\n      ");
}

function looksLikeSectionHeading(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return false;
  }
  if (normalized.length > 120) {
    return false;
  }
  if (/[.?!]\s/.test(normalized)) {
    return false;
  }
  if (/\b(et al\.|Figure|Table|https?:\/\/|www\.)\b/i.test(normalized)) {
    return false;
  }
  const words = normalized.split(/\s+/);
  if (words.length > 12) {
    return false;
  }
  return /^[A-Z0-9]/.test(normalized);
}

function isAnnexHeading(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  return /^(?:[A-Z]\.?\d*\s+)?(?:appendix|appendices|supplementary(?: materials?| information)?|annex)\b/i.test(normalized);
}

function filterRenderableBodySpans(spans: StructuredSpan[]): StructuredSpan[] {
  const ordered = spans
    .filter((span) => span.confidence >= 0.08)
    .sort(compareStructuredSpans);
  if (ordered.length === 0) {
    return ordered;
  }

  const introIndex = ordered.findIndex((span) => {
    const text = span.text.replace(/\s+/g, " ").trim();
    return /^(?:\d+\.?\s+)?Introduction\b/i.test(text);
  });
  const sliced = introIndex >= 0 ? ordered.slice(introIndex) : ordered;

  return sliced.filter((span) => {
    const key = span.label.replace(/^<|>$/g, "").toLowerCase();
    const text = span.text.replace(/\s+/g, " ").trim();
    if (!text) {
      return false;
    }
    if (/^\*+these authors contributed equally\.?$/i.test(text) || /^\u2020?\s*corresponding author/i.test(text)) {
      return false;
    }
    if (key === "section") {
      if (/^abstract$/i.test(text)) {
        return false;
      }
      if (span.confidence < 0.5 && !/^(?:\d+\.?\s+)?[A-Z][A-Za-z0-9 -]{1,80}$/.test(text)) {
        return false;
      }
    }
    if (key === "paragraph") {
      if (/^\*+these authors contributed equally\.?$/i.test(text) || /^(?:\u2020|†)\s*corresponding author/i.test(text)) {
        return false;
      }
      if (looksLikeStatementParagraph(text)) {
        return false;
      }
    }
    return true;
  });
}

function looksLikeStatementParagraph(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  return /^(?:availability|availability statement|conflict of interest|author contributions?|funding)\s*[:.]/i.test(normalized);
}

function getSectionLevel(text: string): number {
  const normalized = text.replace(/\s+/g, " ").trim();
  const match = normalized.match(/^((?:\d+|[A-Z])(?:[.-]\d+)*)(?:[.)])?\s+/);
  if (!match) {
    return 1;
  }
  const token = match[1];
  if (/^[A-Z]$/i.test(token)) {
    return 1;
  }
  return Math.max(1, token.split(/[.-]/).filter(Boolean).length);
}

function renderParagraph(
  paragraph: string,
  index: number,
  opts: { includeRawCitations: boolean; segmentSentences: boolean; generateIDs: boolean },
): string {
  if (opts.segmentSentences) {
    const sentences = splitSentences(paragraph)
      .map((sentence, j) => `<s${opts.generateIDs ? ` xml:id="s${index}_${j}"` : ""}>${xmlEscape(sentence)}</s>`)
      .join("");
    return `<p${opts.generateIDs ? ` xml:id="p${index}"` : ""}>${sentences}</p>`;
  }
  return `<p${opts.generateIDs ? ` xml:id="p${index}"` : ""}>${xmlEscape(paragraph)}</p>`;
}

function renderFigureTei(item: ParsedFigure): string {
  const type = item.kind === "table" ? ` type="table"` : "";
  const label = item.label ? `<label>${xmlEscape(item.label)}</label>` : "";
  const head = item.header ? `<head>${xmlEscape(item.header)}</head>` : "";
  const figDesc = item.caption ? `<figDesc>${xmlEscape(item.caption)}</figDesc>` : "";
  const content = item.content ? (item.kind === "table" ? `<table>${xmlEscape(item.content)}</table>` : `<p>${xmlEscape(item.content)}</p>`) : "";
  const note = item.note ? `<note>${xmlEscape(item.note)}</note>` : "";
  return `<figure${type}>${label}${head}${figDesc}${content}${note}</figure>`;
}

function toParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter((paragraph) => paragraph.length > 0);
}

function splitSentences(paragraph: string): string[] {
  return paragraph
    .split(/(?<=[.!?])\s+(?=[A-Z0-9\"'])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}
