import { BoundingBox, SequenceItemOrigin, StructuredSpan } from "./types.js";

export function buildSpanProvenance(
  origins: SequenceItemOrigin[] | undefined,
  startIndex: number,
  endIndex: number,
): Partial<StructuredSpan> {
  if (!origins || startIndex < 0 || endIndex < startIndex) {
    return {};
  }

  const start = origins[startIndex];
  const end = origins[endIndex];
  if (!start && !end) {
    return {};
  }

  const slice = origins.slice(startIndex, endIndex + 1);
  const samePage = allEqual(slice.map((origin) => origin?.pageIndex));

  return {
    pageIndex: start?.pageIndex ?? end?.pageIndex,
    pageEndIndex: end?.pageIndex ?? start?.pageIndex,
    blockIndex: start?.blockIndex ?? end?.blockIndex,
    blockEndIndex: end?.blockIndex ?? start?.blockIndex,
    lineIndex: start?.lineIndex ?? end?.lineIndex,
    lineEndIndex: end?.lineIndex ?? start?.lineIndex,
    columnIndex: start?.columnIndex ?? end?.columnIndex,
    columnEndIndex: end?.columnIndex ?? start?.columnIndex,
    bbox: samePage ? unionBboxes(slice.map((origin) => origin?.bbox)) : start?.bbox ?? end?.bbox,
  };
}

export function compareStructuredSpans(a: StructuredSpan, b: StructuredSpan): number {
  return (
    compareOptionalNumber(a.pageIndex, b.pageIndex) ||
    compareOptionalNumber(a.columnIndex, b.columnIndex) ||
    compareOptionalNumber(a.lineIndex, b.lineIndex) ||
    a.tokenStart - b.tokenStart
  );
}

function compareOptionalNumber(left: number | undefined, right: number | undefined): number {
  if (left === undefined && right === undefined) {
    return 0;
  }
  if (left === undefined) {
    return 1;
  }
  if (right === undefined) {
    return -1;
  }
  return left - right;
}

function allEqual(values: Array<number | undefined>): boolean {
  const defined = values.filter((value): value is number => value !== undefined);
  if (defined.length <= 1) {
    return true;
  }
  return defined.every((value) => value === defined[0]);
}

function unionBboxes(boxes: Array<BoundingBox | undefined>): BoundingBox | undefined {
  const defined = boxes.filter((box): box is BoundingBox => Boolean(box));
  if (defined.length === 0) {
    return undefined;
  }

  const x0 = Math.min(...defined.map((box) => box.x));
  const y0 = Math.min(...defined.map((box) => box.y));
  const x1 = Math.max(...defined.map((box) => box.x + box.width));
  const y1 = Math.max(...defined.map((box) => box.y + box.height));

  return {
    x: x0,
    y: y0,
    width: Math.max(x1 - x0, 0),
    height: Math.max(y1 - y0, 0),
  };
}
