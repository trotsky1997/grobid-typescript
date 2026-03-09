import { createReadStream, existsSync } from "node:fs";
import { access } from "node:fs/promises";
import readline from "node:readline";

const DEFAULT_DIMENSION = 300;
const DEFAULT_EMBEDDING_CANDIDATES = [
  "/home/aka/pdf-parse/grobid/typescript/models/embeddings/glove.6B.300d.txt",
  "/home/aka/pdf-parse/grobid/typescript/models/embeddings/glove.840B.300d.txt",
];

export class TextEmbeddingProvider {
  readonly filePath: string;
  readonly dimension: number;
  private readonly cache = new Map<string, Float32Array>();
  private readonly misses = new Set<string>();

  private constructor(filePath: string, dimension = DEFAULT_DIMENSION) {
    this.filePath = filePath;
    this.dimension = dimension;
  }

  static async createFromEnv(): Promise<TextEmbeddingProvider | null> {
    const filePath = process.env.GROBID_TS_EMBEDDINGS_FILE?.trim() || DEFAULT_EMBEDDING_CANDIDATES.find((candidate) => existsSync(candidate));
    if (!filePath) {
      return null;
    }
    try {
      await access(filePath);
      const dimension = Number(process.env.GROBID_TS_EMBEDDINGS_DIM ?? DEFAULT_DIMENSION);
      return new TextEmbeddingProvider(filePath, Number.isFinite(dimension) && dimension > 0 ? dimension : DEFAULT_DIMENSION);
    } catch {
      return null;
    }
  }

  async encodeText(text: string, maxlen: number): Promise<Float32Array> {
    const tokens = tokenizeEmbeddingText(text).slice(0, maxlen);
    await this.ensureTokens(tokens);
    const matrix = new Float32Array(maxlen * this.dimension);
    for (let index = 0; index < tokens.length; index += 1) {
      const vector = this.lookup(tokens[index]);
      if (!vector) {
        continue;
      }
      matrix.set(vector, index * this.dimension);
    }
    return matrix;
  }

  private lookup(token: string): Float32Array | undefined {
    for (const candidate of tokenCandidates(token)) {
      const hit = this.cache.get(candidate);
      if (hit) {
        return hit;
      }
    }
    return undefined;
  }

  private async ensureTokens(tokens: string[]): Promise<void> {
    const pending = new Set<string>();
    for (const token of tokens) {
      for (const candidate of tokenCandidates(token)) {
        if (this.cache.has(candidate) || this.misses.has(candidate)) {
          continue;
        }
        pending.add(candidate);
      }
    }
    if (pending.size === 0) {
      return;
    }

    const stream = createReadStream(this.filePath, { encoding: "utf8" });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const line of rl) {
        if (pending.size === 0) {
          break;
        }
        const firstSpace = line.indexOf(" ");
        if (firstSpace <= 0) {
          continue;
        }
        const token = line.slice(0, firstSpace);
        if (!pending.has(token)) {
          continue;
        }
        const rawValues = line.slice(firstSpace + 1).trim().split(/\s+/);
        if (rawValues.length < this.dimension) {
          continue;
        }
        const vector = new Float32Array(this.dimension);
        for (let i = 0; i < this.dimension; i += 1) {
          vector[i] = Number(rawValues[i]) || 0;
        }
        this.cache.set(token, vector);
        pending.delete(token);
      }
    } finally {
      rl.close();
      stream.close();
    }

    for (const token of pending) {
      this.misses.add(token);
    }
  }
}

export function hasEmbeddingProviderConfigured(): boolean {
  return Boolean(process.env.GROBID_TS_EMBEDDINGS_FILE?.trim());
}

function tokenizeEmbeddingText(text: string): string[] {
  const matches = text.match(/[\p{L}\p{N}][\p{L}\p{N}._+\-/]*/gu);
  return matches?.filter(Boolean) ?? [];
}

function tokenCandidates(token: string): string[] {
  const normalized = token.trim();
  if (!normalized) {
    return [];
  }
  const lower = normalized.toLowerCase();
  if (lower === normalized) {
    return [normalized];
  }
  return [normalized, lower];
}
