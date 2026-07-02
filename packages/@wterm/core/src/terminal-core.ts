export interface CellData {
  char: number;
  fg: number;
  bg: number;
  flags: number;
  /** Resolved 24-bit foreground color (0xRRGGBB). Present when the core provides true color. */
  fgRgb?: number;
  /** Resolved 24-bit background color (0xRRGGBB). Present when the core provides true color. */
  bgRgb?: number;
  /**
   * Display width of the cell: 1 = normal, 2 = wide (CJK/emoji),
   * 0 = spacer cell occupied by the tail of a preceding wide glyph.
   * Present when the core tracks glyph width (e.g. @wterm/ghostty).
   */
  width?: number;
}

export interface CursorState {
  row: number;
  col: number;
  visible: boolean;
}

export interface UnhandledSequence {
  final: string;
  private: string;
  paramCount: number;
  params: number[];
}

/**
 * Abstract terminal emulation core. Both the built-in Zig WASM core
 * (`WasmBridge`) and alternative backends (e.g. `@wterm/ghostty`) implement
 * this interface so that `@wterm/dom` can render any core interchangeably.
 */
export interface TerminalCore {
  // -- Lifecycle --
  init(cols: number, rows: number): void;
  resize(cols: number, rows: number): void;

  // -- I/O --
  writeString(str: string): void;
  writeRaw(data: Uint8Array): void;

  // -- Grid --
  getCell(row: number, col: number): CellData;
  isDirtyRow(row: number): boolean;
  clearDirty(): void;
  getCols(): number;
  getRows(): number;

  // -- Cursor --
  getCursor(): CursorState;

  // -- Modes --
  cursorKeysApp(): boolean;
  bracketedPaste(): boolean;
  usingAltScreen(): boolean;

  // -- Side outputs --
  getTitle(): string | null;
  getResponse(): string | null;

  // -- Scrollback --
  getScrollbackCount(): number;
  getScrollbackCell(offset: number, col: number): CellData;
  getScrollbackLineLen(offset: number): number;
  /**
   * Optional bulk read of one scrollback line. Returns all cells of the
   * line in a single call, which cores can implement much more cheaply
   * than per-cell `getScrollbackCell` reads (one WASM boundary crossing
   * instead of one per cell). Returns an empty array when `offset` is
   * out of range.
   */
  getScrollbackLine?(offset: number): CellData[];

  // -- Debug --
  getUnhandledSequences(): UnhandledSequence[];
}
