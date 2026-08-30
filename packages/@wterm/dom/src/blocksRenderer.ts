import type { TerminalCore } from "@wterm/core";
import { paintRowContent, type CellReader } from "./renderer.js";
import {
  computeBlockLayout,
  firstVisibleSegment,
  type BlockLayout,
  type BlockRange,
  type BlocksOptions,
} from "./blocks.js";

interface BlockRec {
  root: HTMLDivElement;
  header: HTMLDivElement;
  rows: HTMLDivElement;
  body: HTMLDivElement;
  appliedClass: string;
  appliedTop: string;
  appliedHeight: string;
  appliedHeaderH: string;
  appliedRowsH: string;
}

interface RowRec {
  el: HTMLDivElement;
  /** What the element currently shows; repaint when it no longer matches. */
  paintedGen: number;
  paintedCursorCol: number;
}

const DEFAULT_COLOR = 256;
const FLAG_REVERSE = 0x20;

function rowHasContent(core: TerminalCore, row: number, cols: number): boolean {
  for (let col = 0; col < cols; col++) {
    const cell = core.getCell(row, col);
    if (cell.char > 32) return true;
    if (cell.bg !== DEFAULT_COLOR || cell.bgRgb !== undefined) return true;
    if (cell.flags & FLAG_REVERSE) return true;
  }
  return false;
}

/**
 * Blocks-mode renderer: the grid's children are real block containers
 * (`.term-block` keyed by block id, holding a header slot, the region's
 * own row divs, and a body slot) plus bare rows for uncovered lines — the
 * live tail. Everything is absolutely positioned from the layout table;
 * only the visible window is materialized, preserving the fixed-screen
 * model's bounded DOM and repaint-in-place scrolling.
 */
export class BlocksRenderer {
  private container: HTMLElement;
  private opts: BlocksOptions;
  rowHeight = 17;

  private rows = 0;
  private cols = 0;
  private blockEls = new Map<string, BlockRec>();
  private rowRecs = new Map<string, RowRec>();
  private rowPool: HTMLDivElement[] = [];

  /** Bumped whenever cached row content may be stale (write, resize, …). */
  private contentGen = 0;
  private _prevSb = -1;
  private _prevCursorAbs = -1;
  private _prevCursorCol = -1;
  private _gridContentRows = 1;

  private _frameLayout: BlockLayout | null = null;
  private _frameSb = 0;
  private _frameAnyDirty = false;

  private _lastVirtualHeight = 0;

  constructor(container: HTMLElement, opts: BlocksOptions) {
    this.container = container;
    this.opts = opts;
    this._applyChromeVars();
  }

  setOptions(opts: BlocksOptions): void {
    this.opts = opts;
    this._applyChromeVars();
    this.invalidate();
  }

  private _applyChromeVars(): void {
    const c = this.opts.chrome;
    this.container.style.setProperty("--wtb-pad-x", `${c.padXPx}px`);
    this.container.style.setProperty("--wtb-pad-top", `${c.padTopPx}px`);
    this.container.style.setProperty("--wtb-pad-bottom", `${c.padBottomPx}px`);
  }

  /** Force a full relayout + repaint on the next render. */
  invalidate(): void {
    this.contentGen++;
    this._frameLayout = null;
    this._prevSb = -1;
  }

  get virtualHeight(): number {
    return this._lastVirtualHeight;
  }

