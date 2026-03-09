import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import {
  CompiledOnnxMetadata,
  EncodedFeatureBatch,
  ModelTokenLabel,
  TokenLabel,
  ViterbiDecodeResult,
} from "./types.js";
import { OnnxSequenceScorer } from "./onnx_scorer.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";

export interface CompiledWapitiOnnxModelOptions {
  modelPath: string;
  metadataPath: string;
  featureVocabPath: string;
}

export class CompiledFeatureVocabulary {
  private readonly featureToId: Map<string, number>;

  private constructor(featureToId: Map<string, number>) {
    this.featureToId = featureToId;
  }

  static async load(tsvPath: string): Promise<CompiledFeatureVocabulary> {
    const featureToId = new Map<string, number>();
    const rl = createInterface({
      input: createReadStream(tsvPath, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });

    let isFirstLine = true;
    for await (const line of rl) {
      if (isFirstLine) {
        isFirstLine = false;
        continue;
      }
      if (!line) {
        continue;
      }

      const [featureIdRaw, , key = "", raw = ""] = line.split("\t");
      const featureId = Number(featureIdRaw);
      if (!Number.isInteger(featureId)) {
        continue;
      }
      featureToId.set(raw, featureId);
      featureToId.set(`${key}:${raw.split(":", 2)[1] ?? ""}`, featureId);
    }

    return new CompiledFeatureVocabulary(featureToId);
  }

  encode(rawFeaturesByToken: string[][]): EncodedFeatureBatch {
    if (rawFeaturesByToken.length === 0) {
      throw new Error("rawFeaturesByToken must not be empty");
    }

    const encodedRows = rawFeaturesByToken.map((features) => {
      const ids = features
        .map((feature) => this.featureToId.get(feature))
        .filter((value): value is number => value !== undefined);
      return ids;
    });

    const width = Math.max(...encodedRows.map((row) => row.length), 1);
    const activeFeatureIds = encodedRows.map((row) => padRight(row, width, 0));
    const activeFeatureMask = encodedRows.map((row) =>
      padRight(
        row.map(() => 1),
        width,
        0,
      ),
    );

    return { activeFeatureIds, activeFeatureMask };
  }
}

export class CompiledWapitiOnnxModel implements SequenceLabelingModel {
  readonly scorer: OnnxSequenceScorer;
  readonly vocabulary: CompiledFeatureVocabulary;
  readonly metadata: CompiledOnnxMetadata;

  private constructor(
    scorer: OnnxSequenceScorer,
    vocabulary: CompiledFeatureVocabulary,
    metadata: CompiledOnnxMetadata,
  ) {
    this.scorer = scorer;
    this.vocabulary = vocabulary;
    this.metadata = metadata;
  }

  static async create(options: CompiledWapitiOnnxModelOptions): Promise<CompiledWapitiOnnxModel> {
    const scorer = await OnnxSequenceScorer.create({
      modelPath: options.modelPath,
      metadataPath: options.metadataPath,
    });
    if (!scorer.metadata) {
      throw new Error("Compiled ONNX metadata is required");
    }
    const vocabulary = await CompiledFeatureVocabulary.load(options.featureVocabPath);
    return new CompiledWapitiOnnxModel(scorer, vocabulary, scorer.metadata);
  }

  async decodeFeatures(rawFeaturesByToken: string[][], _featureColumnsByToken?: string[][]): Promise<ViterbiDecodeResult> {
    const batch = this.vocabulary.encode(rawFeaturesByToken);
    const scored = await this.scorer.score(batch.activeFeatureIds, batch.activeFeatureMask);
    return viterbiDecode(scored.emissions, scored.transitions, this.metadata.labels);
  }

  async labelTokens(tokens: string[], rawFeaturesByToken: string[][], featureColumnsByToken?: string[][]): Promise<TokenLabel[]> {
    const detailed = await this.labelTokensDetailed(tokens, rawFeaturesByToken, featureColumnsByToken);
    return detailed.map(({ token, label, plainLabel }) => ({
      token,
      label,
      plainLabel,
    }));
  }

