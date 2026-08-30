# @wterm/dom

DOM renderer, input handler, and orchestrator for [wterm](https://github.com/vercel-labs/wterm) — a terminal emulator for the web. No framework required.

Re-exports everything from `@wterm/core`, so this is the only package you need for vanilla JS usage.

## Install

```bash
npm install @wterm/dom
```

## Usage

```html
<div id="terminal"></div>

<script type="module">
  import { WTerm } from "@wterm/dom";
  import "@wterm/dom/css";

  const term = new WTerm(document.getElementById("terminal"));
  await term.init();
</script>
```

The WASM binary is embedded in the package — no extra setup required. To serve it separately instead, pass `wasmUrl`.

## API

### `WTerm`

The main terminal class.

```ts
new WTerm(element: HTMLElement, options?: WTermOptions)
```

**Options:**

| Option | Type | Default | Description |
|---|---|---|---|
| `cols` | `number` | `80` | Initial column count |
| `rows` | `number` | `24` | Initial row count |
| `wasmUrl` | `string` | — | Optional URL to serve the WASM binary separately (embedded by default) |
| `autoResize` | `boolean` | `true` | Auto-resize based on container dimensions |
| `cursorBlink` | `boolean` | `false` | Enable cursor blinking animation |
| `debug` | `boolean` | `false` | Enable debug mode. Exposes a `DebugAdapter` on the instance (`wt.debug`) for inspecting escape sequences, cell data, render performance, and unhandled CSI sequences. |
| `blocks` | `BlocksOptions` | — | Render selected buffer ranges as application-managed block containers. Alternate-screen applications continue to use the flat terminal renderer. |
| `onData` | `(data: string) => void` | — | Called when the terminal produces data (user input or host response). When omitted, input is echoed back automatically. |
| `onTitle` | `(title: string) => void` | — | Called when the terminal title changes |
| `onResize` | `(cols: number, rows: number) => void` | — | Called on resize |

**Methods:**

| Method | Description |
|---|---|
| `init(): Promise<WTerm>` | Load WASM and start rendering |
| `write(data: string \| Uint8Array)` | Write data to the terminal |
| `resize(cols, rows)` | Resize the terminal grid |
| `lineToPx(line)` | Return the vertical pixel position of a retained buffer line |
| `setBlocks(options \| null)` | Enable, replace, or disable blocks mode |
| `setBlocksDirty()` | Invalidate block ranges or block UI measurements and schedule a render |
| `focus()` | Focus the terminal element |
| `destroy()` | Clean up event listeners and DOM |

### Blocks mode

Blocks mode lets a host application wrap retained buffer ranges in stable DOM
containers with header and body slots. The host supplies the current ranges and
can mount its own UI into those slots:

```ts
const term = new WTerm(element, {
  blocks: {
    provider: () => ranges,
    chrome: {
      headerPx: 52,
      padXPx: 15,
      padTopPx: 8,
      padBottomPx: 10,
      gapPx: 14,
      borderPx: 1,
    },
    onBlockMount: (id, slots) => mountHeader(id, slots.header),
    onBlockUnmount: (id) => unmountHeader(id),
  },
});
```

Call `setBlocksDirty()` after ranges, collapsed state, or mounted body heights
change. Styling for `.term-block`, `.term-block-header`, and `.term-block-body`
remains under the host application's control.

### `WebSocketTransport`

Connect to a PTY backend over WebSocket (re-exported from `@wterm/core`).

```ts
import { WTerm, WebSocketTransport } from "@wterm/dom";

const term = new WTerm(el, { cols: 80, rows: 24 });
await term.init();

const ws = new WebSocketTransport({
  url: "ws://localhost:8080/pty",
  onData: (data) => term.write(data),
});

ws.connect();
term.onData = (data) => ws.send(data);
```

## Themes

Import the stylesheet and apply a theme class to the terminal element:

```js
import "@wterm/dom/css";
```

Built-in themes: `theme-solarized-dark`, `theme-monokai`, `theme-light`. Apply via class name:

```js
element.classList.add("theme-monokai");
```

All colors use CSS custom properties (`--term-fg`, `--term-bg`, `--term-color-0` through `--term-color-15`, etc.) so you can define your own theme with plain CSS.

## License

Apache-2.0