  /**
   * Compute (or reuse this frame's) layout. Called by WTerm before the
   * render to size the synthetic scrollbar, then reused by render().
   */
  layout(core: TerminalCore): BlockLayout {
    if (this._frameLayout) return this._frameLayout;

    const rows = core.getRows();
    const cols = core.getCols();
    if (rows !== this.rows || cols !== this.cols) {
      this.rows = rows;
      this.cols = cols;
      this.contentGen++;
      this._prevSb = -1;
    }

    const sb = core.getScrollbackCount();
    let anyDirty = false;
    for (let r = 0; r < rows; r++) {
      if (core.isDirtyRow(r)) {
        anyDirty = true;
        break;
      }
    }

    if (anyDirty || sb !== this._prevSb || this._gridContentRows > rows) {
      const cursor = core.getCursor();
      let last = Math.min(cursor.row, rows - 1);
      for (let r = rows - 1; r > last; r--) {
        if (rowHasContent(core, r, cols)) {
          last = r;
          break;
        }
      }
      this._gridContentRows = Math.max(1, Math.min(rows, last + 1));
    }
    // Any write may shift scrollback content under fixed line indices
    // (ring eviction keeps the count constant), so cached row content is
    // only trustworthy while the grid is clean — mirrors the flat
    // renderer's repaint-all rule.
    if (anyDirty || sb !== this._prevSb) this.contentGen++;

    const totalLines = sb + this._gridContentRows;
    const layout = computeBlockLayout(
      this.opts.provider(),
      totalLines,
      this.rowHeight,
      this.opts.chrome,
    );
    this._frameLayout = layout;
    this._frameSb = sb;
    this._frameAnyDirty = anyDirty;
    this._lastVirtualHeight = layout.virtualHeight;
    return layout;
  }

  /**
   * Virtual pixel position of a buffer line's top edge (for scroll-to-line
   * features). Lines hidden inside a block (preamble) map to the block top.
   * Called from app event handlers between frames — must not leave a
   * frame-layout cache behind for the next render to consume stale.
   */
  lineToPx(core: TerminalCore, line: number): number {
    const cachedFrame = this._frameLayout !== null;
    const layout = this.layout(core);
    if (!cachedFrame) this._frameLayout = null;
    for (const seg of layout.segments) {
      if (line < seg.startLine || line > seg.endLine) continue;
      if (seg.kind === "bare") {
        return seg.topPx + (line - seg.startLine) * (this.rowHeight || 17);
      }
      if (line < seg.renderStartLine || seg.renderRowCount === 0) {
        return seg.topPx;
      }
      return (
        seg.topPx +
        seg.rowsTopPx +
        (line - seg.renderStartLine) * (this.rowHeight || 17)
      );
    }
    return layout.virtualHeight;
  }

