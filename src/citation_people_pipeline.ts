import { NameParserOnnx, personsToAuthorStrings } from "./name_onnx.js";

export async function parseCitationPeople(parser: NameParserOnnx | undefined, texts: string[]): Promise<string[]> {
  if (texts.length === 0) return [];
  if (!parser) return texts;
  const parsed = await Promise.all(texts.map((text) => parser.parseText(text)));
  const names = parsed.flatMap((persons) => personsToAuthorStrings(persons)).filter(Boolean);
  return names.length > 0 ? dedupe(names) : texts;
}

function dedupe(values: string[]): string[] {
  return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)));
}
