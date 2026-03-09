import { applyHeaderConsistencyCorrection } from "./header_correction_pipeline.js";
import type { AssembledHeaderMetadata } from "./header_metadata_pipeline.js";

export function finalizeHeaderMetadata(
  metadata: AssembledHeaderMetadata,
): AssembledHeaderMetadata {
  return applyHeaderConsistencyCorrection(metadata);
}
