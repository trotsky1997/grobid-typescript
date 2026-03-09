import { ParsedFunding, StructuredSpan } from './types.js';
import { FundingFeatureGenerator } from './funding_features.js';
import { SequenceLabelingModel } from './sequence_runtime.js';

export class FundingParserOnnx {
  constructor(readonly model: SequenceLabelingModel, readonly featureGenerator: FundingFeatureGenerator) {}

  async parseTextDetailed(text: string): Promise<ParsedFunding> {
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    const labeled = await this.model.labelTokensDetailed(built.tokens, built.rawFeaturesByToken, built.featureColumnsByToken);
    const spans = collectFundingSpans(labeled);
    const by = (label: string) => spans.filter((span) => span.label === label).map((span) => span.text).filter(Boolean);
    return {
      raw: text,
      funders: by('<funderName>'),
      grantNumbers: by('<grantNumber>'),
      grantNames: by('<grantName>'),
      programNames: by('<programName>'),
      projectNames: by('<projectName>'),
      persons: by('<person>'),
      affiliations: by('<affiliation>'),
      institutions: by('<institution>'),
      infrastructures: by('<infrastructure>'),
      spans,
    };
  }
}

function collectFundingSpans(labeledTokens: Awaited<ReturnType<SequenceLabelingModel['labelTokensDetailed']>>): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let tokenStart = -1;
  let tokenEnd = -1;
  const parts: string[] = [];
  const scores: number[] = [];
  const flush = (): void => {
    if (!currentLabel || parts.length === 0) { currentLabel = null; tokenStart = -1; tokenEnd = -1; parts.length = 0; scores.length = 0; return; }
    spans.push({ label: currentLabel, text: parts.join(' ').replace(/\s+([,.;:!?])/g, '$1').replace(/\s+/g, ' ').trim(), tokenStart, tokenEnd, confidence: scores.length ? scores.reduce((a,b)=>a+b,0)/scores.length : 0, source: 'model' });
    currentLabel = null; tokenStart = -1; tokenEnd = -1; parts.length = 0; scores.length = 0;
  };
  for (const item of labeledTokens) {
    if (item.plainLabel === '<other>') { flush(); continue; }
    if (item.label.startsWith('I-') || (currentLabel && item.plainLabel !== currentLabel)) flush();
    if (!currentLabel) tokenStart = item.index;
    currentLabel = item.plainLabel;
    tokenEnd = item.index;
    parts.push(item.token);
    scores.push(item.confidence);
  }
  flush();
  return spans;
}
