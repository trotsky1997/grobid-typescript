import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PdfInput } from "./types.js";

export interface PdfMaterialization {
  pdfPath: string;
  cleanup: () => Promise<void>;
}

export async function materializePdfInput(input: PdfInput): Promise<PdfMaterialization> {
  if ("path" in input) {
    return {
      pdfPath: input.path,
      cleanup: async () => undefined,
    };
  }

  const tempDir = await mkdtemp(join(tmpdir(), "grobid-ts-"));
  const pdfPath = join(tempDir, input.filename ?? "input.pdf");
  await writeFile(pdfPath, input.buffer);
  return {
    pdfPath,
    cleanup: async () => {
      await rm(tempDir, { recursive: true, force: true });
    },
  };
}

