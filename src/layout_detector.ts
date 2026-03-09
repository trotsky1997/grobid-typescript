import { readFile } from "node:fs/promises";
import * as ort from "onnxruntime-node";
import { LayoutRegion, PageRaster } from "./types.js";

export interface YoloLayoutDetectorOptions {
  modelPath: string;
  labels: string[];
  inputWidth?: number;
  inputHeight?: number;
  confidenceThreshold?: number;
  iouThreshold?: number;
  inputName?: string;
  outputName?: string;
}

interface DetectionCandidate {
  label: string;
  score: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export class YoloLayoutDetector {
  readonly session: ort.InferenceSession;
  readonly labels: string[];
  readonly inputWidth: number;
  readonly inputHeight: number;
  readonly confidenceThreshold: number;
  readonly iouThreshold: number;
  readonly inputName?: string;
  readonly outputName?: string;

  private constructor(session: ort.InferenceSession, options: YoloLayoutDetectorOptions) {
    this.session = session;
    this.labels = options.labels;
    this.inputWidth = options.inputWidth ?? 1024;
    this.inputHeight = options.inputHeight ?? 1024;
    this.confidenceThreshold = options.confidenceThreshold ?? 0.25;
    this.iouThreshold = options.iouThreshold ?? 0.45;
    this.inputName = options.inputName;
    this.outputName = options.outputName;
  }

  static async create(options: YoloLayoutDetectorOptions): Promise<YoloLayoutDetector> {
    const session = await ort.InferenceSession.create(options.modelPath, {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
    });
    return new YoloLayoutDetector(session, options);
  }

  async detectPdf(pdfPath: string, start = -1, end = -1): Promise<LayoutRegion[]> {
    const rasters = await rasterizePdfPages(pdfPath, {
      targetWidth: this.inputWidth,
      targetHeight: this.inputHeight,
      start,
      end,
    });
    return this.detectRasters(rasters);
  }

  async detectRasters(rasters: PageRaster[]): Promise<LayoutRegion[]> {
    const regions: LayoutRegion[] = [];
    for (const raster of rasters) {
      const inputName = this.inputName ?? this.session.inputNames[0];
      const feeds: Record<string, ort.Tensor> = {
        [inputName]: new ort.Tensor("float32", raster.tensor, [1, 3, this.inputHeight, this.inputWidth]),
      };
      const outputs = await this.session.run(feeds);
      const outputName = this.outputName ?? this.session.outputNames[0];
      const output = outputs[outputName];
      if (!output) {
        throw new Error(`Layout detector output not found: ${outputName}`);
      }
      const candidates = decodeYoloDetections(output.data as Float32Array, output.dims, this.labels, this.confidenceThreshold);
      const picked = nonMaxSuppression(candidates, this.iouThreshold);
      regions.push(...picked.map((candidate) => denormalizeCandidate(candidate, raster)));
    }
    return regions;
  }
}

export async function loadLabelsFromHfConfig(configPath: string): Promise<string[]> {
  const raw = JSON.parse(await readFile(configPath, "utf8")) as {
    id2label?: Record<string, string>;
  };
  const id2label = raw.id2label ?? {};
  return Object.entries(id2label)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map((entry) => entry[1]);
}

export async function rasterizePdfPages(
  pdfPath: string,
  options: { targetWidth: number; targetHeight: number; start?: number; end?: number },
): Promise<PageRaster[]> {
  const mupdfModule = await import("mupdf");
  const mupdf = (mupdfModule as { default?: any }).default ?? mupdfModule;
  const source = await readFile(pdfPath);
  const document = mupdf.Document.openDocument(source, "application/pdf");
  const pageCount = Number(document.countPages?.() ?? 0);
  const firstPage = options.start && options.start > 0 ? Math.max(0, options.start - 1) : 0;
  const lastPage = options.end && options.end > 0 ? Math.min(pageCount - 1, options.end - 1) : pageCount - 1;
  const rasters: PageRaster[] = [];

  for (let pageIndex = firstPage; pageIndex <= lastPage; pageIndex += 1) {
    const page = document.loadPage(pageIndex);
    const bounds = normalizeMuPdfBounds(page.getBounds?.() ?? { x0: 0, y0: 0, x1: 0, y1: 0 });
    const sourceWidth = Math.max(bounds.x1 - bounds.x0, 1);
    const sourceHeight = Math.max(bounds.y1 - bounds.y0, 1);
    const scale = Math.min(options.targetWidth / sourceWidth, options.targetHeight / sourceHeight);
    const matrix = mupdf.Matrix.scale(scale, scale);
    const pixmap = page.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, false, false);
    const renderedWidth = pixmap.getWidth();
    const renderedHeight = pixmap.getHeight();
    const padX = Math.max(Math.floor((options.targetWidth - renderedWidth) / 2), 0);
    const padY = Math.max(Math.floor((options.targetHeight - renderedHeight) / 2), 0);
    const tensor = rgbPixelsToTensor(
      pixmap.getPixels(),
      renderedWidth,
      renderedHeight,
      options.targetWidth,
      options.targetHeight,
      padX,
      padY,
    );

    rasters.push({
      pageIndex,
      sourceWidth,
      sourceHeight,
      targetWidth: options.targetWidth,
      targetHeight: options.targetHeight,
      scale,
      padX,
      padY,
      tensor,
    });
  }

  return rasters;
}

