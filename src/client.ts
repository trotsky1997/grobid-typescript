import { PdfInferenceExtractor } from "./extractor.js";

// Backward-compatible alias. This is now a pure TS local extractor, not an HTTP client.
export class GrobidClient extends PdfInferenceExtractor {}
