import { readFile } from "node:fs/promises";
import * as ort from "onnxruntime-node";
import { CompiledOnnxMetadata, OnnxScoringResult } from "./types.js";

export interface OnnxSequenceScorerOptions {
  modelPath: string;
  metadataPath?: string;
}

export class OnnxSequenceScorer {
  readonly session: ort.InferenceSession;
  readonly metadata?: CompiledOnnxMetadata;

  private constructor(session: ort.InferenceSession, metadata?: CompiledOnnxMetadata) {
    this.session = session;
    this.metadata = metadata;
  }

  static async create(options: OnnxSequenceScorerOptions): Promise<OnnxSequenceScorer> {
    const session = await ort.InferenceSession.create(options.modelPath, {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
    });

    const metadata = options.metadataPath ? await loadCompiledMetadata(options.metadataPath) : undefined;
    return new OnnxSequenceScorer(session, metadata);
  }

  async score(activeFeatureIds: number[][], activeFeatureMask?: number[][]): Promise<OnnxScoringResult> {
    if (activeFeatureIds.length === 0) {
      throw new Error("activeFeatureIds must not be empty");
    }

    const seq = activeFeatureIds.length;
    const active = activeFeatureIds[0]?.length ?? 0;
    if (active === 0) {
      throw new Error("activeFeatureIds must include at least one active slot per token");
    }

    for (const row of activeFeatureIds) {
      if (row.length !== active) {
        throw new Error("activeFeatureIds must be rectangular");
      }
    }

    const mask = activeFeatureMask ?? activeFeatureIds.map((row) => row.map(() => 1));
    if (mask.length !== seq || mask.some((row) => row.length !== active)) {
      throw new Error("activeFeatureMask must have the same shape as activeFeatureIds");
    }

    const idsTensor = new ort.Tensor("int64", toBigInt64(activeFeatureIds), [seq, active]);
    const maskTensor = new ort.Tensor("float32", toFloat32(mask), [seq, active]);

    const outputs = await this.session.run({
      active_feature_ids: idsTensor,
      active_feature_mask: maskTensor,
    });

    const emissionsTensor = outputs.emissions;
    const transitionsTensor = outputs.transitions;
    if (!emissionsTensor || !transitionsTensor) {
      throw new Error("ONNX model did not return emissions and transitions");
    }

    return {
      emissions: toMatrix(emissionsTensor.data as Float32Array, emissionsTensor.dims),
      transitions: toMatrix(transitionsTensor.data as Float32Array, transitionsTensor.dims),
    };
  }
}

async function loadCompiledMetadata(path: string): Promise<CompiledOnnxMetadata> {
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw) as CompiledOnnxMetadata;
}

function toBigInt64(input: number[][]): BigInt64Array {
  const values = input.flat().map((value) => BigInt(value));
  return BigInt64Array.from(values);
}

function toFloat32(input: number[][]): Float32Array {
  return Float32Array.from(input.flat());
}

function toMatrix(values: Float32Array, dims: readonly number[]): number[][] {
  if (dims.length !== 2) {
    throw new Error(`Expected 2D tensor, got dims=${dims.join("x")}`);
  }
  const [rows, cols] = dims;
  const out: number[][] = [];
  for (let row = 0; row < rows; row += 1) {
    const start = row * cols;
    out.push(Array.from(values.slice(start, start + cols)));
  }
  return out;
}
