import type { TerminalCore } from "@wterm/core";

const DEFAULT_COLOR = 256;
const FLAG_BOLD = 0x01;
const FLAG_DIM = 0x02;
const FLAG_ITALIC = 0x04;
const FLAG_UNDERLINE = 0x08;
const FLAG_REVERSE = 0x20;
const FLAG_INVISIBLE = 0x40;
const FLAG_STRIKETHROUGH = 0x80;

function rgbToCSS(packed: number): string {
  const r = (packed >> 16) & 0xff;
  const g = (packed >> 8) & 0xff;
  const b = packed & 0xff;
  return `rgb(${r},${g},${b})`;
}

function colorToCSS(index: number): string | null {
  if (index === DEFAULT_COLOR) return null;
  if (index < 16) return `var(--term-color-${index})`;
  if (index < 232) {
    const n = index - 16;
    const r = Math.floor(n / 36) * 51;
    const g = (Math.floor(n / 6) % 6) * 51;
    const b = (n % 6) * 51;
    return `rgb(${r},${g},${b})`;
  }
  const level = (index - 232) * 10 + 8;
  return `rgb(${level},${level},${level})`;
}

function cellFgCSS(fg: number, fgRgb: number | undefined): string | null {
  if (fgRgb !== undefined) return rgbToCSS(fgRgb);
  return colorToCSS(fg);
}

function cellBgCSS(bg: number, bgRgb: number | undefined): string | null {
  if (bgRgb !== undefined) return rgbToCSS(bgRgb);
  return colorToCSS(bg);
}

function buildCellStyle(
  fg: number,
  bg: number,
  flags: number,
  fgRgb?: number,
  bgRgb?: number,
): string {
  let fgIdx = fg,
    bgIdx = bg,
    fgR = fgRgb,
    bgR = bgRgb;

  if (flags & FLAG_REVERSE) {
    const tmpIdx = fgIdx;
    fgIdx = bgIdx;
    bgIdx = tmpIdx;
    const tmpR = fgR;
    fgR = bgR;
    bgR = tmpR;
    if (fgR === undefined && fgIdx === DEFAULT_COLOR) fgIdx = 0;
    if (bgR === undefined && bgIdx === DEFAULT_COLOR) bgIdx = 7;
  }

  const fgCSS = cellFgCSS(fgIdx, fgR);
  const bgCSS = cellBgCSS(bgIdx, bgR);

  let style = "";
  if (fgCSS) style += `color:${fgCSS};`;
  if (bgCSS) style += `background:${bgCSS};`;
  if (flags & FLAG_BOLD) style += "font-weight:bold;";
  if (flags & FLAG_DIM) style += "opacity:0.5;";
  if (flags & FLAG_ITALIC) style += "font-style:italic;";

  const decorations: string[] = [];
  if (flags & FLAG_UNDERLINE) decorations.push("underline");
  if (flags & FLAG_STRIKETHROUGH) decorations.push("line-through");
  if (decorations.length) style += `text-decoration:${decorations.join(" ")};`;

  if (flags & FLAG_INVISIBLE) style += "visibility:hidden;";
  return style;
}

function appendRun(parent: HTMLElement, text: string, style: string): void {
  const span = document.createElement("span");
  if (style) span.style.cssText = style;
  span.textContent = text;
  parent.appendChild(span);
}

