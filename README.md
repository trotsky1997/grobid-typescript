# grobid/typescript

Pure TypeScript migration for **inference-only PDF extraction**.

No Java runtime. No Grobid service process. No trainer.

Large ONNX artifacts that exceed GitHub's file-size limit are intentionally not
tracked in git. Recreate them locally with `npm run compile-models`.

Implemented commands:
- `fulltext` -> TEI-like XML
- `header` -> TEI-like XML or BibTeX
- `references` -> TEI-like XML
- `layout-regions` -> ONNX layout detector JSON
- `isalive`, `health`, `version`

Implemented ONNX work:
- `scripts/inspect_wapiti_model.py`
- `scripts/compile_wapiti_to_onnx.py`
- `OnnxSequenceScorer` in TS for running compiled scoring graphs
- `CompiledWapitiOnnxModel` in TS for `features -> ONNX -> Viterbi -> labels`
- `ReferenceFeatureGenerator` in TS for Grobid-style reference features
- `ReferenceSegmenterOnnx` in TS for `{label, reference}` grouping
- `HeaderFeatureGenerator` in TS for Grobid-style header features
- `HeaderParserOnnx` in TS for `title/author/affiliation/...` grouping
- `SegmentationFeatureGenerator` in TS for Grobid-style line segmentation features
- `SegmentationParserOnnx` in TS for `header/body/references/...` grouping

## Install

```bash
cd /home/aka/pdf-parse/grobid/typescript
npm install
npm run build
```

Layout backends:
- default: `poppler` via `pdftotext`
- optional: `mupdf` via the official `mupdf` Node package

Select backend:

```bash
GROBID_TS_LAYOUT_ENGINE=mupdf node dist/cli.js header /path/paper.pdf
```

## CLI examples

```bash
# full PDF -> TEI-like XML
node dist/cli.js fulltext /path/paper.pdf --out paper.tei.xml

# header only -> BibTeX
node dist/cli.js header /path/paper.pdf --bibtex

# references section only
node dist/cli.js references /path/paper.pdf --include-raw-citations

# local health checks
node dist/cli.js isalive
node dist/cli.js health
node dist/cli.js version

# switch to MuPDF layout extraction
GROBID_TS_LAYOUT_ENGINE=mupdf node dist/cli.js fulltext /path/paper.pdf --out paper.tei.xml

# run an ONNX layout detector sidecar
GROBID_TS_LAYOUT_DETECTOR_MODEL=/home/aka/pdf-parse/grobid/typescript/models/layout/doclayout-yolo-docstructbench-onnx/model.onnx \
GROBID_TS_LAYOUT_DETECTOR_CONFIG=/home/aka/pdf-parse/grobid/typescript/models/layout/doclayout-yolo-docstructbench-onnx/config.json \
node dist/cli.js layout-regions /path/paper.pdf --out regions.json

# enable the detector inside the main extraction pipeline
GROBID_TS_LAYOUT_ENGINE=mupdf \
GROBID_TS_ONNX_MODEL_DIR=/home/aka/pdf-parse/grobid/typescript/models/onnx \
GROBID_TS_LAYOUT_DETECTOR_MODEL=/home/aka/pdf-parse/grobid/typescript/models/layout/doclayout-yolo-docstructbench-onnx/model.onnx \
GROBID_TS_LAYOUT_DETECTOR_CONFIG=/home/aka/pdf-parse/grobid/typescript/models/layout/doclayout-yolo-docstructbench-onnx/config.json \
node dist/cli.js fulltext /path/paper.pdf --out paper.tei.xml
```

Main-pipeline detector env vars:
- `GROBID_TS_LAYOUT_DETECTOR_MODEL`
- `GROBID_TS_LAYOUT_DETECTOR_CONFIG` or `GROBID_TS_LAYOUT_DETECTOR_LABELS`
- `GROBID_TS_LAYOUT_DETECTOR_SIZE` default `640`
- `GROBID_TS_LAYOUT_DETECTOR_THRESHOLD` default `0.25`
- `GROBID_TS_LAYOUT_DETECTOR_IOU` default `0.45`

## Programmatic usage

```ts
import { PdfInferenceExtractor } from "./dist/index.js";

const extractor = new PdfInferenceExtractor();
const tei = await extractor.processFulltextDocument(
  { path: "/path/paper.pdf" },
  { includeRawCitations: "1", segmentSentences: "1" },
);

console.log(tei);
```

## Wapiti -> ONNX scoring graph

Compile a Wapiti model:

```bash
python3 scripts/compile_wapiti_to_onnx.py \
  /home/aka/pdf-parse/grobid/grobid-home/models/reference-segmenter/model.wapiti \
  --out /home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.onnx
```

