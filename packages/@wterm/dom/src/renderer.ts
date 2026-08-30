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

export type CellReader = (col: number) => {
  char: number;
  fg: number;
  bg: number;
  flags: number;
  fgRgb?: number;
  bgRgb?: number;
};

/**
 * Paint one buffer line into a row element: run-length span coalescing,
 * cursor cell, box-drawing glyphs. Shared between the flat renderer and
 * the blocks renderer. Returns the full-width row background (CSS color
 * or "") so callers can apply their own row-bg caching strategy.
 */
export function paintRowContent(
  rowEl: HTMLDivElement,
  getCell: CellReader,
  lineLen: number,
  cursorCol: number,
  cols: number,
): string {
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

  for (let col = 0; col < cols; col++) {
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
      const cls = col === cursorCol ? "term-glyph term-cursor" : "term-glyph";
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
  flushRun(cols);

  rowEl.innerHTML = html;

  let bgCss = "";
  if (lineLen >= cols && cols > 0) {
    const lastCell = getCell(cols - 1);
    let bgIdx = lastCell.bg;
    let bgR = lastCell.bgRgb;
    if (lastCell.flags & FLAG_REVERSE) {
      bgIdx = lastCell.fg;
      bgR = lastCell.fgRgb;
      if (bgR === undefined && bgIdx === DEFAULT_COLOR) bgIdx = 7;
    }
    bgCss = cellBgCSS(bgIdx, bgR) || "";
  }
  return bgCss;
}

export class Renderer {
  private container: HTMLElement;
  private rows = 0;
  private cols = 0;

  /**
   * Height of one terminal row in CSS pixels; set by WTerm after probing.
   * Drives the fixed-screen scroll math (visible range, sub-row offset).
   */
  rowHeight = 17;

  // Fixed-screen model (like every native terminal emulator): the DOM holds
  // exactly rows+1 row divs that never move. Scrolling repaints their
  // contents in place from fresh core reads and applies a sub-row
  // translateY for pixel smoothness. The screen is therefore never blank
  // during fast scrolling — worst case is one frame of stale rows — and
  // history is never cached in the DOM, so ring-buffer trimming can't
  // strand stale content.
  private rowEls: HTMLDivElement[] = [];
  private prevCursorRow = -1;
  private prevCursorCol = -1;
  private prevContainerBg = "";
  private prevRowBg: string[] = [];
  private _prevTopRow = -1;
  private _prevSb = -1;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setup(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.container.innerHTML = "";
    this.rowEls = [];
    this.prevRowBg = [];
    this._prevTopRow = -1;
    this._prevSb = -1;

    const fragment = document.createDocumentFragment();
    // One extra row so a partially-scrolled row at the bottom edge of the
    // viewport is still covered while translateY shifts the screen.
    for (let r = 0; r < rows + 1; r++) {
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
    getCell: CellReader,
    lineLen: number,
    cursorCol: number,
    rowIndex: number,
  ): void {
    const bgCss = paintRowContent(rowEl, getCell, lineLen, cursorCol, this.cols);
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

  private _buildScrollbackInto(
    rowEl: HTMLDivElement,
    core: TerminalCore,
    sbOffset: number,
  ): void {
    rowEl.className = "term-row term-scrollback-row";
    const lineLen = core.getScrollbackLineLen(sbOffset);
    this._buildRowContent(
      rowEl,
      (col) => core.getScrollbackCell(sbOffset, col),
      lineLen,
      -1,
      -1,
    );
  }

  /**
   * Repaint the fixed screen for the given scroll position (pixels into
   * the virtual buffer of scrollback + grid rows). `scrollTopPx < 0`
   * means "pinned to the bottom" (the live grid).
   */
  render(core: TerminalCore, scrollTopPx = -1): void {
    const rows = core.getRows();
    const cols = core.getCols();

    let resized = false;
    if (rows !== this.rows || cols !== this.cols) {
      this.setup(cols, rows);
      resized = true;
    }

    const sb = core.getScrollbackCount();
    const rh = this.rowHeight || 17;
    const maxTopPx = sb * rh;
    const st =
      scrollTopPx >= 0 ? Math.min(scrollTopPx, maxTopPx) : maxTopPx;
    const topRow = Math.min(Math.floor(st / rh), sb);
    const rem = st - topRow * rh;
    this.container.style.transform =
      rem > 0.5 ? `translateY(${-rem}px)` : "";

    const cursor = core.getCursor();
    const cursorVisible = cursor.visible;
    const needsCursorUpdate =
      cursor.row !== this.prevCursorRow || cursor.col !== this.prevCursorCol;

    let anyDirty = false;
    for (let r = 0; r < rows; r++) {
      if (core.isDirtyRow(r)) {
        anyDirty = true;
        break;
      }
    }

    // Full repaint when the viewport moved or the buffer geometry changed.
    // With history visible, a dirty grid also forces it: new output shifts
    // the scrollback offsets under the fixed rows (and a saturated ring
    // shifts content even while the count stays constant).
    const repaintAll =
      resized ||
      topRow !== this._prevTopRow ||
      sb !== this._prevSb ||
      (topRow < sb && anyDirty);
    if (repaintAll) this.prevRowBg = [];

    for (let i = 0; i < this.rowEls.length; i++) {
      const rowEl = this.rowEls[i];
      const abs = topRow + i;

      if (abs < sb) {
        if (repaintAll) this._buildScrollbackInto(rowEl, core, sb - 1 - abs);
        continue;
      }

      const g = abs - sb;
      if (g >= rows) {
        // Below the live grid (only reachable mid-scroll with the +1 row).
        if (repaintAll) {
          rowEl.className = "term-row";
          rowEl.innerHTML = "";
          rowEl.style.background = "";
          rowEl.style.boxShadow = "";
        }
        continue;
      }

      const isDirty = repaintAll || core.isDirtyRow(g);
      const hadCursor = g === this.prevCursorRow && needsCursorUpdate;
      const hasCursor = g === cursor.row;
      if (isDirty || hadCursor || (hasCursor && needsCursorUpdate)) {
        if (rowEl.className !== "term-row") rowEl.className = "term-row";
        const cCol = hasCursor && cursorVisible ? cursor.col : -1;
        this._buildRowContent(
          rowEl,
          (col) => core.getCell(g, col),
          this.cols,
          cCol,
          // Row-bg caching is only coherent in the stable 1:1 mapping.
          repaintAll ? -1 : g,
        );
      }
    }

    this.prevCursorRow = cursor.row;
    this.prevCursorCol = cursor.col;
    this._prevTopRow = topRow;
    this._prevSb = sb;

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
