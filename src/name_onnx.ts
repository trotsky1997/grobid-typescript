import { ModelTokenLabel, StructuredSpan } from "./types.js";
import { SequenceLabelingModel } from "./sequence_runtime.js";
import { startsEntity } from "./wapiti_runtime.js";
import { NameFeatureGenerator, NameParserFlavor } from "./name_features.js";

export interface ParsedPerson {
  title?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  suffix?: string;
  markers: string[];
  raw: string;
}

export interface NameParseResult {
  persons: ParsedPerson[];
  spans: StructuredSpan[];
  tokens: ModelTokenLabel[];
}

export class NameParserOnnx {
  readonly model: SequenceLabelingModel;
  readonly featureGenerator: NameFeatureGenerator;
  readonly flavor: NameParserFlavor;

  constructor(model: SequenceLabelingModel, featureGenerator: NameFeatureGenerator, flavor: NameParserFlavor) {
    this.model = model;
    this.featureGenerator = featureGenerator;
    this.flavor = flavor;
  }

  async parseTextDetailed(text: string): Promise<NameParseResult> {
    const built = await this.featureGenerator.buildConcreteFeatures(text, this.model.metadata);
    const labeledTokens = await this.model.labelTokensDetailed(built.tokens, built.rawFeaturesByToken);
    const spans = collectStructuredNameSpans(labeledTokens);
    return {
      persons: collectPersons(spans),
      spans,
      tokens: labeledTokens,
    };
  }

  async parseText(text: string): Promise<ParsedPerson[]> {
    const detailed = await this.parseTextDetailed(text);
    return detailed.persons;
  }
}

export function collectPersons(spans: StructuredSpan[]): ParsedPerson[] {
  const persons: ParsedPerson[] = [];
  let current = createEmptyPerson();

  const flush = (): void => {
    const normalized = normalizePerson(current);
    if (normalized) {
      persons.push(normalized);
    }
    current = createEmptyPerson();
  };

  for (const span of spans) {
    const label = normalizeFieldLabel(span.label);
    if (label === "other") {
      continue;
    }

    if (label === "marker") {
      if (currentHasName(current)) {
        current.markers.push(span.text);
        flush();
      } else {
        current.markers.push(span.text);
      }
      continue;
    }

    if ((label === "forename" || label === "surname" || label === "middlename") && currentHasLastName(current) && label !== "middlename") {
      flush();
    }

    switch (label) {
      case "title":
        current.title = joinPart(current.title, span.text);
        break;
      case "forename":
        current.firstName = joinPart(current.firstName, span.text);
        break;
      case "middlename":
        current.middleName = joinPart(current.middleName, span.text);
        break;
      case "surname":
        current.lastName = joinPart(current.lastName, span.text);
        break;
      case "suffix":
        current.suffix = joinPart(current.suffix, span.text);
        break;
      default:
        break;
    }
  }

  flush();
  return persons;
}

export function personsToAuthorStrings(persons: ParsedPerson[]): string[] {
  return persons
    .map((person) => {
      const parts = [person.title, person.firstName, person.middleName, person.lastName, person.suffix]
        .filter(Boolean)
        .map((part) => part!.trim());
      return parts.join(" ").replace(/\s+/g, " ").trim();
    })
    .filter(Boolean);
}

function collectStructuredNameSpans(labeledTokens: ModelTokenLabel[]): StructuredSpan[] {
  const spans: StructuredSpan[] = [];
  let currentLabel: string | null = null;
  let tokenStart = -1;
  let tokenEnd = -1;
  const parts: string[] = [];
  const scores: number[] = [];

  const flush = (): void => {
    if (!currentLabel || parts.length === 0) {
      currentLabel = null;
      tokenStart = -1;
      tokenEnd = -1;
      parts.length = 0;
      scores.length = 0;
      return;
    }
    spans.push({
      label: currentLabel,
      text: normalizeJoined(parts),
      tokenStart,
      tokenEnd,
      confidence: average(scores),
      source: "model",
    });
    currentLabel = null;
    tokenStart = -1;
    tokenEnd = -1;
    parts.length = 0;
    scores.length = 0;
  };

  for (const item of labeledTokens) {
    if (item.plainLabel === "<other>") {
      flush();
      continue;
    }
    if (startsEntity(item.label, currentLabel) || (currentLabel && item.plainLabel !== currentLabel)) {
      flush();
    }
    if (!currentLabel) {
      tokenStart = item.index;
    }
    currentLabel = item.plainLabel;
    tokenEnd = item.index;
    parts.push(item.token);
    scores.push(item.confidence);
  }

  flush();
  return spans;
}

function normalizeFieldLabel(label: string): string {
  return label.replace(/^<|>$/g, "");
}

function normalizeJoined(tokens: string[]): string {
  return tokens
    .join(" ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function createEmptyPerson(): ParsedPerson {
  return { markers: [], raw: "" };
}

function currentHasName(person: ParsedPerson): boolean {
  return Boolean(person.firstName || person.middleName || person.lastName || person.title || person.suffix);
}

function currentHasLastName(person: ParsedPerson): boolean {
  return Boolean(person.lastName);
}

function joinPart(left: string | undefined, right: string): string {
  return [left, right].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

function normalizePerson(person: ParsedPerson): ParsedPerson | null {
  const raw = personsToAuthorStrings([person])[0] ?? "";
  if (!raw) {
    return null;
  }
  return {
    ...person,
    markers: person.markers.slice(),
    raw,
  };
}