This emits:
- `/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.onnx`
- `/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.features.tsv`
- `/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.metadata.json`

Compile the three core Grobid inference models into a local bundle:

```bash
npm run compile-models
```

Default output directory:
- `/home/aka/pdf-parse/grobid/typescript/models/onnx`

Run the compiled graph from TypeScript:

```ts
import { CompiledWapitiOnnxModel } from "./dist/index.js";

const model = await CompiledWapitiOnnxModel.create({
  modelPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.onnx",
  metadataPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.metadata.json",
  featureVocabPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.features.tsv",
});

const result = await model.decodeFeatures(
  [
    ["u00:_x-1", "u04:1", "u21:1", "u22:1"],
    ["u00:_x-3", "u04:1", "u21:1", "u22:1"],
  ],
);

console.log(result.labels);
console.log(result.score);
```

Group decoded labels into reference items:

```ts
import {
  CompiledWapitiOnnxModel,
  ReferenceFeatureGenerator,
  ReferenceLexicon,
  ReferenceSegmenterOnnx,
} from "./dist/index.js";

const model = await CompiledWapitiOnnxModel.create({
  modelPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.onnx",
  metadataPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.metadata.json",
  featureVocabPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/reference-segmenter.features.tsv",
});

const lexicon = await ReferenceLexicon.load();
const featureGenerator = new ReferenceFeatureGenerator(lexicon);
const segmenter = new ReferenceSegmenterOnnx(model, featureGenerator);
const items = await segmenter.segmentText("[1] Smith 2024 Title");

console.log(items);
```

Run the compiled `header` model from TypeScript:

```ts
import {
  CompiledWapitiOnnxModel,
  HeaderFeatureGenerator,
  HeaderLexicon,
  HeaderParserOnnx,
} from "./dist/index.js";

const model = await CompiledWapitiOnnxModel.create({
  modelPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/header.onnx",
  metadataPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/header.metadata.json",
  featureVocabPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/header.features.tsv",
});

const lexicon = await HeaderLexicon.load();
const featureGenerator = new HeaderFeatureGenerator(lexicon);
const parser = new HeaderParserOnnx(model, featureGenerator);
const fields = await parser.parseText(`Real Money, Fake Models
Alice Smith
University of Somewhere
alice@example.edu
Abstract`);

console.log(fields.title);
console.log(fields.author);

const detailed = await parser.parseTextDetailed(`Real Money, Fake Models
Alice Smith
University of Somewhere
alice@example.edu
Abstract`);

console.log(detailed.spans);
console.log(detailed.tokens[0].confidence);
```

Run the compiled `segmentation` model from TypeScript:

```ts
import {
  CompiledWapitiOnnxModel,
  SegmentationFeatureGenerator,
  SegmentationLexicon,
  SegmentationParserOnnx,
} from "./dist/index.js";

const model = await CompiledWapitiOnnxModel.create({
  modelPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/segmentation.onnx",
  metadataPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/segmentation.metadata.json",
  featureVocabPath: "/home/aka/pdf-parse/grobid/typescript/models/onnx/segmentation.features.tsv",
});

const lexicon = await SegmentationLexicon.load();
const featureGenerator = new SegmentationFeatureGenerator(lexicon);
const parser = new SegmentationParserOnnx(model, featureGenerator);
const sections = await parser.parseText(layoutPreservedText);

console.log(sections.header);
console.log(sections.references);

const detailed = await parser.parseTextDetailed(layoutPreservedText);
console.log(detailed.spans[0]);
```

`HeaderParserOnnx`, `SegmentationParserOnnx`, and `ReferenceSegmenterOnnx` also expose detailed methods for modern pipelines:
- `parseDetailed(...)`
- `parseTextDetailed(...)`
- `parseLayoutDetailed(...)`
- `segmentDetailed(...)`
- `segmentTextDetailed(...)`

These return structured spans with:
- `tokenStart`, `tokenEnd`
- `confidence`, `source`
- `pageIndex`, `pageEndIndex`
- `blockIndex`, `lineIndex`, `columnIndex`
- `bbox`

That provenance is now enough to start replacing string-only cleanup with span/region-aware filtering in `extractor.ts`.

## Notes

This implementation is heuristic and local-only. It is designed to remove Java dependency and keep a stable TS interface for inference workflows.

The `mupdf` package is distributed under `AGPL-3.0-or-later` unless you obtain a commercial license from Artifex.

The `layout-regions` command is model-agnostic. It expects a YOLO-style ONNX detector output and uses MuPDF rasterization plus `onnxruntime-node` for inference.
