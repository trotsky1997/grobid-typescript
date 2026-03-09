import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { YoloLayoutDetector } from "./layout_detector.js";
import { LayoutEngine } from "./layout_engine.js";
import {
  FulltextExtractionOptions,
  HeaderExtractionOptions,
  LayoutRegion,
  ParsedPdfSections,
  PdfInput,
  ReferencesExtractionOptions,
} from "./types.js";
import { buildFulltextTei as formatFulltextTei, buildHeaderTei as formatHeaderTei, buildReferencesTei as formatReferencesTei } from "./tei_formatter.js";
import {
  getConfiguredModelFamily,
  resolveConfiguredModelDir,
} from "./model_resolution_pipeline.js";
import { ParserRegistry } from "./parser_registry_pipeline.js";
import {
  defaultLayoutEngine,
  getCachedLayoutRegions,
  getCachedPdfTexts,
  PdfTextBundle,
} from "./pdf_io_pipeline.js";
import { materializePdfInput, PdfMaterialization } from "./pdf_materialization_pipeline.js";
import { toBibtex } from "./bibtex_pipeline.js";
import { buildExtractorHealth } from "./extractor_health_pipeline.js";
import { parsePdfWithOnnxPipeline } from "./extractor_parse_pipeline.js";
import { parsePdfEntryPipeline } from "./extractor_entry_pipeline.js";

const TOOL_VERSION = "0.3.0";
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL_DIR = resolve(MODULE_DIR, "..", "models", "onnx");

interface ExtractorOptions {
  modelDir?: string;
  layoutEngine?: LayoutEngine;
  layoutDetector?: YoloLayoutDetector | null;
}

type ParseTarget = "header" | "references" | "fulltext";

export class PdfInferenceExtractor {
  private readonly options: ExtractorOptions;
  private readonly modelDirPromise: Promise<string | null>;
  private readonly layoutEngine: LayoutEngine;
  private readonly parserRegistry: ParserRegistry;
  private readonly textBundleCache = new Map<string, Promise<PdfTextBundle>>();
  private readonly layoutRegionCache = new Map<string, Promise<LayoutRegion[]>>();

  constructor(options: ExtractorOptions = {}) {
    this.options = options;
    this.layoutEngine = options.layoutEngine ?? defaultLayoutEngine();
    this.modelDirPromise = this.resolveModelDir();
    this.parserRegistry = new ParserRegistry({
      modelDirPromise: this.modelDirPromise,
      layoutDetector: options.layoutDetector,
    });
  }

  async processHeaderDocument(input: PdfInput, options: HeaderExtractionOptions = {}): Promise<string> {
    const parsed = await this.parsePdf(input, options.start, options.end, "header");
    if (options.asBibtex) {
      return this.toBibtex(parsed);
    }
    return formatHeaderTei(parsed, {
      includeRawAffiliations: options.includeRawAffiliations === "1",
    });
  }

  async processFulltextDocument(input: PdfInput, options: FulltextExtractionOptions = {}): Promise<string> {
    const parsed = await this.parsePdf(input, options.start, options.end, "fulltext");
    return formatFulltextTei(parsed, {
      includeRawCitations: options.includeRawCitations === "1",
      segmentSentences: options.segmentSentences === "1",
      generateIDs: options.generateIDs === "1",
    });
  }

  async processReferences(input: PdfInput, options: ReferencesExtractionOptions = {}): Promise<string> {
    const parsed = await this.parsePdf(input, options.start, options.end, "references");
    return formatReferencesTei(parsed, options.includeRawCitations === "1");
  }

  isAlive(): boolean {
    return true;
  }

  version(): string {
    return `pdf-infer-ts ${TOOL_VERSION} (node ${process.version})`;
  }

  health(): Record<string, unknown> {
    const configuredModelDir = this.options.modelDir ?? process.env.GROBID_TS_ONNX_MODEL_DIR ?? DEFAULT_MODEL_DIR;
    return buildExtractorHealth(configuredModelDir, TOOL_VERSION);
  }

  private async parsePdf(input: PdfInput, start = -1, end = -1, target: ParseTarget = "fulltext"): Promise<ParsedPdfSections> {
    return parsePdfEntryPipeline({
      source: input,
      start,
      end,
      target,
      materializePdfInput: (source) => this.materializePdfInput(source),
      extractPdfTexts: (pdfPath, from, to) => this.extractPdfTexts(pdfPath, from, to),
      parsePdfWithOnnx: (textBundle, pdfPath, from, to, parseTarget) =>
        this.parsePdfWithOnnx(textBundle, pdfPath, from, to, parseTarget),
    });
  }

  private async parsePdfWithOnnx(
    textBundle: PdfTextBundle,
    pdfPath: string,
    start: number,
    end: number,
    target: ParseTarget,
  ): Promise<ParsedPdfSections | null> {
    return parsePdfWithOnnxPipeline({
      textBundle,
      pdfPath,
      start,
      end,
      target,
      parserRegistry: this.parserRegistry,
      detectLayoutRegionsCached: (detector, path, from, to) => this.detectLayoutRegionsCached(detector, path, from, to),
    });
  }

  private async resolveModelDir(): Promise<string | null> {
    return resolveConfiguredModelDir(this.options.modelDir, DEFAULT_MODEL_DIR);
  }

  private async extractPdfTexts(pdfPath: string, start: number, end: number): Promise<PdfTextBundle> {
    return getCachedPdfTexts(this.textBundleCache, this.layoutEngine, pdfPath, start, end);
  }

  private async materializePdfInput(input: PdfInput): Promise<PdfMaterialization> {
    return materializePdfInput(input);
  }

  private toBibtex(parsed: ParsedPdfSections): string {
    return toBibtex(parsed);
  }

  private async detectLayoutRegionsCached(
    detector: YoloLayoutDetector,
    pdfPath: string,
    start: number,
    end: number,
  ): Promise<LayoutRegion[]> {
    return getCachedLayoutRegions(this.layoutRegionCache, detector, pdfPath, start, end);
  }
}
