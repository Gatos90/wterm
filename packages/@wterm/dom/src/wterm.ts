import { WasmBridge, type TerminalCore } from "@wterm/core";
import { Renderer } from "./renderer.js";
import { BlocksRenderer } from "./blocksRenderer.js";
import type { BlocksOptions } from "./blocks.js";
import { InputHandler } from "./input.js";
import { DebugAdapter } from "./debug.js";

export interface WTermOptions {
  cols?: number;
  rows?: number;
  /**
   * A pre-constructed terminal core. When provided, `wasmUrl` is ignored and
   * this core is used directly instead of loading the built-in Zig WASM binary.
   */
  core?: TerminalCore;
  wasmUrl?: string;
  autoResize?: boolean;
  cursorBlink?: boolean;
  debug?: boolean;
  /**
   * Blocks mode: marker-delimited buffer regions render as real HTML block
   * containers wrapping their own row divs; uncovered lines render as bare
   * rows (the live tail). Alt-screen always falls back to the flat path.
   */
  blocks?: BlocksOptions;
  onData?: (data: string) => void;
  onTitle?: (title: string) => void;
  onResize?: (cols: number, rows: number) => void;
}

export class WTerm {
  element: HTMLElement;
  cols: number;
  rows: number;
  bridge: TerminalCore | null = null;
  autoResize: boolean;
  debug: DebugAdapter | null = null;

  private _coreOption: TerminalCore | undefined;
  private wasmUrl: string | undefined;
  private _debugEnabled: boolean;
  private renderer: Renderer | null = null;
  private _blocksOpts: BlocksOptions | null = null;
  private _blocksRenderer: BlocksRenderer | null = null;
  private _blocksActive = false;
  private input: InputHandler | null = null;
  private rafId: number | null = null;
  private _renderTimer: ReturnType<typeof setTimeout> | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private _destroyed = false;
  private _shouldScrollToBottom = false;
  private _rowHeight = 0;
  private _onClickFocus: () => void;
  private _onScroll: () => void;
  private _onWheel: (e: WheelEvent) => void;
  private _scrollbarEl: HTMLDivElement | null = null;
  private _scrollSpacer: HTMLDivElement | null = null;
  private _scrollSpacerH = -1;
  private _pinnedToBottom = true;
  private _suppressUnpin = false;

  onData: ((data: string) => void) | null;
  onTitle: ((title: string) => void) | null;
  onResize: ((cols: number, rows: number) => void) | null;

  private _container: HTMLDivElement;

