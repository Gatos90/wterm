import { describe, it, expect, beforeEach } from "vitest";
import {
  computeBlockLayout,
  firstVisibleSegment,
  type BlockRange,
  type BlocksChrome,
} from "../blocks.js";
import { BlocksRenderer } from "../blocksRenderer.js";
import type { CellData, CursorState, TerminalCore } from "@wterm/core";

const CHROME: BlocksChrome = {
  headerPx: 52,
  padXPx: 15,
  padTopPx: 8,
  padBottomPx: 10,
  gapPx: 14,
  borderPx: 1,
};
const RH = 20;

describe("computeBlockLayout", () => {
  it("uncovered lines form bare segments at rowHeight", () => {
    const layout = computeBlockLayout([], 5, RH, CHROME);
    expect(layout.segments).toHaveLength(1);
    expect(layout.segments[0]).toMatchObject({
      kind: "bare",
      startLine: 0,
      endLine: 4,
      topPx: 0,
      heightPx: 5 * RH,
    });
    expect(layout.virtualHeight).toBe(5 * RH);
  });

  it("a block adds header, borders, pads and a gap", () => {
    const ranges: BlockRange[] = [{ id: "a", startLine: 2, endLine: 4 }];
    const layout = computeBlockLayout(ranges, 8, RH, CHROME);
    // bare 0-1, block 2-4, bare 5-7
    expect(layout.segments.map((s) => s.kind)).toEqual([
      "bare",
      "block",
      "bare",
    ]);
    const block = layout.segments[1];
    const expectedBlockH =
      2 * CHROME.borderPx +
      CHROME.headerPx +
      CHROME.padTopPx +
      3 * RH +
      CHROME.padBottomPx;
    expect(block.topPx).toBe(2 * RH + CHROME.gapPx);
    expect(block.heightPx).toBe(expectedBlockH);
    const tail = layout.segments[2];
    expect(tail.topPx).toBe(block.topPx + expectedBlockH + CHROME.gapPx);
    expect(layout.virtualHeight).toBe(tail.topPx + 3 * RH);
  });

  it("hiddenLeadingLines are consumed but not rendered", () => {
    const ranges: BlockRange[] = [
      { id: "a", startLine: 0, endLine: 4, hiddenLeadingLines: 2 },
    ];
    const layout = computeBlockLayout(ranges, 5, RH, CHROME);
    const block = layout.segments[0];
    expect(block.renderStartLine).toBe(2);
    expect(block.renderRowCount).toBe(3);
    expect(block.heightPx).toBe(
      2 * CHROME.borderPx +
        CHROME.headerPx +
        CHROME.padTopPx +
        3 * RH +
        CHROME.padBottomPx,
    );
  });

  it("rowsHidden + bodyPx replaces rows with an app slot", () => {
    const ranges: BlockRange[] = [
      { id: "a", startLine: 0, endLine: 9, rowsHidden: true, bodyPx: 77 },
    ];
    const layout = computeBlockLayout(ranges, 12, RH, CHROME);
    const block = layout.segments[0];
    expect(block.renderRowCount).toBe(0);
    expect(block.heightPx).toBe(2 * CHROME.borderPx + CHROME.headerPx + 77);
    // lines 10-11 remain as the bare tail
    expect(layout.segments[1]).toMatchObject({ startLine: 10, endLine: 11 });
  });

  it("bodyPx without rowsHidden augments the rows (pill below output)", () => {
    const ranges: BlockRange[] = [
      { id: "a", startLine: 0, endLine: 4, bodyPx: 34 },
    ];
    const layout = computeBlockLayout(ranges, 6, RH, CHROME);
    const block = layout.segments[0];
    expect(block.renderRowCount).toBe(5);
    expect(block.heightPx).toBe(
      2 * CHROME.borderPx +
        CHROME.headerPx +
        CHROME.padTopPx +
        5 * RH +
        CHROME.padBottomPx +
        34,
    );
  });

  it("hidden (dismissed) ranges consume lines silently", () => {
    const ranges: BlockRange[] = [
      { id: "a", startLine: 1, endLine: 3, hidden: true },
    ];
    const layout = computeBlockLayout(ranges, 6, RH, CHROME);
    expect(layout.segments.map((s) => s.kind)).toEqual(["bare", "bare"]);
    expect(layout.segments[0]).toMatchObject({ startLine: 0, endLine: 0 });
    expect(layout.segments[1]).toMatchObject({ startLine: 4, endLine: 5 });
  });

  it("clamps out-of-bounds and overlapping ranges", () => {
    const ranges: BlockRange[] = [
      { id: "a", startLine: 0, endLine: 3 },
      { id: "b", startLine: 2, endLine: 5 }, // overlaps a
      { id: "c", startLine: 90, endLine: 99 }, // out of bounds
    ];
    const layout = computeBlockLayout(ranges, 8, RH, CHROME);
    const blocks = layout.segments.filter((s) => s.kind === "block");
    expect(blocks).toHaveLength(2);
    expect(blocks[0].block?.id).toBe("a");
    expect(blocks[1].block?.id).toBe("b");
    expect(blocks[1].startLine).toBe(4);
  });

  it("empty command output collapses the body", () => {
    const ranges: BlockRange[] = [
      { id: "a", startLine: 0, endLine: 1, hiddenLeadingLines: 2 },
    ];
    const layout = computeBlockLayout(ranges, 3, RH, CHROME);
    const block = layout.segments[0];
    expect(block.renderRowCount).toBe(0);
    expect(block.heightPx).toBe(2 * CHROME.borderPx + CHROME.headerPx);
  });

  it("firstVisibleSegment binary search", () => {
    const ranges: BlockRange[] = [
      { id: "a", startLine: 0, endLine: 9 },
      { id: "b", startLine: 10, endLine: 19 },
    ];
    const layout = computeBlockLayout(ranges, 25, RH, CHROME);
    expect(firstVisibleSegment(layout.segments, 0)).toBe(0);
    const b = layout.segments[1];
    expect(firstVisibleSegment(layout.segments, b.topPx + 1)).toBe(1);
    expect(
      firstVisibleSegment(layout.segments, layout.virtualHeight + 10),
    ).toBe(layout.segments.length);
  });
});