function rgbPixelsToTensor(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number,
  padX: number,
  padY: number,
): Float32Array {
  const area = targetWidth * targetHeight;
  const tensor = new Float32Array(area * 3);
  tensor.fill(1);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceOffset = (y * width + x) * 3;
      const targetOffset = (y + padY) * targetWidth + (x + padX);
      tensor[targetOffset] = pixels[sourceOffset] / 255;
      tensor[area + targetOffset] = pixels[sourceOffset + 1] / 255;
      tensor[area * 2 + targetOffset] = pixels[sourceOffset + 2] / 255;
    }
  }

  return tensor;
}

function decodeYoloDetections(
  values: Float32Array,
  dims: readonly number[],
  labels: string[],
  confidenceThreshold: number,
): DetectionCandidate[] {
  const rows = normalizeDetectionRows(values, dims);
  const out: DetectionCandidate[] = [];

  for (const row of rows) {
    if (row.length < 5) {
      continue;
    }
    if (row.length === 6 && row[4] >= 0 && row[4] <= 1.5 && row[5] >= 0 && row[5] < labels.length) {
      const [x1, y1, x2, y2, score, classId] = row;
      if (!Number.isFinite(score) || score < confidenceThreshold) {
        continue;
      }
      const classIndex = Math.max(0, Math.trunc(classId));
      out.push({
        label: labels[classIndex] ?? `class_${classIndex}`,
        score,
        x: x1,
        y: y1,
        width: Math.max(x2 - x1, 0),
        height: Math.max(y2 - y1, 0),
      });
      continue;
    }

    const [cx, cy, width, height, ...rest] = row;
    let objectness = 1;
    let classScores = rest;
    if (rest.length > labels.length) {
      objectness = rest[0] ?? 1;
      classScores = rest.slice(1);
    }
    const { index: classIndex, score: classScore } = argmax(classScores);
    const score = objectness * classScore;
    if (!Number.isFinite(score) || score < confidenceThreshold) {
      continue;
    }
    const label = labels[classIndex] ?? `class_${classIndex}`;
    out.push({
      label,
      score,
      x: cx - width / 2,
      y: cy - height / 2,
      width,
      height,
    });
  }

  return out;
}

function normalizeDetectionRows(values: Float32Array, dims: readonly number[]): number[][] {
  if (dims.length !== 3) {
    throw new Error(`Unsupported detector output dims=${dims.join("x")}`);
  }

  const [batch, d1, d2] = dims;
  if (batch !== 1) {
    throw new Error(`Only batch=1 is supported, got ${batch}`);
  }

  const rows: number[][] = [];
  if (d2 > 0 && d2 <= 16) {
    for (let rowIndex = 0; rowIndex < d1; rowIndex += 1) {
      const start = rowIndex * d2;
      rows.push(Array.from(values.slice(start, start + d2)));
    }
    return rows;
  }

  if (d1 > 0 && d1 <= 16) {
    for (let col = 0; col < d2; col += 1) {
      const row: number[] = [];
      for (let attr = 0; attr < d1; attr += 1) {
        row.push(values[attr * d2 + col] ?? 0);
      }
      rows.push(row);
    }
    return rows;
  }

  for (let rowIndex = 0; rowIndex < d1; rowIndex += 1) {
    const start = rowIndex * d2;
    rows.push(Array.from(values.slice(start, start + d2)));
  }
  if (rows.length > 0) {
    return rows;
  }

  for (let col = 0; col < d2; col += 1) {
    const row: number[] = [];
    for (let attr = 0; attr < d1; attr += 1) {
      row.push(values[attr * d2 + col] ?? 0);
    }
    rows.push(row);
  }
  return rows;
}

function argmax(values: number[]): { index: number; score: number } {
  let bestIndex = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < values.length; index += 1) {
    const score = values[index] ?? Number.NEGATIVE_INFINITY;
    if (score > bestScore) {
      bestIndex = index;
      bestScore = score;
    }
  }
  return { index: bestIndex, score: bestScore };
}

function nonMaxSuppression(candidates: DetectionCandidate[], iouThreshold: number): DetectionCandidate[] {
  const sorted = candidates.slice().sort((a, b) => b.score - a.score);
  const kept: DetectionCandidate[] = [];

  while (sorted.length > 0) {
    const current = sorted.shift();
    if (!current) {
      break;
    }
    kept.push(current);
    for (let index = sorted.length - 1; index >= 0; index -= 1) {
      if (sorted[index].label !== current.label) {
        continue;
      }
      if (intersectionOverUnion(current, sorted[index]) > iouThreshold) {
        sorted.splice(index, 1);
      }
    }
  }

  return kept;
}

function intersectionOverUnion(a: DetectionCandidate, b: DetectionCandidate): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) {
    return 0;
  }
  const intersection = (x1 - x0) * (y1 - y0);
  const union = a.width * a.height + b.width * b.height - intersection;
  return union > 0 ? intersection / union : 0;
}

function denormalizeCandidate(candidate: DetectionCandidate, raster: PageRaster): LayoutRegion {
  const x = (candidate.x - raster.padX) / raster.scale;
  const y = (candidate.y - raster.padY) / raster.scale;
  const width = candidate.width / raster.scale;
  const height = candidate.height / raster.scale;
  return {
    pageIndex: raster.pageIndex,
    label: candidate.label,
    score: candidate.score,
    x: clamp(x, 0, raster.sourceWidth),
    y: clamp(y, 0, raster.sourceHeight),
    width: clamp(width, 0, raster.sourceWidth),
    height: clamp(height, 0, raster.sourceHeight),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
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
