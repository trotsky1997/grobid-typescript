import { ParsedCopyrightsLicense, ParsedPdfSections } from "./types.js";
import { xmlEscape } from "./tei_xml_utils.js";

export function renderHeaderPublicationStmt(
  parsed: ParsedPdfSections,
  opts: { includeStatementNotes?: boolean } = {},
): string {
  const idnoXml = renderHeaderIdentifiers(parsed);
  const dateXml = renderHeaderDates(parsed);
  const noteXml = renderHeaderNotes(parsed, opts);
  const copyrightXml = renderCopyrightsTei(parsed.copyright, parsed.copyrightsLicense);
  return `<publicationStmt><publisher/>${copyrightXml}${idnoXml}${dateXml}${noteXml}</publicationStmt>`;
}

export function renderCopyrightsTei(
  rawCopyright: string | undefined,
  parsed: ParsedCopyrightsLicense | undefined,
): string {
  if (parsed && (parsed.owner || parsed.license)) {
    const attrs = parsed.license
      ? ` resp=\"#license-classifier\"`
      : parsed.owner
        ? ` resp=\"#copyright-classifier\"`
        : "";
    const body = [
      parsed.owner ? `<p>${xmlEscape(parsed.owner)}</p>` : "",
      parsed.license ? `<licence>${xmlEscape(parsed.license)}</licence>` : "",
    ].join("");
    return `<availability${attrs}>${body}</availability>`;
  }
  return rawCopyright ? `<availability><p>${xmlEscape(rawCopyright)}</p></availability>` : "";
}

function renderHeaderIdentifiers(parsed: ParsedPdfSections): string {
  const ids: string[] = [];
  if (parsed.pubnum) {
    ids.push(`<idno>${xmlEscape(parsed.pubnum)}</idno>`);
  }
  return ids.join("");
}

function renderHeaderDates(parsed: ParsedPdfSections): string {
  const dates: string[] = [];
  if (parsed.publicationDate) {
    dates.push(
      `<date type="published"${
        parsed.normalizedPublicationDate?.year ? ` when="${formatDateWhen(parsed.normalizedPublicationDate)}"` : ""
      }>${xmlEscape(parsed.publicationDate)}</date>`,
    );
  }
  if (parsed.submissionDate) {
    dates.push(
      `<date type="submission"${
        parsed.normalizedSubmissionDate?.year ? ` when="${formatDateWhen(parsed.normalizedSubmissionDate)}"` : ""
      }>${xmlEscape(parsed.submissionDate)}</date>`,
    );
  }
  if (parsed.downloadDate) {
    dates.push(
      `<date type="download"${
        parsed.normalizedDownloadDate?.year ? ` when="${formatDateWhen(parsed.normalizedDownloadDate)}"` : ""
      }>${xmlEscape(parsed.downloadDate)}</date>`,
    );
  }
  if (parsed.serverDate) {
    dates.push(
      `<date type="server"${
        parsed.normalizedServerDate?.year ? ` when="${formatDateWhen(parsed.normalizedServerDate)}"` : ""
      }>${xmlEscape(parsed.serverDate)}</date>`,
    );
  }
  return dates.join("");
}

function renderHeaderNotes(
  parsed: ParsedPdfSections,
  opts: { includeStatementNotes?: boolean } = {},
): string {
  const notes: string[] = [];
  if (parsed.meeting) notes.push(`<meeting>${xmlEscape(parsed.meeting)}</meeting>`);
  if (parsed.group) notes.push(`<note type="group">${xmlEscape(parsed.group)}</note>`);
  if (parsed.submission) notes.push(`<note type="submission">${xmlEscape(parsed.submission)}</note>`);
  if (opts.includeStatementNotes !== false) {
    if (parsed.availability) notes.push(`<note type="availability">${xmlEscape(parsed.availability)}</note>`);
    if (parsed.conflict) notes.push(`<note type="conflict">${xmlEscape(parsed.conflict)}</note>`);
    if (parsed.contribution) notes.push(`<note type="contribution">${xmlEscape(parsed.contribution)}</note>`);
    if (parsed.fundingNote) notes.push(`<note type="funding">${xmlEscape(parsed.fundingNote)}</note>`);
  }
  return notes.join("");
}

export function formatDateWhen(value: { year?: number; month?: number; day?: number }): string {
  if (!value.year) return "";
  const month = value.month ? `-${String(value.month).padStart(2, "0")}` : "";
  const day = value.day ? `-${String(value.day).padStart(2, "0")}` : "";
  return `${value.year}${month}${day}`;
}