function makeCore(opts: {
  cols: number;
  rows: number;
  sb?: string[];
  grid?: string[];
  cursor?: CursorState;
}): TerminalCore {
  const { cols, rows } = opts;
  const sb = opts.sb ?? [];
  const grid = opts.grid ?? [];
  const dirty = new Set<number>();
  for (let r = 0; r < rows; r++) dirty.add(r);
  const cellOf = (ch: string | undefined): CellData => ({
    char: ch ? ch.codePointAt(0)! : 0,
    fg: 256,
    bg: 256,
    flags: 0,
  });
  return {
    init: () => {},
    writeString: () => {},
    writeRaw: () => {},
    resize: () => {},
    getCols: () => cols,
    getRows: () => rows,
    getCell: (row: number, col: number) => cellOf(grid[row]?.[col]),
    getCursor: () => opts.cursor ?? { row: 0, col: 0, visible: true },
    isDirtyRow: (row: number) => dirty.has(row),
    clearDirty: () => dirty.clear(),
    getScrollbackCount: () => sb.length,
    // offset 0 = newest scrollback line
    getScrollbackCell: (offset: number, col: number) =>
      cellOf(sb[sb.length - 1 - offset]?.[col]),
    getScrollbackLineLen: (offset: number) =>
      sb[sb.length - 1 - offset]?.length ?? 0,
    cursorKeysApp: () => false,
    bracketedPaste: () => false,
    usingAltScreen: () => false,
    getTitle: () => null,
    getResponse: () => null,
  } as unknown as TerminalCore;
}

