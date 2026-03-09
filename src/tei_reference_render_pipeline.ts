import { ParsedAffiliation, ParsedCitation, ParsedPatentCitation } from "./types.js";
import { formatDateWhen, renderCitationDateText, selectRenderableCitationTitle } from "./citation_title_pipeline.js";
import { xmlEscape, xmlEscapeAttr } from "./tei_xml_utils.js";

export function renderReferenceEntryTei(
  citation: ParsedCitation,
  patent: ParsedPatentCitation | undefined,
  index: number,
  includeRaw: boolean,
): string {
  if (shouldRenderPatentTei(citation, patent)) {
    return renderPatentCitationTei(patent!, index, includeRaw);
  }
  return renderCitationTei(citation, index, includeRaw);
}

function renderCitationTei(citation: ParsedCitation, index: number, includeRaw: boolean): string {
  const renderedTitle = selectRenderableCitationTitle(citation);
  const authorXml = citation.authors.map((author) => `<author><persName>${xmlEscape(author)}</persName></author>`).join("");
  const editorXml = citation.editors.map((editor) => `<editor><persName>${xmlEscape(editor)}</persName></editor>`).join("");
  const opensMonogrDirectly = (!citation.booktitle && !citation.journal && !citation.series)
    || (!!citation.booktitle && !renderedTitle && !citation.journal && !citation.series);
  const analytic = opensMonogrDirectly
    ? ""
    : [
        authorXml,
        !citation.booktitle ? editorXml : "",
        renderedTitle ? `<title level="a" type="main">${xmlEscape(renderedTitle)}</title>` : "",
        citation.doi ? `<idno type="DOI">${xmlEscape(citation.doi)}</idno>` : "",
        citation.arxiv ? `<idno type="arXiv">${xmlEscape(citation.arxiv)}</idno>` : "",
        citation.pmid ? `<idno type="PMID">${xmlEscape(citation.pmid)}</idno>` : "",
        citation.pmcid ? `<idno type="PMC">${xmlEscape(citation.pmcid)}</idno>` : "",
        citation.pubnum ? `<idno>${xmlEscape(citation.pubnum)}</idno>` : "",
        citation.web ? `<ptr target="${xmlEscapeAttr(citation.web)}"/>` : "",
      ].join("");
  const monogrBody = [
    opensMonogrDirectly && renderedTitle ? `<title level="m" type="main">${xmlEscape(renderedTitle)}</title>` : "",
    citation.journal ? `<title level="j" type="main">${xmlEscape(citation.journal)}</title>` : "",
    citation.booktitle ? `<title level="m">${xmlEscape(citation.booktitle)}</title>` : "",
    citation.series ? `<title level="s">${xmlEscape(citation.series)}</title>` : "",
    citation.booktitle ? editorXml : "",
    citation.institution ? `<publisher>${xmlEscape(citation.institution)}</publisher>` : "",
  ].join("");
  const imprintBody = [
    citation.publisher ? `<publisher>${xmlEscape(citation.publisher)}</publisher>` : "",
    citation.location ? `<pubPlace>${xmlEscape(citation.location)}</pubPlace>` : "",
    citation.event ? `<meeting>${xmlEscape(citation.event)}</meeting>` : "",
    citation.publicationDate
      ? `<date${citation.normalizedDate?.year ? ` when="${formatDateWhen(citation.normalizedDate)}"` : ""}>${xmlEscape(renderCitationDateText(citation))}</date>`
      : "",
    citation.volume ? `<biblScope unit="volume">${xmlEscape(citation.volume)}</biblScope>` : "",
    citation.issue ? `<biblScope unit="issue">${xmlEscape(citation.issue)}</biblScope>` : "",
    renderCitationPageScope(citation.pages),
  ].join("");
  const monogr = monogrBody || imprintBody
    ? `<monogr>${monogrBody}${imprintBody ? `<imprint>${imprintBody}</imprint>` : "<imprint/>"}</monogr>`
    : "";
  const ids = [
    citation.issn ? `<idno type="ISSN">${xmlEscape(citation.issn)}</idno>` : "",
    citation.isbn ? `<idno type="ISBN">${xmlEscape(citation.isbn)}</idno>` : "",
    !analytic && citation.doi ? `<idno type="DOI">${xmlEscape(citation.doi)}</idno>` : "",
    !analytic && citation.arxiv ? `<idno type="arXiv">${xmlEscape(citation.arxiv)}</idno>` : "",
    !analytic && citation.pmid ? `<idno type="PMID">${xmlEscape(citation.pmid)}</idno>` : "",
    !analytic && citation.pmcid ? `<idno type="PMC">${xmlEscape(citation.pmcid)}</idno>` : "",
    !analytic && citation.pubnum ? `<idno>${xmlEscape(citation.pubnum)}</idno>` : "",
    !analytic && citation.web ? `<ptr target="${xmlEscapeAttr(citation.web)}"/>` : "",
  ].join("");
  const note = [
    citation.collaboration ? `<note type="collaboration">${xmlEscape(citation.collaboration)}</note>` : "",
    citation.note ? `<note>${xmlEscape(citation.note)}</note>` : "",
    includeRaw ? `<note type="raw_reference">${xmlEscape(citation.raw)}</note>` : "",
  ].join("");
  return `<biblStruct xml:id="b${index}" status="unknown">${analytic ? `<analytic>${analytic}</analytic>` : ""}${monogr}${ids}${note}</biblStruct>`;
}

