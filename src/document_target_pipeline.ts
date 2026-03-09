import { ParseTarget } from "./document_pipeline.js";

export function needsReferencesForTarget(target: ParseTarget): boolean {
  return target === "references" || target === "fulltext";
}

export function needsBodyForTarget(target: ParseTarget): boolean {
  return target === "fulltext";
}
