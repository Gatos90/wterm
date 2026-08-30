/**
 * Blocks mode: marker-delimited regions of the buffer render as real HTML
 * block containers (header slot + the region's own row divs) while
 * uncovered lines render as bare rows — the live tail.
 *
 * This module is the pure layout half: it turns block ranges plus buffer
 * geometry into a segment table with pixel offsets, replacing the flat
 * renderer's uniform `line × rowHeight` scroll math.
 */

export interface BlockRange {
  /** Stable identity; containers are keyed and recycled by this. */
  id: string;
  /** First buffer line covered (0 = oldest retained scrollback line). */
  startLine: number;
  /** Last buffer line covered, inclusive. */
  endLine: number;
  /**
   * Leading covered lines that are consumed but never rendered — the
   * shell's own prompt/command echo, which the app replaces with its
   * header content.
   */
  hiddenLeadingLines?: number;
  /**
   * Height of the app-managed body slot rendered below the rows
   * (widgets, pills). With `rowsHidden` it fully replaces the rows.
   */
  bodyPx?: number | null;
  /** Suppress the region's rows (a widget or collapse summary replaces them). */
  rowsHidden?: boolean;
  /** Dismissed: the whole region contributes nothing to the layout. */
  hidden?: boolean;
  /** Per-block header height override. */
  headerPx?: number;
  /** Extra classes for the container element (e.g. failure styling). */
  className?: string;
}

export interface BlocksChrome {
  /** Header slot height (header bar + prompt echo line). */
  headerPx: number;
  /** Body horizontal padding. */
  padXPx: number;
  padTopPx: number;
  padBottomPx: number;
  /** Vertical gap between segments. */
  gapPx: number;
  /** Container border width. */
  borderPx: number;
}

export interface BlockSlots {
  root: HTMLElement;
  header: HTMLElement;
  body: HTMLElement;
}

export interface BlocksOptions {
  /** Current block ranges in buffer-line space, sorted by startLine. */
  provider(): BlockRange[];
  chrome: BlocksChrome;
  /** The app portals React chrome/widgets into the slots. */
  onBlockMount?(id: string, slots: BlockSlots): void;
  onBlockUnmount?(id: string): void;
}

export interface Segment {
  kind: "block" | "bare";
  /** First buffer line covered. */
  startLine: number;
  /** Last buffer line covered, inclusive. */
  endLine: number;
  topPx: number;
  heightPx: number;
  block?: BlockRange;
  /** First line actually rendered (start + hiddenLeadingLines for blocks). */
  renderStartLine: number;
  /** Count of rendered rows (0 for bodyPx/hidden-body blocks). */
  renderRowCount: number;
  /** Offset of the first rendered row from the segment top. */
  rowsTopPx: number;
}

export interface BlockLayout {
  segments: Segment[];
  virtualHeight: number;
  totalLines: number;
}

/**
 * Build the segment table: alternating bare-line runs and block containers,
 * with prefix pixel offsets. Ranges must not overlap; malformed ranges are
 * clamped or dropped defensively. Hidden (dismissed) ranges consume their
 * lines but produce no segment.
 */
export function computeBlockLayout(
  ranges: readonly BlockRange[],
  totalLines: number,
  rowHeight: number,
  chrome: BlocksChrome,
): BlockLayout {
  const segments: Segment[] = [];
  const rh = rowHeight || 17;
  let line = 0;
  let top = 0;

  const pushBare = (start: number, end: number) => {
    if (end < start) return;
    if (segments.length > 0) top += chrome.gapPx;
    const n = end - start + 1;
    segments.push({
      kind: "bare",
      startLine: start,
      endLine: end,
      topPx: top,
      heightPx: n * rh,
      renderStartLine: start,
      renderRowCount: n,
      rowsTopPx: 0,
    });
    top += n * rh;
  };

  const sorted = [...ranges].sort((a, b) => a.startLine - b.startLine);

  for (const range of sorted) {
    if (totalLines <= 0) break;
    const start = Math.max(range.startLine, line);
    const end = Math.min(range.endLine, totalLines - 1);
    if (end < start) continue; // fully overlapped or out of bounds

    if (range.hidden) {
      // Dismissed: swallow the lines silently.
      if (start > line) pushBare(line, start - 1);
      line = end + 1;
      continue;
    }

    if (start > line) pushBare(line, start - 1);

    const headerPx = range.headerPx ?? chrome.headerPx;
    const skip = Math.max(0, range.hiddenLeadingLines ?? 0);
    const renderStart = Math.min(start + skip, end + 1);
    const nRendered = range.rowsHidden ? 0 : Math.max(0, end - renderStart + 1);

    const rowsPx =
      nRendered > 0
        ? chrome.padTopPx + nRendered * rh + chrome.padBottomPx
        : 0;
    const bodyPx = Math.max(0, range.bodyPx ?? 0);
    const heightPx = chrome.borderPx * 2 + headerPx + rowsPx + bodyPx;

    if (segments.length > 0) top += chrome.gapPx;
    segments.push({
      kind: "block",
      startLine: start,
      endLine: end,
      topPx: top,
      heightPx,
      block: range,
      renderStartLine: renderStart,
      renderRowCount: nRendered,
      rowsTopPx: chrome.borderPx + headerPx + chrome.padTopPx,
    });
    top += heightPx;
    line = end + 1;
  }

  if (line <= totalLines - 1) pushBare(line, totalLines - 1);

  return { segments, virtualHeight: top, totalLines };
}

/** Index of the first segment whose bottom edge is below `px` (binary search). */
export function firstVisibleSegment(segments: readonly Segment[], px: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  let ans = segments.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (seg.topPx + seg.heightPx > px) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}