function shouldRenderPatentTei(citation: ParsedCitation, patent: ParsedPatentCitation | undefined): boolean {
  if (!patent || (patent.normalizedPatents?.length ?? 0) === 0) {
    return false;
  }
  const plausiblePatentItems = (patent.normalizedPatents ?? []).filter((item) => {
    const raw = `${item.raw ?? ""} ${patent.raw ?? ""}`;
    const number = item.number ?? "";
    if (item.authority) {
      return true;
    }
    if (/\b(patent|application|publication|pct|wo|us|ep|jp|kr|cn|de|fr|gb)\b/i.test(raw)) {
      return true;
    }
    if (/^\d{8}$/.test(number) && /\baccessed\b/i.test(raw)) {
      return false;
    }
    if (/^\d{8}$/.test(number) && /https?:\/\/|www\./i.test(raw)) {
      return false;
    }
    return Boolean(item.kindCode && number.length >= 7);
  });
  if (plausiblePatentItems.length === 0) {
    return false;
  }
  const hasStructuredCitation =
    citation.authors.length > 0 ||
    citation.editors.length > 0 ||
    !!citation.title ||
    !!citation.journal ||
    !!citation.booktitle ||
    !!citation.doi;
  return !hasStructuredCitation;
}

function renderPatentCitationTei(
  patent: ParsedPatentCitation,
  index: number,
  includeRaw: boolean,
): string {
  const patents = (patent.normalizedPatents ?? [])
    .map((item) => {
      const idnos = [
        item.normalizedId ? `<idno type="patent">${xmlEscape(item.normalizedId)}</idno>` : "",
        item.authority ? `<orgName type="authority">${xmlEscape(item.authority)}</orgName>` : "",
        item.number ? `<biblScope unit="number">${xmlEscape(item.number)}</biblScope>` : "",
        item.kindCode ? `<biblScope unit="kindCode">${xmlEscape(item.kindCode)}</biblScope>` : "",
        item.documentType ? `<note type="documentType">${xmlEscape(item.documentType)}</note>` : "",
      ].join("");
      return `<monogr><title level="m" type="main">Patent citation</title><imprint/>${idnos}</monogr>`;
    })
    .join("");
  const npl = patent.npl.map((item) => `<note type="npl">${xmlEscape(item)}</note>`).join("");
  const raw = includeRaw ? `<note type="raw_reference">${xmlEscape(patent.raw)}</note>` : "";
  return `<biblStruct xml:id="b${index}" type="patent" status="unknown">${patents}${npl}${raw}</biblStruct>`;
}

function renderCitationPageScope(pages: string | undefined): string {
  if (!pages?.trim()) {
    return "";
  }
  const normalized = pages.replace(/\s+/g, " ").trim();
  const range = /^([A-Za-z0-9]+)\s*(?:--|–|-)\s*([A-Za-z0-9]+)$/.exec(normalized);
  if (range) {
    return `<biblScope unit="page" from="${xmlEscapeAttr(range[1])}" to="${xmlEscapeAttr(range[2])}" />`;
  }
  return `<biblScope unit="page">${xmlEscape(normalized)}</biblScope>`;
}