describe("BlocksRenderer", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  function makeRenderer(
    ranges: () => BlockRange[],
    hooks?: {
      mounts?: string[];
      unmounts?: string[];
    },
  ) {
    const r = new BlocksRenderer(container, {
      provider: ranges,
      chrome: CHROME,
      onBlockMount: (id) => hooks?.mounts?.push(id),
      onBlockUnmount: (id) => hooks?.unmounts?.push(id),
    });
    r.rowHeight = RH;
    return r;
  }

  it("wraps a block's rows in a .term-block container with slots", () => {
    const core = makeCore({
      cols: 10,
      rows: 3,
      sb: ["cmd echo", "hello", "world"],
      grid: ["prompt"],
    });
    const mounts: string[] = [];
    const renderer = makeRenderer(
      () => [{ id: "b1", startLine: 0, endLine: 2, hiddenLeadingLines: 1 }],
      { mounts },
    );
    renderer.render(core, -1, 600);

    const block = container.querySelector(
      '.term-block[data-block-id="b1"]',
    ) as HTMLElement;
    expect(block).toBeTruthy();
    expect(mounts).toEqual(["b1"]);
    expect(block.querySelector(".term-block-header")).toBeTruthy();
    expect(block.querySelector(".term-block-body")).toBeTruthy();
    const rows = block.querySelectorAll(".term-block-rows .term-row");
    expect(rows).toHaveLength(2); // echo row hidden
    expect(rows[0].textContent).toContain("hello");
    expect(rows[1].textContent).toContain("world");
    // the live tail renders as a bare row outside any block
    const bare = container.querySelectorAll(":scope > .term-row");
    expect(bare.length).toBeGreaterThanOrEqual(1);
    expect(bare[0].textContent).toContain("prompt");
  });

  it("keeps slot elements stable across repaints", () => {
    const core = makeCore({
      cols: 10,
      rows: 2,
      sb: ["one", "two"],
      grid: ["p"],
    });
    const renderer = makeRenderer(() => [
      { id: "b1", startLine: 0, endLine: 1 },
    ]);
    renderer.render(core, -1, 600);
    const header1 = container.querySelector(".term-block-header");
    renderer.render(core, -1, 600);
    renderer.invalidate();
    renderer.render(core, -1, 600);
    const header2 = container.querySelector(".term-block-header");
    expect(header2).toBe(header1);
  });

  it("keeps mounted blocks through a zero-height render (hidden host)", () => {
    // A parked/hidden host measures 0px; that render must not tear down the
    // block containers — the terminal would come back blank when re-shown.
    const core = makeCore({
      cols: 10,
      rows: 2,
      sb: ["one", "two"],
      grid: ["p"],
    });
    const mounts: string[] = [];
    const unmounts: string[] = [];
    const renderer = makeRenderer(
      () => [{ id: "b1", startLine: 0, endLine: 1 }],
      { mounts, unmounts },
    );
    renderer.render(core, -1, 600);
    const header1 = container.querySelector(".term-block-header");
    expect(mounts).toEqual(["b1"]);

    renderer.render(core, -1, 0);
    expect(unmounts).toEqual([]);
    expect(
      container.querySelector('.term-block[data-block-id="b1"]'),
    ).toBeTruthy();

    // Back at full size the same elements are still live.
    renderer.render(core, -1, 600);
    expect(container.querySelector(".term-block-header")).toBe(header1);
    expect(unmounts).toEqual([]);
  });

  it("unmounts blocks that scroll out of the window", () => {
    const sb = Array.from({ length: 200 }, (_, i) => `line ${i}`);
    const core = makeCore({ cols: 10, rows: 2, sb, grid: ["p"] });
    const mounts: string[] = [];
    const unmounts: string[] = [];
    const renderer = makeRenderer(
      () => [
        { id: "top", startLine: 0, endLine: 3 },
        { id: "bottom", startLine: 190, endLine: 199 },
      ],
      { mounts, unmounts },
    );
    // Pinned to bottom: only "bottom" visible.
    renderer.render(core, -1, 200);
    expect(mounts).toEqual(["bottom"]);
    // Scroll to the very top: "top" mounts, "bottom" unmounts.
    renderer.render(core, 0, 200);
    expect(mounts).toEqual(["bottom", "top"]);
    expect(unmounts).toEqual(["bottom"]);
    expect(container.querySelector('[data-block-id="top"]')).toBeTruthy();
    expect(container.querySelector('[data-block-id="bottom"]')).toBeNull();
  });

  it("renders only the visible row window inside a tall block", () => {
    const sb = Array.from({ length: 500 }, (_, i) => `row ${i}`);
    const core = makeCore({ cols: 10, rows: 2, sb, grid: ["p"] });
    const renderer = makeRenderer(() => [
      { id: "big", startLine: 0, endLine: 499 },
    ]);
    renderer.render(core, 0, 200);
    const rows = container.querySelectorAll(".term-block-rows .term-row");
    // ~viewport/rowHeight + slack, definitely nowhere near 500
    expect(rows.length).toBeLessThan(20);
    expect(rows[0].textContent).toContain("row 0");
  });

  it("applies className and failure styling hooks", () => {
    const core = makeCore({ cols: 10, rows: 2, sb: ["x"], grid: ["p"] });
    let cls: string | undefined = "is-fail";
    const renderer = makeRenderer(() => [
      { id: "b", startLine: 0, endLine: 0, className: cls },
    ]);
    renderer.render(core, -1, 600);
    const block = container.querySelector('[data-block-id="b"]') as HTMLElement;
    expect(block.classList.contains("is-fail")).toBe(true);
    cls = undefined;
    renderer.invalidate();
    renderer.render(core, -1, 600);
    expect(block.classList.contains("is-fail")).toBe(false);
  });

  it("releaseAll unmounts everything", () => {
    const core = makeCore({ cols: 10, rows: 2, sb: ["x"], grid: ["p"] });
    const unmounts: string[] = [];
    const renderer = makeRenderer(
      () => [{ id: "b", startLine: 0, endLine: 0 }],
      { unmounts },
    );
    renderer.render(core, -1, 600);
    renderer.releaseAll();
    expect(unmounts).toEqual(["b"]);
    expect(container.querySelector(".term-block")).toBeNull();
  });

  it("virtual height drives pinned-to-bottom positioning", () => {
    const sb = Array.from({ length: 50 }, (_, i) => `line ${i}`);
    const core = makeCore({ cols: 10, rows: 2, sb, grid: ["tail"] });
    const renderer = makeRenderer(() => [{ id: "b", startLine: 0, endLine: 49 }]);
    const layout = renderer.layout(core);
    expect(layout.virtualHeight).toBe(
      2 * CHROME.borderPx +
        CHROME.headerPx +
        CHROME.padTopPx +
        50 * RH +
        CHROME.padBottomPx +
        CHROME.gapPx +
        RH, // one bare tail row (grid content = cursor row + 1)
    );
    renderer.render(core, -1, 300);
    // Pinned: the bare tail row's bottom edge sits at the viewport bottom.
    const bare = container.querySelector(
      ":scope > .term-row",
    ) as HTMLElement;
    expect(bare).toBeTruthy();
    const top = parseFloat(bare.style.top);
    expect(top).toBe(300 - RH);
  });
});