  /**
   * Repaint the visible window for the given virtual scroll position.
   * `scrollTopPx < 0` means "pinned to the bottom".
   */
  render(core: TerminalCore, scrollTopPx: number, viewportPx: number): void {
    // A zero-height viewport means the host is hidden (display:none — e.g. a
    // parked slot in a background workspace), not that the blocks are gone.
    // Rendering would find nothing "visible" and release every container,
    // leaving the terminal blank when the host is shown again. Keep the DOM
    // and let the next real-size render reconcile.
    if (viewportPx <= 0) {
      this._frameLayout = null;
      return;
    }
    const layout = this.layout(core);
    const sb = this._frameSb;
    const rh = this.rowHeight || 17;
    const chrome = this.opts.chrome;
    const maxTop = Math.max(0, layout.virtualHeight - viewportPx);
    const st =
      scrollTopPx >= 0 ? Math.min(Math.max(0, scrollTopPx), maxTop) : maxTop;
    const winBottom = st + viewportPx;

    const cursor = core.getCursor();
    const cursorAbs = cursor.visible ? sb + cursor.row : -1;
    const cursorMoved =
      cursorAbs !== this._prevCursorAbs || cursor.col !== this._prevCursorCol;

    const gen = this.contentGen;
    const desired: HTMLElement[] = [];
    const nextRowRecs = new Map<string, RowRec>();
    const visibleBlocks = new Set<string>();
    const desiredBlockRows = new Map<BlockRec, HTMLElement[]>();

    const paintRow = (
      key: string,
      absLine: number,
      topPx: number,
    ): HTMLDivElement => {
      let rec = this.rowRecs.get(key);
      if (!rec) {
        rec = {
          el: this.rowPool.pop() ?? this._createRow(),
          paintedGen: -1,
          paintedCursorCol: -1,
        };
      }
      this.rowRecs.delete(key);
      nextRowRecs.set(key, rec);

      const isGrid = absLine >= sb;
      const hasCursor = absLine === cursorAbs;
      const cCol = hasCursor ? cursor.col : -1;
      let needsPaint = rec.paintedGen !== gen;
      if (isGrid) {
        const g = absLine - sb;
        if (core.isDirtyRow(g)) needsPaint = true;
        if (cursorMoved && (hasCursor || rec.paintedCursorCol >= 0)) {
          needsPaint = true;
        }
      }

      if (needsPaint) {
        let reader: CellReader;
        let lineLen: number;
        let cls: string;
        if (isGrid) {
          const g = absLine - sb;
          reader = (col) => core.getCell(g, col);
          lineLen = this.cols;
          cls = "term-row";
        } else {
          const offset = sb - 1 - absLine;
          reader = (col) => core.getScrollbackCell(offset, col);
          lineLen = core.getScrollbackLineLen(offset);
          cls = "term-row term-scrollback-row";
        }
        if (rec.el.className !== cls) rec.el.className = cls;
        const bgCss = paintRowContent(rec.el, reader, lineLen, cCol, this.cols);
        rec.el.style.background = bgCss;
        rec.el.style.boxShadow = bgCss ? `0 1px 0 ${bgCss}` : "";
        rec.paintedGen = gen;
        rec.paintedCursorCol = cCol;
      }
      const topStr = `${topPx}px`;
      if (rec.el.style.top !== topStr) rec.el.style.top = topStr;
      // Buffer-line tag: lets app features (search highlighting) map
      // lines to row elements without knowing the container structure.
      const lineStr = String(absLine);
      if (rec.el.dataset.line !== lineStr) rec.el.dataset.line = lineStr;
      return rec.el;
    };

    const from = firstVisibleSegment(layout.segments, st);
    for (let si = from; si < layout.segments.length; si++) {
      const seg = layout.segments[si];
      if (seg.topPx >= winBottom) break;

      if (seg.kind === "block") {
        const range = seg.block as BlockRange;
        const rec = this._ensureBlockEl(range);
        visibleBlocks.add(range.id);

        const headerPx = range.headerPx ?? chrome.headerPx;
        this._applyBlockStyle(rec, range, seg.topPx - st, seg.heightPx, headerPx);

        const rowEls: HTMLElement[] = [];
        if (seg.renderRowCount > 0) {
          const rowsH =
            chrome.padTopPx + seg.renderRowCount * rh + chrome.padBottomPx;
          const rowsHStr = `${rowsH}px`;
          if (rec.appliedRowsH !== rowsHStr) {
            rec.rows.style.height = rowsHStr;
            rec.appliedRowsH = rowsHStr;
          }
          // First rendered row's virtual px position:
          const rowsAbsTop = seg.topPx + seg.rowsTopPx;
          const i0 = Math.max(0, Math.floor((st - rowsAbsTop) / rh));
          const i1 = Math.min(
            seg.renderRowCount - 1,
            Math.ceil((winBottom - rowsAbsTop) / rh),
          );
          for (let i = i0; i <= i1; i++) {
            const absLine = seg.renderStartLine + i;
            const el = paintRow(
              `b:${range.id}:${absLine}`,
              absLine,
              chrome.padTopPx + i * rh,
            );
            rowEls.push(el);
          }
        } else if (rec.appliedRowsH !== "0px") {
          rec.rows.style.height = "0px";
          rec.appliedRowsH = "0px";
        }
        desiredBlockRows.set(rec, rowEls);
        desired.push(rec.root);
      } else {
        const i0 = Math.max(0, Math.floor((st - seg.topPx) / rh));
        const i1 = Math.min(
          seg.renderRowCount - 1,
          Math.ceil((winBottom - seg.topPx) / rh),
        );
        for (let i = i0; i <= i1; i++) {
          const absLine = seg.startLine + i;
          const el = paintRow(`s:${absLine}`, absLine, seg.topPx + i * rh - st);
          desired.push(el);
        }
      }
    }

    // Release rows that fell out of the window.
    for (const rec of this.rowRecs.values()) {
      rec.el.remove();
      rec.el.style.background = "";
      rec.el.style.boxShadow = "";
      rec.paintedGen = -1;
      this.rowPool.push(rec.el);
    }
    this.rowRecs = nextRowRecs;

    // Release blocks that scrolled out.
    for (const [id, rec] of this.blockEls) {
      if (!visibleBlocks.has(id)) {
        rec.root.remove();
        this.blockEls.delete(id);
        this.opts.onBlockUnmount?.(id);
      }
    }

    this._reconcile(this.container, desired);
    for (const [rec, rowEls] of desiredBlockRows) {
      this._reconcile(rec.rows, rowEls);
    }

    this._prevSb = sb;
    this._prevCursorAbs = cursorAbs;
    this._prevCursorCol = cursor.col;
    this._frameLayout = null;
    core.clearDirty();
  }