function escapeHTML(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function resolveColors(
  fg: number,
  bg: number,
  flags: number,
  fgRgb?: number,
  bgRgb?: number,
): { fg: string; bg: string } {
  let fgIdx = fg,
    bgIdx = bg,
    fgR = fgRgb,
    bgR = bgRgb;

  if (flags & FLAG_REVERSE) {
    [fgIdx, bgIdx] = [bgIdx, fgIdx];
    [fgR, bgR] = [bgR, fgR];
    if (fgR === undefined && fgIdx === DEFAULT_COLOR) fgIdx = 0;
    if (bgR === undefined && bgIdx === DEFAULT_COLOR) bgIdx = 7;
  }
  return {
    fg: cellFgCSS(fgIdx, fgR) || "var(--term-fg)",
    bg: cellBgCSS(bgIdx, bgR) || "var(--term-bg)",
  };
}

function getBlockBackground(cp: number, fg: string, bg: string): string {
  switch (cp) {
    case 0x2580:
      return `linear-gradient(${fg} 50%,${bg} 50%)`;
    case 0x2581:
      return `linear-gradient(${bg} 87.5%,${fg} 87.5%)`;
    case 0x2582:
      return `linear-gradient(${bg} 75%,${fg} 75%)`;
    case 0x2583:
      return `linear-gradient(${bg} 62.5%,${fg} 62.5%)`;
    case 0x2584:
      return `linear-gradient(${bg} 50%,${fg} 50%)`;
    case 0x2585:
      return `linear-gradient(${bg} 37.5%,${fg} 37.5%)`;
    case 0x2586:
      return `linear-gradient(${bg} 25%,${fg} 25%)`;
    case 0x2587:
      return `linear-gradient(${bg} 12.5%,${fg} 12.5%)`;
    case 0x2588:
      return fg;
    case 0x2589:
      return `linear-gradient(to right,${fg} 87.5%,${bg} 87.5%)`;
    case 0x258a:
      return `linear-gradient(to right,${fg} 75%,${bg} 75%)`;
    case 0x258b:
      return `linear-gradient(to right,${fg} 62.5%,${bg} 62.5%)`;
    case 0x258c:
      return `linear-gradient(to right,${fg} 50%,${bg} 50%)`;
    case 0x258d:
      return `linear-gradient(to right,${fg} 37.5%,${bg} 37.5%)`;
    case 0x258e:
      return `linear-gradient(to right,${fg} 25%,${bg} 25%)`;
    case 0x258f:
      return `linear-gradient(to right,${fg} 12.5%,${bg} 12.5%)`;
    case 0x2590:
      return `linear-gradient(to right,${bg} 50%,${fg} 50%)`;
    case 0x2591:
      return `color-mix(in srgb,${fg} 25%,${bg})`;
    case 0x2592:
      return `color-mix(in srgb,${fg} 50%,${bg})`;
    case 0x2593:
      return `color-mix(in srgb,${fg} 75%,${bg})`;
    case 0x2594:
      return `linear-gradient(${fg} 12.5%,${bg} 12.5%)`;
    case 0x2595:
      return `linear-gradient(to right,${bg} 87.5%,${fg} 87.5%)`;
    default: {
      const QUADRANTS: Record<number, [boolean, boolean, boolean, boolean]> = {
        0x2596: [false, false, true, false],
        0x2597: [false, false, false, true],
        0x2598: [true, false, false, false],
        0x2599: [true, false, true, true],
        0x259a: [true, false, false, true],
        0x259b: [true, true, true, false],
        0x259c: [true, true, false, true],
        0x259d: [false, true, false, false],
        0x259e: [false, true, true, false],
        0x259f: [false, true, true, true],
      };
      const q = QUADRANTS[cp];
      if (!q) return fg;
      const [tl, tr, bl, br] = q;
      if (tl && tr && bl && br) return fg;
      const layers: string[] = [];
      const POS = ["0 0", "100% 0", "0 100%", "100% 100%"];
      q.forEach((filled, i) => {
        if (filled)
          layers.push(
            `linear-gradient(${fg},${fg}) ${POS[i]}/50% 50% no-repeat`,
          );
      });
      layers.push(bg);
      return layers.join(",");
    }
  }
}

/** Rows rendered above/below the visible scrollback range. */
const SCROLLBACK_OVERSCAN = 30;

export class Renderer {
  private container: HTMLElement;
  private rows = 0;
  private cols = 0;

  /**
   * Height of one terminal row in CSS pixels; set by WTerm after probing.
   * Drives the windowed-scrollback math (spacer heights, visible range).
   */
  rowHeight = 17;

  private rowEls: HTMLDivElement[] = [];
  private prevCursorRow = -1;
  private prevCursorCol = -1;
  private prevContainerBg = "";
  private prevRowBg: string[] = [];

  // Windowed scrollback: only the rows intersecting the scroll viewport
  // (± overscan) exist as DOM nodes, between two sizing spacers. Rows are
  // re-read from the core on every window rebuild, so ring-buffer eviction
  // can never leave stale content behind, and DOM size / layout cost stay
  // O(viewport) instead of O(history).
  private _spacerTop: HTMLDivElement | null = null;
  private _spacerBottom: HTMLDivElement | null = null;
  private _sbWindowEls: HTMLDivElement[] = [];
  private _sbFirst = 0;
  private _sbLast = 0;
  private _renderedScrollbackCount = 0;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setup(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.container.innerHTML = "";
    this.rowEls = [];
    this.prevRowBg = [];
    this._sbWindowEls = [];
    this._sbFirst = 0;
    this._sbLast = 0;
    this._renderedScrollbackCount = 0;

    const fragment = document.createDocumentFragment();
    this._spacerTop = document.createElement("div");
    this._spacerTop.className = "term-scrollback-spacer";
    this._spacerTop.style.contain = "strict";
    this._spacerBottom = document.createElement("div");
    this._spacerBottom.className = "term-scrollback-spacer";
    this._spacerBottom.style.contain = "strict";
    fragment.appendChild(this._spacerTop);
    fragment.appendChild(this._spacerBottom);
    for (let r = 0; r < rows; r++) {
      const rowEl = document.createElement("div");
      rowEl.className = "term-row";
      fragment.appendChild(rowEl);
      this.rowEls.push(rowEl);
    }
    this.container.appendChild(fragment);
    this.prevCursorRow = -1;
    this.prevCursorCol = -1;
  }

  private _buildRowContent(
    rowEl: HTMLDivElement,
    getCell: (col: number) => {
      char: number;
      fg: number;
      bg: number;
      flags: number;
      fgRgb?: number;
      bgRgb?: number;
    },
    lineLen: number,
    cursorCol: number,
    rowIndex: number,
  ): void {
    let html = "";
    let runStyle = "";
    let runText = "";
    let runStart = 0;

    const flushRun = (endCol: number) => {
      if (!runText) return;
      const escaped = escapeHTML(runText);

      if (cursorCol >= runStart && cursorCol < endCol) {
        const offset = cursorCol - runStart;
        const chars = [...runText];
        const before = chars.slice(0, offset).join("");
        const cursorChar = chars[offset] || " ";
        const after = chars.slice(offset + 1).join("");

        if (before) {
          html += runStyle
            ? `<span style="${runStyle}">${escapeHTML(before)}</span>`
            : `<span>${escapeHTML(before)}</span>`;
        }
        html += runStyle
          ? `<span class="term-cursor" style="${runStyle}">${escapeHTML(cursorChar)}</span>`
          : `<span class="term-cursor">${escapeHTML(cursorChar)}</span>`;
        if (after) {
          html += runStyle
            ? `<span style="${runStyle}">${escapeHTML(after)}</span>`
            : `<span>${escapeHTML(after)}</span>`;
        }
      } else {
        html += runStyle
          ? `<span style="${runStyle}">${escaped}</span>`
          : `<span>${escaped}</span>`;
      }
    };

    for (let col = 0; col < this.cols; col++) {
      const cell = getCell(col);
      const inBounds = col < lineLen;
      const cp = inBounds ? cell.char : 0;

      if (inBounds && cp >= 0x2580 && cp <= 0x259f) {
        flushRun(col);

        const colors = resolveColors(
          cell.fg,
          cell.bg,
          cell.flags,
          cell.fgRgb,
          cell.bgRgb,
        );
        const cls = col === cursorCol ? "term-block term-cursor" : "term-block";
        const bg = getBlockBackground(cp, colors.fg, colors.bg);
        const dim = cell.flags & FLAG_DIM ? "opacity:0.5;" : "";
        html += `<span class="${cls}" style="background:${bg};${dim}"></span>`;

        runStyle = "";
        runText = "";
        runStart = col + 1;
      } else {
        const ch = inBounds && cp >= 32 ? String.fromCodePoint(cp) : " ";
        const style = inBounds
          ? buildCellStyle(cell.fg, cell.bg, cell.flags, cell.fgRgb, cell.bgRgb)
          : "";

        if (style !== runStyle) {
          flushRun(col);
          runStyle = style;
          runText = ch;
          runStart = col;
        } else {
          runText += ch;
        }
      }
    }
    flushRun(this.cols);

    rowEl.innerHTML = html;

    let bgCss = "";
    if (lineLen >= this.cols && this.cols > 0) {
      const lastCell = getCell(this.cols - 1);
      let bgIdx = lastCell.bg;
      let bgR = lastCell.bgRgb;
      if (lastCell.flags & FLAG_REVERSE) {
        bgIdx = lastCell.fg;
        bgR = lastCell.fgRgb;
        if (bgR === undefined && bgIdx === DEFAULT_COLOR) bgIdx = 7;
      }
      bgCss = cellBgCSS(bgIdx, bgR) || "";
    }
    const boxShadow = bgCss ? `0 1px 0 ${bgCss}` : "";
    if (rowIndex >= 0) {
      if (bgCss !== (this.prevRowBg[rowIndex] ?? "")) {
        rowEl.style.background = bgCss;
        rowEl.style.boxShadow = boxShadow;
        this.prevRowBg[rowIndex] = bgCss;
      }
    } else {
      rowEl.style.background = bgCss;
      rowEl.style.boxShadow = boxShadow;
    }
  }

  private _buildScrollbackRowEl(
    core: TerminalCore,
    sbOffset: number,
  ): HTMLDivElement {
    const rowEl = document.createElement("div");
    rowEl.className = "term-row term-scrollback-row";
    const lineLen = core.getScrollbackLineLen(sbOffset);

    this._buildRowContent(
      rowEl,
      (col) => core.getScrollbackCell(sbOffset, col),
      lineLen,
      -1,
      -1,
    );
    return rowEl;
  }

  /**
   * Windowed scrollback sync. Renders only the scrollback rows that
   * intersect the scroll viewport (± overscan) between two spacer divs
   * that keep the scroll geometry (`scrollHeight`) correct. The window
   * is rebuilt from fresh core reads whenever the scrollback count, the
   * visible range, or the buffer contents changed — history is never
   * cached in the DOM, so ring-buffer trimming can't leave stale rows.
   */
  private syncScrollback(core: TerminalCore, contentDirty: boolean): void {
    const scrollbackCount = core.getScrollbackCount();
    const spacerTop = this._spacerTop;
    const spacerBottom = this._spacerBottom;
    if (!spacerTop || !spacerBottom) return;

    const scroller = this.container.parentElement ?? this.container;
    const rh = this.rowHeight || 17;
    const viewH = scroller.clientHeight || rh * this.rows;
    let first = Math.floor(scroller.scrollTop / rh) - SCROLLBACK_OVERSCAN;
    let last = Math.ceil((scroller.scrollTop + viewH) / rh) + SCROLLBACK_OVERSCAN;
    first = Math.max(0, Math.min(first, scrollbackCount));
    last = Math.max(first, Math.min(last, scrollbackCount));

    if (
      scrollbackCount === this._renderedScrollbackCount &&
      first === this._sbFirst &&
      last === this._sbLast &&
      !contentDirty
    ) {
      return;
    }

    for (const el of this._sbWindowEls) el.remove();
    this._sbWindowEls = [];

    const fragment = document.createDocumentFragment();
    for (let r = first; r < last; r++) {
      // Absolute row r (0 = oldest retained line) → core offset
      // (0 = newest scrollback line).
      const rowEl = this._buildScrollbackRowEl(core, scrollbackCount - 1 - r);
      fragment.appendChild(rowEl);
      this._sbWindowEls.push(rowEl);
    }
    this.container.insertBefore(fragment, spacerBottom);

    spacerTop.style.height = `${first * rh}px`;
    spacerBottom.style.height = `${(scrollbackCount - last) * rh}px`;

    this._sbFirst = first;
    this._sbLast = last;
    this._renderedScrollbackCount = scrollbackCount;
  }

  render(core: TerminalCore): void {
    const rows = core.getRows();
    const cols = core.getCols();

    let resized = false;
    if (rows !== this.rows || cols !== this.cols) {
      this.setup(cols, rows);
      resized = true;
    }

    // Any dirty grid row implies the buffer advanced, which shifts the
    // scrollback offsets under fixed absolute rows — the window must be
    // re-read even when the count itself is saturated at the ring cap.
    let contentDirty = resized;
    if (!contentDirty) {
      for (let r = 0; r < rows; r++) {
        if (core.isDirtyRow(r)) {
          contentDirty = true;
          break;
        }
      }
    }
    this.syncScrollback(core, contentDirty);

    const cursor = core.getCursor();
    const cursorVisible = cursor.visible;

    const needsCursorUpdate =
      cursor.row !== this.prevCursorRow || cursor.col !== this.prevCursorCol;

    for (let r = 0; r < this.rows; r++) {
      const isDirty = resized || core.isDirtyRow(r);
      const hadCursor = r === this.prevCursorRow && needsCursorUpdate;
      const hasCursor = r === cursor.row;

      if (isDirty || hadCursor || (hasCursor && needsCursorUpdate)) {
        const cCol = hasCursor && cursorVisible ? cursor.col : -1;
        this._buildRowContent(
          this.rowEls[r],
          (col) => core.getCell(r, col),
          this.cols,
          cCol,
          r,
        );
      }
    }

    this.prevCursorRow = cursor.row;
    this.prevCursorCol = cursor.col;

    const lastRowDirty = resized || core.isDirtyRow(this.rows - 1);
    if (lastRowDirty) {
      const bottomRight = core.getCell(this.rows - 1, this.cols - 1);
      let gridBgIdx = bottomRight.bg;
      let gridBgRgb = bottomRight.bgRgb;
      if (bottomRight.flags & FLAG_REVERSE) {
        gridBgIdx = bottomRight.fg;
        gridBgRgb = bottomRight.fgRgb;
        if (gridBgRgb === undefined && gridBgIdx === DEFAULT_COLOR)
          gridBgIdx = 7;
      }
      const containerBg = cellBgCSS(gridBgIdx, gridBgRgb) || "";
      if (containerBg !== this.prevContainerBg) {
        this.container.style.background = containerBg;
        this.prevContainerBg = containerBg;
      }
    }

    core.clearDirty();
  }
}
