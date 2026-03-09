export type BoolFlag = "0" | "1";

export type PdfInput =
  | { path: string }
  | { buffer: Buffer; filename?: string };

export interface HeaderExtractionOptions {
  includeRawAffiliations?: BoolFlag;
  includeRawCopyrights?: BoolFlag;
  start?: number;
  end?: number;
  asBibtex?: boolean;
}

export interface FulltextExtractionOptions {
  includeRawCitations?: BoolFlag;
  includeRawAffiliations?: BoolFlag;
  includeRawCopyrights?: BoolFlag;
  segmentSentences?: BoolFlag;
  generateIDs?: BoolFlag;
  start?: number;
  end?: number;
  flavor?: string;
}

export interface ReferencesExtractionOptions {
  includeRawCitations?: BoolFlag;
  start?: number;
  end?: number;
}

export interface ExtractionResult {
  teiXml: string;
}

export interface ParsedPdfSections {
  title: string;
  authors: string[];
  structuredAuthors?: {
    raw: string;
    firstName?: string;
    middleName?: string;
    lastName?: string;
    title?: string;
    suffix?: string;
    markers: string[];
  }[];
  affiliations: string[];
  structuredAffiliations?: ParsedAffiliation[];
  publicationDate?: string;
  submissionDate?: string;
  downloadDate?: string;
  serverDate?: string;
  normalizedPublicationDate?: ParsedDate;
  normalizedSubmissionDate?: ParsedDate;
  normalizedDownloadDate?: ParsedDate;
  normalizedServerDate?: ParsedDate;
  pubnum?: string;
  keywords?: string[];
  keyword?: string;
  submission?: string;
  meeting?: string;
  group?: string;
  availability?: string;
  conflict?: string;
  contribution?: string;
  fundingNote?: string;
  copyright?: string;
  copyrightsLicense?: ParsedCopyrightsLicense;
  emails: string[];
  abstractText?: string;
  body: string;
  fulltextSpans?: StructuredSpan[];
  figures?: ParsedFigure[];
  tables?: ParsedFigure[];
  funding?: ParsedFunding[];
  references: string[];
  structuredReferences?: ParsedCitation[];
  patentCitations?: ParsedPatentCitation[];
  rawText: string;
}

export interface CompiledOnnxMetadata {
  labels: string[];
  templates: CompiledTemplate[];
  unary_feature_count: number;
  bigram_feature_raw: string;
  bigram_feature_key: string;
}

export interface CompiledTemplate {
  key: string;
  raw: string;
  order: number;
}

export interface OnnxScoringResult {
  emissions: number[][];
  transitions: number[][];
}

export interface ViterbiDecodeResult {
  labelIds: number[];
  labels: string[];
  score: number;
}

export interface TokenLabel {
  token: string;
  label: string;
  plainLabel: string;
}

export interface ModelTokenLabel extends TokenLabel {
  index: number;
  labelId: number;
  confidence: number;
  emissionScore: number;
}

export interface EncodedFeatureBatch {
  activeFeatureIds: number[][];
  activeFeatureMask: number[][];
}

export interface LabeledReferenceSegment {
  label: string | null;
  reference: string;
}

export interface LabeledSpan {
  label: string;
  text: string;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SequenceItemOrigin {
  pageIndex?: number;
  blockIndex?: number;
  lineIndex?: number;
  columnIndex?: number;
  bbox?: BoundingBox;
}

export interface StructuredSpan {
  label: string;
  text: string;
  tokenStart: number;
  tokenEnd: number;
  confidence: number;
  source: "model" | "heuristic";
  pageIndex?: number;
  pageEndIndex?: number;
  blockIndex?: number;
  blockEndIndex?: number;
  lineIndex?: number;
  lineEndIndex?: number;
  columnIndex?: number;
  columnEndIndex?: number;
  bbox?: BoundingBox;
}

export interface HeaderParseResult {
  fields: HeaderFieldMap;
  spans: StructuredSpan[];
  tokens: ModelTokenLabel[];
}

export interface SegmentationParseResult {
  sections: HeaderFieldMap;
  spans: StructuredSpan[];
  lines: ModelTokenLabel[];
}

export interface ReferenceSegmentParseResult {
  segments: LabeledReferenceSegment[];
  spans: StructuredSpan[];
  tokens: ModelTokenLabel[];
}

export interface FulltextParseResult {
  fields: HeaderFieldMap;
  spans: StructuredSpan[];
  tokens: ModelTokenLabel[];
}

export interface ParsedDate {
  raw: string;
  year?: number;
  month?: number;
  day?: number;
}

export interface ParsedCopyrightsLicense {
  owner?: string;
  ownerProb?: number;
  license?: string;
  licenseProb?: number;
}

export interface ParsedPatentCitation {
  raw: string;
  patents: string[];
  normalizedPatents?: ParsedPatentItem[];
  npl: string[];
  spans: StructuredSpan[];
}

export interface ParsedPatentItem {
  raw: string;
  authority?: string;
  number?: string;
  kindCode?: string;
  documentType?: "application" | "publication" | "patent";
  normalizedId?: string;
}

export interface ParsedCitation {
  raw: string;
  authors: string[];
  editors: string[];
  title?: string;
  journal?: string;
  booktitle?: string;
  series?: string;
  publisher?: string;
  institution?: string;
  location?: string;
  publicationDate?: string;
  normalizedDate?: ParsedDate;
  pages?: string;
  volume?: string;
  issue?: string;
  pubnum?: string;
  doi?: string;
  arxiv?: string;
  pmid?: string;
  pmcid?: string;
  isbn?: string;
  issn?: string;
  web?: string;
  event?: string;
  collaboration?: string;
  note?: string;
  spans: StructuredSpan[];
}

export interface ParsedAffiliation {
  raw: string;
  marker?: string;
  institutions: string[];
  departments: string[];
  laboratories: string[];
  addrLine?: string;
  postCode?: string;
  postBox?: string;
  region?: string;
  settlement?: string;
  country?: string;
  note?: string;
  spans: StructuredSpan[];
}

export interface ParsedFigure {
  kind: "figure" | "table";
  raw: string;
  label?: string;
  header?: string;
  caption?: string;
  content?: string;
  note?: string;
  spans: StructuredSpan[];
}

export interface ParsedFunding {
  raw: string;
  funders: string[];
  grantNumbers: string[];
  grantNames: string[];
  programNames: string[];
  projectNames: string[];
  persons: string[];
  affiliations: string[];
  institutions: string[];
  infrastructures: string[];
  spans: StructuredSpan[];
}

export type HeaderFieldMap = Record<string, string[]>;

export interface LayoutRegion {
  pageIndex: number;
  label: string;
  score: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageRaster {
  pageIndex: number;
  sourceWidth: number;
  sourceHeight: number;
  targetWidth: number;
  targetHeight: number;
  scale: number;
  padX: number;
  padY: number;
  tensor: Float32Array;
}