  constructor(element: HTMLElement, options: WTermOptions = {}) {
    this.element = element;
    this._coreOption = options.core;
    this.wasmUrl = options.wasmUrl;
    this.cols = options.cols || 80;
    this.rows = options.rows || 24;
    this.autoResize = options.autoResize !== false;
    this._debugEnabled = options.debug ?? false;

    this.onData = options.onData || null;
    this.onTitle = options.onTitle || null;
    this.onResize = options.onResize || null;
    this._blocksOpts = options.blocks ?? null;

    this._container = document.createElement("div");
    this._container.className = "term-grid";
    this.element.appendChild(this._container);
    this.element.classList.add("wterm");
    if (options.cursorBlink) this.element.classList.add("cursor-blink");

    // Synthetic scrollbar: a slim strip whose native scrollbar represents
    // the virtual buffer height. The screen itself never scrolls; scroll
    // events repaint the fixed rows for the new position (like xterm's
    // viewport model), so fast scrolling can never reveal blank space.
    this._scrollbarEl = document.createElement("div");
    this._scrollbarEl.className = "term-scrollbar";
    this._scrollSpacer = document.createElement("div");
    this._scrollSpacer.className = "term-scrollbar-spacer";
    this._scrollbarEl.appendChild(this._scrollSpacer);
    this.element.appendChild(this._scrollbarEl);

    this._onClickFocus = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) this.input?.focus();
    };
    this.element.addEventListener("click", this._onClickFocus);

    this._onScroll = () => {
      if (this._suppressUnpin) {
        this._suppressUnpin = false;
        this._pinnedToBottom = true;
      } else {
        this._pinnedToBottom = this._isScrolledToBottom();
      }
      // Skip the render debounce timer: scroll repaints want the very
      // next frame for minimum visual latency.
      if (this.rafId == null) {
        this.rafId = requestAnimationFrame(() => {
          this.rafId = null;
          this._doRender();
        });
      }
    };
    this._onWheel = (e: WheelEvent) => {
      const el = this._scrollbarEl;
      if (!el || el.scrollHeight <= el.clientHeight) return;
      const rh = this._rowHeight || 17;
      const delta =
        e.deltaMode === 1
          ? e.deltaY * rh
          : e.deltaMode === 2
            ? e.deltaY * el.clientHeight
            : e.deltaY;
      const before = el.scrollTop;
      el.scrollTop = before + delta;
      if (el.scrollTop !== before || delta < 0) e.preventDefault();
    };
  }

  async init(): Promise<this> {
    try {
      if (this._coreOption) {
        this.bridge = this._coreOption;
      } else {
        this.bridge = await WasmBridge.load(this.wasmUrl);
      }
      if (this._destroyed) return this;
      this.bridge.init(this.cols, this.rows);

      if (this._debugEnabled) {
        this.debug = new DebugAdapter();
        this.debug.setBridge(this.bridge);
        (globalThis as Record<string, unknown>).__wterm = this;
      }

      this._setRowHeight();

      this.renderer = new Renderer(this._container);
      if (this._rowHeight > 0) this.renderer.rowHeight = this._rowHeight;
      this.renderer.setup(this.cols, this.rows);

      this._scrollbarEl?.addEventListener("scroll", this._onScroll, {
        passive: true,
      });
      this.element.addEventListener("wheel", this._onWheel, {
        passive: false,
      });

      this.input = new InputHandler(
        this.element,
        (data) => {
          this._scrollToBottom();
          if (this.onData) {
            this.onData(data);
          } else {
            this.write(data);
          }
        },
        () => this.bridge,
      );

      if (this.autoResize) {
        this._setupResizeObserver();
      } else {
        this._lockHeight();
      }

      this.input.focus();
      this._initialRender();
    } catch (err) {
      this.destroy();
      throw new Error(
        `wterm: failed to initialize: ${err instanceof Error ? err.message : err}`,
      );
    }

    return this;
  }

  /**
   * Virtual scroll position in pixels: 0..scrollbackCount*rowHeight.
   * Backed by the synthetic scrollbar strip; the screen itself never
   * scrolls — the renderer repaints the fixed rows for this position.
   */
  get scrollTop(): number {
    return this._scrollbarEl?.scrollTop ?? 0;
  }

  set scrollTop(px: number) {
    if (this._scrollbarEl) this._scrollbarEl.scrollTop = px;
  }

  /** Total virtual content height (scrollback + one viewport). */
  get scrollHeight(): number {
    return this._scrollbarEl?.scrollHeight ?? 0;
  }

  /** Height of the visible viewport in pixels. */
  get viewportHeight(): number {
    return this._scrollbarEl?.clientHeight ?? 0;
  }

  private _maxScrollTop(): number {
    const el = this._scrollbarEl;
    if (!el) return 0;
    return Math.max(0, el.scrollHeight - el.clientHeight);
  }

  private _isScrolledToBottom(): boolean {
    const el = this._scrollbarEl;
    if (!el) return true;
    return this._maxScrollTop() - el.scrollTop < 5;
  }

  private _scrollToBottom(): void {
    const el = this._scrollbarEl;
    if (!el) return;
    const target = this._maxScrollTop();
    if (el.scrollTop !== target) {
      // The scroll event this assignment fires must not unpin: by the time
      // it dispatches, new output may have grown the scrollbar again, making
      // the position read as "not at bottom" (the unpin race).
      this._suppressUnpin = true;
      el.scrollTop = target;
    }
  }

  /** Keep the synthetic scrollbar's virtual height in sync with history. */
  private _syncScrollbar(blocksActive: boolean): void {
    if (!this._scrollbarEl || !this.bridge) return;
    const clientH = this._scrollbarEl.clientHeight;
    let h: number;
    if (blocksActive && this._blocksRenderer) {
      const layout = this._blocksRenderer.layout(this.bridge);
      h = Math.max(layout.virtualHeight, clientH);
    } else {
      const rh = this._rowHeight || 17;
      const sb = this.bridge.getScrollbackCount();
      h = sb * rh + clientH;
    }
    if (this._scrollSpacer && h !== this._scrollSpacerH) {
      this._scrollSpacer.style.height = `${h}px`;
      this._scrollSpacerH = h;
    }
  }

  /**
   * Virtual pixel position of a buffer line's top edge. Accounts for
   * block chrome when blocks mode is active; plain `line × rowHeight`
   * otherwise.
   */
  lineToPx(line: number): number {
    if (this._blocksActive && this._blocksRenderer && this.bridge) {
      return this._blocksRenderer.lineToPx(this.bridge, line);
    }
    return line * (this._rowHeight || 17);
  }

  /**
   * Enable, replace, or disable blocks mode at runtime. The next render
   * rebuilds the grid DOM for the new mode.
   */
  setBlocks(opts: BlocksOptions | null): void {
    this._blocksOpts = opts;
    if (opts && this._blocksRenderer) {
      this._blocksRenderer.setOptions(opts);
    }
    this._scheduleRender();
  }

  /**
   * Tell the renderer that block ranges or block UI state changed (entry
   * added/dismissed, widget resized, collapse toggled) so the layout table
   * is rebuilt. Keeps the view pinned if it was pinned.
   */
  setBlocksDirty(): void {
    if (!this._blocksRenderer) {
      this._scheduleRender();
      return;
    }
    this._blocksRenderer.invalidate();
    this._shouldScrollToBottom = this._pinnedToBottom;
    this._scheduleRender();
  }

  write(data: string | Uint8Array): void {
    if (!this.bridge) return;
    if (this.debug) this.debug.traceWrite(data);
    // Bottom-pinning is tracked as state by the scroll handler instead of
    // being derived from layout here — writes stay layout-read-free.
    this._shouldScrollToBottom = this._pinnedToBottom;
    if (typeof data === "string") {
      this.bridge.writeString(data);
    } else {
      this.bridge.writeRaw(data);
    }
    this._scheduleRender();
  }

  resize(cols: number, rows: number): void {
    if (!this.bridge) return;
    this._shouldScrollToBottom = this._pinnedToBottom;
    this.cols = cols;
    this.rows = rows;
    this.bridge.resize(cols, rows);
    if (this.renderer && this._rowHeight > 0) {
      this.renderer.rowHeight = this._rowHeight;
    }
    if (this._blocksRenderer && this._rowHeight > 0) {
      this._blocksRenderer.rowHeight = this._rowHeight;
    }
    if (this._blocksActive) {
      this._blocksRenderer?.invalidate();
    } else {
      this.renderer?.setup(cols, rows);
    }
    this._scheduleRender();
    if (this.onResize) this.onResize(cols, rows);
  }

  focus(): void {
    if (this.input) {
      this.input.focus();
    } else {
      this.element.focus();
    }
  }

  private _scheduleRender(): void {
    if (this._renderTimer != null) return;
    this._renderTimer = setTimeout(() => {
      this._renderTimer = null;
      if (this.rafId == null) {
        this.rafId = requestAnimationFrame(() => {
          this.rafId = null;
          this._doRender();
        });
      }
    }, 0);
  }

  private _initialRender(): void {
    this._doRender();
  }

  private _doRender(): void {
    if (!this.bridge || !this.renderer) return;

    let dirtyCount = 0;
    const t0 = this.debug ? performance.now() : 0;
    if (this.debug) {
      for (let r = 0; r < this.rows; r++) {
        if (this.bridge.isDirtyRow(r)) dirtyCount++;
      }
    }

    // Blocks mode renders through the segment layout; alt-screen apps
    // (vim, htop) always get the flat fixed-screen path.
    const blocksActive =
      this._blocksOpts !== null && !this.bridge.usingAltScreen();
    if (blocksActive && !this._blocksRenderer && this._blocksOpts) {
      this._blocksRenderer = new BlocksRenderer(
        this._container,
        this._blocksOpts,
      );
      this._blocksRenderer.rowHeight = this._rowHeight || 17;
    }
    if (blocksActive !== this._blocksActive) {
      this._blocksActive = blocksActive;
      this.element.classList.toggle("blocks-mode", blocksActive);
      if (blocksActive) {
        // Leaving the flat path: drop its fixed rows and its transform.
        this._container.innerHTML = "";
        this._container.style.transform = "";
        this._container.style.background = "";
        this._blocksRenderer?.invalidate();
      } else {
        // Back to flat: unmount all block containers, rebuild fixed rows.
        this._blocksRenderer?.releaseAll();
        this.renderer.setup(this.cols, this.rows);
      }
      this._shouldScrollToBottom = this._pinnedToBottom;
    }

    this._syncScrollbar(blocksActive);
    if (this._shouldScrollToBottom) {
      this._shouldScrollToBottom = false;
      this._scrollToBottom();
      this._pinnedToBottom = true;
    }

    if (blocksActive && this._blocksRenderer) {
      this._blocksRenderer.render(
        this.bridge,
        this._pinnedToBottom ? -1 : this.scrollTop,
        this._scrollbarEl?.clientHeight ?? this.rows * (this._rowHeight || 17),
      );
    } else {
      this.renderer.render(
        this.bridge,
        this._pinnedToBottom ? -1 : this.scrollTop,
      );
    }

    if (this.debug) {
      this.debug.recordRender(performance.now() - t0, dirtyCount);
    }

    const hasScrollback = this.bridge.getScrollbackCount() > 0;
    this.element.classList.toggle("has-scrollback", hasScrollback);

    const title = this.bridge.getTitle();
    if (title !== null && this.onTitle) {
      this.onTitle(title);
    }

    const response = this.bridge.getResponse();
    if (response !== null && this.onData) {
      this.onData(response);
    }
  }

  private _lockHeight(): void {
    const rh = this._rowHeight || 17;
    const gridHeight = this.rows * rh;
    const cs = getComputedStyle(this.element);
    let extra =
      (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    if (cs.boxSizing === "border-box") {
      extra +=
        (parseFloat(cs.borderTopWidth) || 0) +
        (parseFloat(cs.borderBottomWidth) || 0);
    }
    this.element.style.height = `${gridHeight + extra}px`;
  }

  private _setRowHeight(): void {
    const probe = document.createElement("div");
    probe.className = "term-row";
    probe.style.visibility = "hidden";
    probe.style.position = "absolute";
    probe.textContent = "W";
    this._container.appendChild(probe);
    const h = probe.getBoundingClientRect().height;
    probe.remove();
    if (h > 0) {
      const rh = Math.ceil(h);
      this._rowHeight = rh;
      this.element.style.setProperty("--term-row-height", `${rh}px`);
    }
  }

  private _measureCharSize(): {
    charWidth: number;
    rowHeight: number;
  } | null {
    const row = document.createElement("div");
    row.className = "term-row";
    row.style.visibility = "hidden";
    row.style.position = "absolute";

    const probe = document.createElement("span");
    probe.textContent = "W";
    row.appendChild(probe);

    this._container.appendChild(row);
    const charWidth = probe.getBoundingClientRect().width;
    const rowHeight = row.getBoundingClientRect().height;
    row.remove();

    if (charWidth === 0 || rowHeight === 0) return null;
    this._rowHeight = rowHeight;
    return { charWidth, rowHeight };
  }

  private _setupResizeObserver(): void {
    const initial = this._measureCharSize();
    if (!initial) return;

    let { charWidth, rowHeight } = initial;

    this.resizeObserver = new ResizeObserver((entries) => {
      const measured = this._measureCharSize();
      if (measured) {
        charWidth = measured.charWidth;
        rowHeight = measured.rowHeight;
      }

      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        const newCols = Math.max(1, Math.floor(width / charWidth));
        const newRows = Math.max(1, Math.floor(height / rowHeight));
        if (newCols !== this.cols || newRows !== this.rows) {
          this.resize(newCols, newRows);
        }
      }
    });
    this.resizeObserver.observe(this.element);
  }

  destroy(): void {
    this._destroyed = true;
    this._blocksRenderer?.releaseAll();
    this._blocksRenderer = null;
    if (this._renderTimer != null) clearTimeout(this._renderTimer);
    if (this.rafId != null) cancelAnimationFrame(this.rafId);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.input) this.input.destroy();
    this.element.removeEventListener("click", this._onClickFocus);
    this.element.removeEventListener("wheel", this._onWheel);
    this._scrollbarEl?.removeEventListener("scroll", this._onScroll);
    this.element.innerHTML = "";
    if (
      this.debug &&
      (globalThis as Record<string, unknown>).__wterm === this
    ) {
      delete (globalThis as Record<string, unknown>).__wterm;
    }
    this.debug = null;
  }
}
