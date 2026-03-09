import { readFile } from "node:fs/promises";
import * as ort from "onnxruntime-node";
import { TextEmbeddingProvider } from "./embedding_provider.js";
import { ParsedCopyrightsLicense } from "./types.js";

export interface GruClassifierConfig {
  labels: string[];
  maxlen?: number;
}

export class GruTextClassifierOnnx {
  readonly session: ort.InferenceSession;
  readonly labels: string[];
  readonly maxlen: number;
  readonly embeddingProvider: TextEmbeddingProvider | null;

  private constructor(session: ort.InferenceSession, config: GruClassifierConfig, embeddingProvider: TextEmbeddingProvider | null) {
    this.session = session;
    this.labels = config.labels;
    this.maxlen = config.maxlen ?? 300;
    this.embeddingProvider = embeddingProvider;
  }

  static async create(modelPath: string, configPath: string): Promise<GruTextClassifierOnnx> {
    const session = await ort.InferenceSession.create(modelPath, {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
    });
    const config = JSON.parse(await readFile(configPath, "utf8")) as { list_classes?: string[]; maxlen?: number };
    const embeddingProvider = await TextEmbeddingProvider.createFromEnv();
    return new GruTextClassifierOnnx(session, {
      labels: config.list_classes ?? [],
      maxlen: config.maxlen ?? 300,
    }, embeddingProvider);
  }

  async classify(text: string): Promise<Array<{ label: string; score: number }>> {
    if (!this.embeddingProvider) {
      return [];
    }
    const inputName = this.session.inputNames[0];
    const matrix = await this.embeddingProvider.encodeText(text, this.maxlen);
    const inputTensor = new ort.Tensor("float32", matrix, [1, this.maxlen, this.embeddingProvider.dimension]);
    const outputs = await this.session.run({ [inputName]: inputTensor });
    const first = this.session.outputNames.map((name) => outputs[name]).find(Boolean);
    if (!first) {
      return [];
    }
    const values = Array.from(first.data as Float32Array);
    return values.map((score, index) => ({ label: this.labels[index] ?? `label_${index}`, score }))
      .sort((a, b) => b.score - a.score);
  }
}

export async function classifyCopyrights(
  ownerClassifier: GruTextClassifierOnnx | null,
  licenseClassifier: GruTextClassifierOnnx | null,
  text: string | undefined,
): Promise<ParsedCopyrightsLicense | undefined> {
  if (!text?.trim() || !ownerClassifier || !licenseClassifier) {
    return undefined;
  }

  const [owners, licenses] = await Promise.all([
    ownerClassifier.classify(text),
    licenseClassifier.classify(text),
  ]);
  const owner = owners[0];
  const license = licenses[0];
  return {
    owner: owner?.label,
    ownerProb: owner?.score,
    license: normalizeLicenseLabel(license?.label),
    licenseProb: license?.score,
  };
}

function normalizeLicenseLabel(label: string | undefined): string | undefined {
  if (!label) {
    return undefined;
  }
  if (label === "copyright") {
    return "strict-copyrights";
  }
  return label;
}