  /** Unmount everything (mode switch, destroy). */
  releaseAll(): void {
    for (const [id, rec] of this.blockEls) {
      rec.root.remove();
      this.opts.onBlockUnmount?.(id);
    }
    this.blockEls.clear();
    for (const rec of this.rowRecs.values()) rec.el.remove();
    this.rowRecs.clear();
    this.rowPool.length = 0;
    this._frameLayout = null;
    this._prevSb = -1;
  }

  private _createRow(): HTMLDivElement {
    const el = document.createElement("div");
    el.className = "term-row";
    return el;
  }

  private _ensureBlockEl(range: BlockRange): BlockRec {
    let rec = this.blockEls.get(range.id);
    if (rec) return rec;
    const root = document.createElement("div");
    root.dataset.blockId = range.id;
    const header = document.createElement("div");
    header.className = "term-block-header";
    const rows = document.createElement("div");
    rows.className = "term-block-rows";
    const body = document.createElement("div");
    body.className = "term-block-body";
    root.append(header, rows, body);
    rec = {
      root,
      header,
      rows,
      body,
      appliedClass: "",
      appliedTop: "",
      appliedHeight: "",
      appliedHeaderH: "",
      appliedRowsH: "",
    };
    this.blockEls.set(range.id, rec);
    this.opts.onBlockMount?.(range.id, { root, header, body });
    return rec;
  }

  private _applyBlockStyle(
    rec: BlockRec,
    range: BlockRange,
    topPx: number,
    heightPx: number,
    headerPx: number,
  ): void {
    const cls = range.className ? `term-block ${range.className}` : "term-block";
    if (rec.appliedClass !== cls) {
      rec.root.className = cls;
      rec.appliedClass = cls;
    }
    const top = `${topPx}px`;
    if (rec.appliedTop !== top) {
      rec.root.style.top = top;
      rec.appliedTop = top;
    }
    const height = `${heightPx}px`;
    if (rec.appliedHeight !== height) {
      rec.root.style.height = height;
      rec.appliedHeight = height;
    }
    const headerH = `${headerPx}px`;
    if (rec.appliedHeaderH !== headerH) {
      rec.header.style.height = headerH;
      rec.appliedHeaderH = headerH;
    }
  }

  /**
   * Keyed child reconciliation with minimal moves: nodes already in
   * relative order stay put (so native selection survives repaint-only
   * frames); stale nodes are detached first.
   */
  private _reconcile(parent: HTMLElement, desired: HTMLElement[]): void {
    const desiredSet = new Set(desired);
    let child = parent.firstElementChild;
    while (child) {
      const next = child.nextElementSibling;
      if (!desiredSet.has(child as HTMLElement)) child.remove();
      child = next;
    }
    let cursor = parent.firstElementChild;
    for (const el of desired) {
      if (el === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        parent.insertBefore(el, cursor);
      }
    }
  }
}
