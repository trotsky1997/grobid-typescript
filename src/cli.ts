#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import process from "node:process";
import { PdfInferenceExtractor } from "./extractor.js";
import { loadLabelsFromHfConfig, YoloLayoutDetector } from "./layout_detector.js";

type Command = "fulltext" | "header" | "references" | "layout-regions" | "health" | "isalive" | "version";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
    printHelp();
    return;
  }

  const command = argv[0] as Command;
  const opts = parseOptions(argv.slice(1));
  const extractor = new PdfInferenceExtractor();

  switch (command) {
    case "fulltext": {
      const pdf = opts.positionals[0];
      ensure(pdf, "Missing PDF path for fulltext");
      const xml = await extractor.processFulltextDocument({ path: pdf }, {
        includeRawCitations: opts.rawCitations,
        includeRawAffiliations: opts.rawAffiliations,
        includeRawCopyrights: opts.rawCopyrights,
        segmentSentences: opts.segmentSentences,
        generateIDs: opts.generateIds,
        start: opts.start,
        end: opts.end,
        flavor: opts.flavor,
      });
      await outputResult(xml, opts.out);
      return;
    }
    case "header": {
      const pdf = opts.positionals[0];
      ensure(pdf, "Missing PDF path for header");
      const result = await extractor.processHeaderDocument({ path: pdf }, {
        includeRawAffiliations: opts.rawAffiliations,
        includeRawCopyrights: opts.rawCopyrights,
        start: opts.start,
        end: opts.end,
        asBibtex: opts.bibtex,
      });
      await outputResult(result, opts.out);
      return;
    }
    case "references": {
      const pdf = opts.positionals[0];
      ensure(pdf, "Missing PDF path for references");
      const xml = await extractor.processReferences({ path: pdf }, {
        includeRawCitations: opts.rawCitations,
        start: opts.start,
        end: opts.end,
      });
      await outputResult(xml, opts.out);
      return;
    }
    case "layout-regions": {
      const pdf = opts.positionals[0];
      ensure(pdf, "Missing PDF path for layout-regions");
      const model = opts.model ?? process.env.GROBID_TS_LAYOUT_DETECTOR_MODEL;
      ensure(model, "Missing ONNX model path for layout-regions");
      const labels = await resolveDetectorLabels(opts.config, opts.labels);
      const detector = await YoloLayoutDetector.create({
        modelPath: model,
        labels,
        inputWidth: opts.detectorSize ?? 1024,
        inputHeight: opts.detectorSize ?? 1024,
        confidenceThreshold: opts.threshold ?? 0.25,
        iouThreshold: opts.iou ?? 0.45,
      });
      const regions = await detector.detectPdf(pdf, opts.start, opts.end);
      await outputResult(`${JSON.stringify(regions, null, 2)}\n`, opts.out);
      return;
    }
    case "isalive":
      process.stdout.write(`${extractor.isAlive()}\n`);
      return;
    case "version":
      process.stdout.write(`${extractor.version()}\n`);
      return;
    case "health":
      process.stdout.write(`${JSON.stringify(extractor.health(), null, 2)}\n`);
      return;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

function parseOptions(args: string[]): {
  positionals: string[];
  out?: string;
  rawCitations?: "0" | "1";
  rawAffiliations?: "0" | "1";
  rawCopyrights?: "0" | "1";
  segmentSentences?: "0" | "1";
  generateIds?: "0" | "1";
  start?: number;
  end?: number;
  flavor?: string;
  bibtex?: boolean;
  model?: string;
  config?: string;
  labels?: string;
  detectorSize?: number;
  threshold?: number;
  iou?: number;
} {
  const state: ReturnType<typeof parseOptions> = { positionals: [] };

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    switch (token) {
      case "--out":
        state.out = takeValue(args, ++i, token);
        break;
      case "--include-raw-citations":
        state.rawCitations = "1";
        break;
      case "--include-raw-affiliations":
        state.rawAffiliations = "1";
        break;
      case "--include-raw-copyrights":
        state.rawCopyrights = "1";
        break;
      case "--segment-sentences":
        state.segmentSentences = "1";
        break;
      case "--generate-ids":
        state.generateIds = "1";
        break;
      case "--start":
        state.start = Number(takeValue(args, ++i, token));
        break;
      case "--end":
        state.end = Number(takeValue(args, ++i, token));
        break;
      case "--flavor":
        state.flavor = takeValue(args, ++i, token);
        break;
      case "--bibtex":
        state.bibtex = true;
        break;
      case "--model":
        state.model = takeValue(args, ++i, token);
        break;
      case "--labels":
        state.labels = takeValue(args, ++i, token);
        break;
      case "--config":
        state.config = takeValue(args, ++i, token);
        break;
      case "--detector-size":
        state.detectorSize = Number(takeValue(args, ++i, token));
        break;
      case "--threshold":
        state.threshold = Number(takeValue(args, ++i, token));
        break;
      case "--iou":
        state.iou = Number(takeValue(args, ++i, token));
        break;
      default:
        state.positionals.push(token);
    }
  }

  return state;
}