  async labelTokensDetailed(tokens: string[], rawFeaturesByToken: string[][], _featureColumnsByToken?: string[][]): Promise<ModelTokenLabel[]> {
    if (tokens.length !== rawFeaturesByToken.length) {
      throw new Error("tokens and rawFeaturesByToken must have the same length");
    }

    const batch = this.vocabulary.encode(rawFeaturesByToken);
    const scored = await this.scorer.score(batch.activeFeatureIds, batch.activeFeatureMask);
    const decoded = viterbiDecode(scored.emissions, scored.transitions, this.metadata.labels);
    return tokens.map((token, index) => {
      const labelId = decoded.labelIds[index] ?? 0;
      const emissionRow = scored.emissions[index] ?? [];
      return {
        index,
        labelId,
        token,
        label: decoded.labels[index] ?? "<other>",
        plainLabel: plainLabel(decoded.labels[index] ?? "<other>"),
        confidence: emissionConfidence(emissionRow, labelId),
        emissionScore: emissionRow[labelId] ?? Number.NEGATIVE_INFINITY,
      };
    });
  }
}

export function viterbiDecode(
  emissions: number[][],
  transitions: number[][],
  labels: string[],
): ViterbiDecodeResult {
  if (emissions.length === 0) {
    return { labelIds: [], labels: [], score: 0 };
  }

  const numLabels = emissions[0]?.length ?? 0;
  if (numLabels === 0) {
    throw new Error("emissions must contain at least one label");
  }
  if (transitions.length !== numLabels || transitions.some((row) => row.length !== numLabels)) {
    throw new Error("transition matrix shape must match emission label dimension");
  }

  const backpointers: number[][] = [];
  let prevScores = emissions[0].slice();

  for (let t = 1; t < emissions.length; t += 1) {
    const currentScores = new Array<number>(numLabels).fill(Number.NEGATIVE_INFINITY);
    const currentBackpointers = new Array<number>(numLabels).fill(0);

    for (let cur = 0; cur < numLabels; cur += 1) {
      let bestPrev = 0;
      let bestScore = Number.NEGATIVE_INFINITY;
      for (let prev = 0; prev < numLabels; prev += 1) {
        const candidate = prevScores[prev] + transitions[prev][cur];
        if (candidate > bestScore) {
          bestScore = candidate;
          bestPrev = prev;
        }
      }
      currentScores[cur] = bestScore + emissions[t][cur];
      currentBackpointers[cur] = bestPrev;
    }

    backpointers.push(currentBackpointers);
    prevScores = currentScores;
  }

  let bestLastLabel = 0;
  let bestLastScore = prevScores[0];
  for (let i = 1; i < prevScores.length; i += 1) {
    if (prevScores[i] > bestLastScore) {
      bestLastScore = prevScores[i];
      bestLastLabel = i;
    }
  }

  const labelIds = new Array<number>(emissions.length);
  labelIds[emissions.length - 1] = bestLastLabel;
  for (let t = backpointers.length - 1; t >= 0; t -= 1) {
    labelIds[t] = backpointers[t][labelIds[t + 1]];
  }

  return {
    labelIds,
    labels: labelIds.map((labelId) => labels[labelId] ?? `<unk:${labelId}>`),
    score: bestLastScore,
  };
}

export function plainLabel(label: string): string {
  if (label === 'O') {
    return '<other>';
  }
  if (label.startsWith('B-') || label.startsWith('I-')) {
    return label.slice(2);
  }
  return label;
}

export function startsEntity(label: string, currentPlainLabel: string | null = null): boolean {
  if (label.startsWith('B-')) {
    return true;
  }
  if (label.startsWith('I-')) {
    return plainLabel(label) !== currentPlainLabel;
  }
  return false;
}

function padRight(values: number[], width: number, fill: number): number[] {
  if (values.length >= width) {
    return values.slice();
  }
  return values.concat(Array.from({ length: width - values.length }, () => fill));
}

export function emissionConfidence(emissions: number[], labelId: number): number {
  if (emissions.length === 0 || labelId < 0 || labelId >= emissions.length) {
    return 0;
  }

  const max = Math.max(...emissions);
  const exps = emissions.map((value) => Math.exp(value - max));
  const sum = exps.reduce((acc, value) => acc + value, 0);
  if (!Number.isFinite(sum) || sum <= 0) {
    return 0;
  }
  return exps[labelId] / sum;
}
