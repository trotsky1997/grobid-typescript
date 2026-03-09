import { YoloLayoutDetector } from "./layout_detector.js";
import {
  createAffiliationParser,
  createCitationParser,
  createDateParser,
  createFigureParser,
  createFulltextParser,
  createFundingParser,
  createGruClassifier,
  createHeaderParser,
  createLayoutDetector,
  createNameCitationParser,
  createNameHeaderParser,
  createPatentCitationParser,
  createReferenceSegmenter,
  createSegmentationParser,
  createTableParser,
} from "./parser_factory_pipeline.js";
import { AffiliationAddressParserOnnx } from "./affiliation_onnx.js";
import { CitationParserOnnx } from "./citation_onnx.js";
import { DateParserOnnx } from "./date_onnx.js";
import { FigureParserOnnx } from "./figure_onnx.js";
import { FulltextParserOnnx } from "./fulltext_onnx.js";
import { FundingParserOnnx } from "./funding_onnx.js";
import { HeaderParserOnnx } from "./header_onnx.js";
import { NameParserOnnx } from "./name_onnx.js";
import { PatentCitationParserOnnx } from "./patent_citation_onnx.js";
import { ReferenceSegmenterOnnx } from "./reference_segmenter_onnx.js";
import { SegmentationParserOnnx } from "./segmentation_onnx.js";
import { GruTextClassifierOnnx } from "./text_classifier_onnx.js";

export interface ParserRegistryOptions {
  modelDirPromise: Promise<string | null>;
  layoutDetector?: YoloLayoutDetector | null;
}

export class ParserRegistry {
  private readonly modelDirPromise: Promise<string | null>;
  private headerParserPromise?: Promise<HeaderParserOnnx | null>;
  private segmentationParserPromise?: Promise<SegmentationParserOnnx | null>;
  private nameHeaderParserPromise?: Promise<NameParserOnnx | null>;
  private affiliationParserPromise?: Promise<AffiliationAddressParserOnnx | null>;
  private nameCitationParserPromise?: Promise<NameParserOnnx | null>;
  private dateParserPromise?: Promise<DateParserOnnx | null>;
  private citationParserPromise?: Promise<CitationParserOnnx | null>;
  private patentCitationParserPromise?: Promise<PatentCitationParserOnnx | null>;
  private figureParserPromise?: Promise<FigureParserOnnx | null>;
  private fulltextParserPromise?: Promise<FulltextParserOnnx | null>;
  private fundingParserPromise?: Promise<FundingParserOnnx | null>;
  private copyrightClassifierPromise?: Promise<GruTextClassifierOnnx | null>;
  private licenseClassifierPromise?: Promise<GruTextClassifierOnnx | null>;
  private referenceSegmenterPromise?: Promise<ReferenceSegmenterOnnx | null>;
  private tableParserPromise?: Promise<FigureParserOnnx | null>;
  private layoutDetectorPromise?: Promise<YoloLayoutDetector | null>;

  constructor(options: ParserRegistryOptions) {
    this.modelDirPromise = options.modelDirPromise;
    if (options.layoutDetector !== undefined) {
      this.layoutDetectorPromise = Promise.resolve(options.layoutDetector);
    }
  }

  async getHeaderParser(): Promise<HeaderParserOnnx | null> {
    if (!this.headerParserPromise) {
      this.headerParserPromise = this.modelDirPromise.then((baseDir) => createHeaderParser(baseDir));
    }
    return this.headerParserPromise;
  }

  async getSegmentationParser(): Promise<SegmentationParserOnnx | null> {
    if (!this.segmentationParserPromise) {
      this.segmentationParserPromise = this.modelDirPromise.then((baseDir) => createSegmentationParser(baseDir));
    }
    return this.segmentationParserPromise;
  }

  async getNameHeaderParser(): Promise<NameParserOnnx | null> {
    if (!this.nameHeaderParserPromise) {
      this.nameHeaderParserPromise = this.modelDirPromise.then((baseDir) => createNameHeaderParser(baseDir));
    }
    return this.nameHeaderParserPromise;
  }