function takeValue(args: string[], index: number, flag: string): string {
  const value = args[index];
  if (!value) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function ensure(value: string | undefined, message: string): asserts value is string {
  if (!value) {
    throw new Error(message);
  }
}

async function outputResult(result: string, outPath?: string): Promise<void> {
  if (outPath) {
    await writeFile(outPath, result, "utf8");
    process.stderr.write(`Wrote output to ${outPath}\n`);
    return;
  }
  process.stdout.write(result);
  if (!result.endsWith("\n")) {
    process.stdout.write("\n");
  }
}

function printHelp(): void {
  const text = `pdf-infer-ts - Pure TypeScript PDF inference extractor (no Java)

Usage:
  pdf-infer-ts fulltext <pdf> [options]
  pdf-infer-ts header <pdf> [options]
  pdf-infer-ts references <pdf> [options]
  pdf-infer-ts layout-regions <pdf> [options]
  pdf-infer-ts isalive
  pdf-infer-ts health
  pdf-infer-ts version

Common options:
  --out <path>                     Write output to file

PDF extraction options:
  --include-raw-citations
  --include-raw-affiliations
  --include-raw-copyrights
  --segment-sentences              (fulltext only)
  --generate-ids                   (fulltext only)
  --start <page>
  --end <page>
  --flavor <name>                  (fulltext only, reserved)
  --bibtex                         (header only)

Layout detector options:
  --model <path>                   ONNX detector model
  --config <path>                  Hugging Face config.json with id2label
  --labels <csv>                   Detector labels in model order
  --detector-size <n>              Square detector input size (default: 1024)
  --threshold <n>                  Confidence threshold (default: 0.25)
  --iou <n>                        NMS IoU threshold (default: 0.45)
`;
  process.stdout.write(text);
}

function parseLabels(raw?: string): string[] {
  const labels = raw
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!labels || labels.length === 0) {
    throw new Error("Missing detector labels; set --labels or GROBID_TS_LAYOUT_DETECTOR_LABELS");
  }
  return labels;
}

async function resolveDetectorLabels(configPath?: string, rawLabels?: string): Promise<string[]> {
  if (rawLabels ?? process.env.GROBID_TS_LAYOUT_DETECTOR_LABELS) {
    return parseLabels(rawLabels ?? process.env.GROBID_TS_LAYOUT_DETECTOR_LABELS);
  }
  const config = configPath ?? process.env.GROBID_TS_LAYOUT_DETECTOR_CONFIG;
  if (config) {
    const labels = await loadLabelsFromHfConfig(config);
    if (labels.length > 0) {
      return labels;
    }
  }
  throw new Error("Missing detector labels; set --labels, --config, or GROBID_TS_LAYOUT_DETECTOR_LABELS");
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
