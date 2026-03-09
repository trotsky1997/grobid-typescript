export function dehyphenizeInline(value: string): string {
  return value
    .replace(/([A-Za-z])-\s+([a-z])/g, "$1$2")
    .replace(/\u00ad/g, "");
}

export function trimTrailingIdentifierPunctuation(value: string): string {
  return value.replace(/[),.;:]+$/g, "");
}

export function xmlEscape(input: string): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function xmlEscapeAttr(value: string): string {
  return xmlEscape(value).replace(/"/g, "&quot;");
}