  async getAffiliationParser(): Promise<AffiliationAddressParserOnnx | null> {
    if (!this.affiliationParserPromise) {
      this.affiliationParserPromise = this.modelDirPromise.then((baseDir) => createAffiliationParser(baseDir));
    }
    return this.affiliationParserPromise;
  }

  async getNameCitationParser(): Promise<NameParserOnnx | null> {
    if (!this.nameCitationParserPromise) {
      this.nameCitationParserPromise = this.modelDirPromise.then((baseDir) => createNameCitationParser(baseDir));
    }
    return this.nameCitationParserPromise;
  }

  async getDateParser(): Promise<DateParserOnnx | null> {
    if (!this.dateParserPromise) {
      this.dateParserPromise = this.modelDirPromise.then((baseDir) => createDateParser(baseDir));
    }
    return this.dateParserPromise;
  }

  async getCitationParser(): Promise<CitationParserOnnx | null> {
    if (!this.citationParserPromise) {
      this.citationParserPromise = Promise.all([
        this.modelDirPromise,
        this.getNameCitationParser(),
        this.getDateParser(),
      ]).then(([baseDir, nameCitationParser, dateParser]) =>
        createCitationParser(baseDir, { nameCitationParser, dateParser }),
      );
    }
    return this.citationParserPromise;
  }

  async getPatentCitationParser(): Promise<PatentCitationParserOnnx | null> {
    if (!this.patentCitationParserPromise) {
      this.patentCitationParserPromise = this.modelDirPromise.then((baseDir) => createPatentCitationParser(baseDir));
    }
    return this.patentCitationParserPromise;
  }

  async getFigureParser(): Promise<FigureParserOnnx | null> {
    if (!this.figureParserPromise) {
      this.figureParserPromise = this.modelDirPromise.then((baseDir) => createFigureParser(baseDir));
    }
    return this.figureParserPromise;
  }

  async getFulltextParser(): Promise<FulltextParserOnnx | null> {
    if (!this.fulltextParserPromise) {
      this.fulltextParserPromise = this.modelDirPromise.then((baseDir) => createFulltextParser(baseDir));
    }
    return this.fulltextParserPromise;
  }

  async getFundingParser(): Promise<FundingParserOnnx | null> {
    if (!this.fundingParserPromise) {
      this.fundingParserPromise = this.modelDirPromise.then((baseDir) => createFundingParser(baseDir));
    }
    return this.fundingParserPromise;
  }

  async getCopyrightClassifier(): Promise<GruTextClassifierOnnx | null> {
    if (!this.copyrightClassifierPromise) {
      this.copyrightClassifierPromise = this.modelDirPromise.then((baseDir) => createGruClassifier(baseDir, "copyright_gru"));
    }
    return this.copyrightClassifierPromise;
  }

  async getLicenseClassifier(): Promise<GruTextClassifierOnnx | null> {
    if (!this.licenseClassifierPromise) {
      this.licenseClassifierPromise = this.modelDirPromise.then((baseDir) => createGruClassifier(baseDir, "license_gru"));
    }
    return this.licenseClassifierPromise;
  }

  async getReferenceSegmenter(): Promise<ReferenceSegmenterOnnx | null> {
    if (!this.referenceSegmenterPromise) {
      this.referenceSegmenterPromise = this.modelDirPromise.then((baseDir) => createReferenceSegmenter(baseDir));
    }
    return this.referenceSegmenterPromise;
  }

  async getTableParser(): Promise<FigureParserOnnx | null> {
    if (!this.tableParserPromise) {
      this.tableParserPromise = this.modelDirPromise.then((baseDir) => createTableParser(baseDir));
    }
    return this.tableParserPromise;
  }

  async getLayoutDetector(): Promise<YoloLayoutDetector | null> {
    if (!this.layoutDetectorPromise) {
      this.layoutDetectorPromise = createLayoutDetector();
    }
    return this.layoutDetectorPromise;
  }
}

