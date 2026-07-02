#!/bin/bash
# Patches ghostty source for wasm32-freestanding compatibility and
# wasm-specific robustness.
#
# Files patched:
#   1. page.zig — posix.mmap/munmap → wasm_allocator; lossy style clone
#      on style-set overflow (ghostty#2497 class)
#   2. PageList.zig — pageAllocator() Mach VM → wasm_allocator;
#      increaseCapacity clone panic → error.OutOfSpace
#   3. Terminal.zig — resize reflow disabled on wasm (reflow with
#      saturated style sets livelocks grow-after-shrink resizes)
#
# Pinned to ghostty v1.3.1 — verify after version bumps.
set -euo pipefail

GHOSTTY_SRC="$1"
PAGE_ZIG="$GHOSTTY_SRC/src/terminal/page.zig"
PAGELIST_ZIG="$GHOSTTY_SRC/src/terminal/PageList.zig"
TERMINAL_ZIG="$GHOSTTY_SRC/src/terminal/Terminal.zig"

if [[ ! -f "$PAGE_ZIG" ]]; then
  echo "Error: $PAGE_ZIG not found"
  exit 1
fi

# Skip if already patched
if grep -q 'wasm_page_alloc' "$PAGE_ZIG" 2>/dev/null; then
  echo "Already patched, skipping"
  exit 0
fi

cp "$PAGE_ZIG" "$PAGE_ZIG.orig"
cp "$PAGELIST_ZIG" "$PAGELIST_ZIG.orig"

# ---------------------------------------------------------------
# Patch PageList.zig — pageAllocator()
# ---------------------------------------------------------------
python3 -c "
with open('$PAGELIST_ZIG', 'r') as f:
    src = f.read()

old_pa = '''inline fn pageAllocator() Allocator {
    // In tests we use our testing allocator so we can detect leaks.
    if (builtin.is_test) return std.testing.allocator;

    // On non-macOS we use our standard Zig page allocator.
    if (!builtin.target.os.tag.isDarwin()) return std.heap.page_allocator;

    // On macOS we want to tag our memory so we can assign it to our
    // core terminal usage.
    const mach = @import(\"../os/mach.zig\");
    return mach.taggedPageAllocator(.application_specific_1);
}'''

new_pa = '''inline fn pageAllocator() Allocator {
    if (builtin.is_test) return std.testing.allocator;
    if (comptime builtin.target.cpu.arch.isWasm()) {
        return std.heap.wasm_allocator;
    } else if (comptime builtin.target.os.tag.isDarwin()) {
        const mach = @import(\"../os/mach.zig\");
        return mach.taggedPageAllocator(.application_specific_1);
    } else {
        return std.heap.page_allocator;
    }
}'''

src = src.replace(old_pa, new_pa, 1)

with open('$PAGELIST_ZIG', 'w') as f:
    f.write(src)

print('PageList.zig patched for WASM')
"

# ---------------------------------------------------------------
# Patch PageList.zig — increaseCapacity clone panic → OutOfSpace
#
# Style-heavy streams (many distinct SGR colors, e.g. gradient TUIs)
# can make cloneFrom fail with StyleSetOutOfMemory even into a
# doubled-capacity page; upstream panics ("unexpected clone failure",
# see ghostty-org/ghostty#2497 for the bug class). Returning
# error.OutOfSpace instead routes callers to their page-split path,
# which creates fresh pages with fresh style sets — graceful
# degradation instead of a wasm trap.
# ---------------------------------------------------------------
python3 -c "
with open('$PAGELIST_ZIG', 'r') as f:
    src = f.read()

old_panic = '''        // cloneFrom only errors if there isn't capacity for the data
        // from the source page but we're only increasing capacity so
        // this should never be possible. If it happens, we should crash
        // because we're in no man's land and can't safely recover.
        log.err(\"increaseCapacity clone failed err={}\", .{err});
        @panic(\"unexpected clone failure\");'''

new_panic = '''        // cloneFrom \"should never\" fail here since capacity only grew,
        // but style-set dedup can still overflow (ghostty#2497 class).
        // Treat it as OutOfSpace so callers fall back to page splitting
        // instead of trapping. (wterm wasm patch)
        log.warn(\"increaseCapacity clone failed err={}; falling back to page split\", .{err});
        return error.OutOfSpace;'''

if old_panic not in src:
    raise SystemExit('PageList.zig panic block not found - ghostty version drift?')
src = src.replace(old_panic, new_panic, 1)

with open('$PAGELIST_ZIG', 'w') as f:
    f.write(src)

print('PageList.zig increaseCapacity panic patched')
"

# ---------------------------------------------------------------
# Patch page.zig — mmap/munmap
# ---------------------------------------------------------------
python3 -c "
import sys

with open('$PAGE_ZIG', 'r') as f:
    src = f.read()

# 1. Make posix conditional — void on WASM so no symbols are resolved
src = src.replace(
    'const posix = std.posix;',
    'const posix = if (builtin.target.cpu.arch.isWasm()) void else std.posix;',
    1
)

# 2. Patch init() to branch on WASM
old_init = '''    pub inline fn init(cap: Capacity) !Page {
        const l = layout(cap);

        // We use mmap directly to avoid Zig allocator overhead
        // (small but meaningful for this path) and because a private
        // anonymous mmap is guaranteed on Linux and macOS to be zeroed,
        // which is a critical property for us.
        assert(l.total_size % std.heap.page_size_min == 0);
        const backing = try posix.mmap(
            null,
            l.total_size,
            posix.PROT.READ | posix.PROT.WRITE,
            .{ .TYPE = .PRIVATE, .ANONYMOUS = true },
            -1,
            0,
        );
        errdefer posix.munmap(backing);

        const buf = OffsetBuf.init(backing);
        return initBuf(buf, l);
    }'''

new_init = '''    // wasm_page_alloc: patched by @wterm/ghostty for WASM compatibility
    pub inline fn init(cap: Capacity) !Page {
        const l = layout(cap);

        if (comptime builtin.target.cpu.arch.isWasm()) {
            const backing = std.heap.wasm_allocator.alignedAlloc(
                u8,
                std.heap.page_size_min,
                l.total_size,
            ) catch return error.OutOfMemory;
            @memset(backing, 0);
            const buf = OffsetBuf.init(backing);
            return initBuf(buf, l);
        }

        assert(l.total_size % std.heap.page_size_min == 0);
        const backing = try posix.mmap(
            null,
            l.total_size,
            posix.PROT.READ | posix.PROT.WRITE,
            .{ .TYPE = .PRIVATE, .ANONYMOUS = true },
            -1,
            0,
        );
        errdefer posix.munmap(backing);

        const buf = OffsetBuf.init(backing);
        return initBuf(buf, l);
    }'''

src = src.replace(old_init, new_init, 1)

# 3. Patch deinit()
old_deinit = '''    pub inline fn deinit(self: *Page) void {
        posix.munmap(self.memory);
        self.* = undefined;
    }'''

new_deinit = '''    pub inline fn deinit(self: *Page) void {
        if (comptime builtin.target.cpu.arch.isWasm()) {
            std.heap.wasm_allocator.free(self.memory);
        } else {
            posix.munmap(self.memory);
        }
        self.* = undefined;
    }'''

src = src.replace(old_deinit, new_deinit, 1)

# 4. Patch clone()
old_clone = '''    pub inline fn clone(self: *const Page) !Page {
        const backing = try posix.mmap(
            null,
            self.memory.len,
            posix.PROT.READ | posix.PROT.WRITE,
            .{ .TYPE = .PRIVATE, .ANONYMOUS = true },
            -1,
            0,
        );
        errdefer posix.munmap(backing);
        return self.cloneBuf(backing);
    }'''

new_clone = '''    pub inline fn clone(self: *const Page) !Page {
        if (comptime builtin.target.cpu.arch.isWasm()) {
            const backing = std.heap.wasm_allocator.alignedAlloc(
                u8,
                std.heap.page_size_min,
                self.memory.len,
            ) catch return error.OutOfMemory;
            errdefer std.heap.wasm_allocator.free(backing);
            return self.cloneBuf(backing);
        }
        const backing = try posix.mmap(
            null,
            self.memory.len,
            posix.PROT.READ | posix.PROT.WRITE,
            .{ .TYPE = .PRIVATE, .ANONYMOUS = true },
            -1,
            0,
        );
        errdefer posix.munmap(backing);
        return self.cloneBuf(backing);
    }'''

src = src.replace(old_clone, new_clone, 1)

with open('$PAGE_ZIG', 'w') as f:
    f.write(src)

print('page.zig patched for WASM')
"

# ---------------------------------------------------------------
# Patch page.zig — lossy style clone on style-set overflow
# ---------------------------------------------------------------
python3 -c "
with open('$PAGE_ZIG', 'r') as f:
    src = f.read()

if 'Lossy degradation (wterm wasm patch)' in src:
    print('page.zig clone already patched')
    raise SystemExit(0)

old = '''                    const other_style = other.styles.get(other.memory, src_cell.style_id);
                    dst_cell.style_id = self.styles.addWithId(
                        self.memory,
                        other_style.*,
                        src_cell.style_id,
                    ) catch |e| switch (e) {
                        // The style set capacity needs to be increased.
                        error.OutOfMemory => return error.StyleSetOutOfMemory,

                        // The style set needs to be rehashed.
                        error.NeedsRehash => return error.StyleSetNeedsRehash,
                    } orelse src_cell.style_id;'''

new = '''                    const other_style = other.styles.get(other.memory, src_cell.style_id);
                    dst_cell.style_id = self.styles.addWithId(
                        self.memory,
                        other_style.*,
                        src_cell.style_id,
                    ) catch |e| switch (e) {
                        // Lossy degradation (wterm wasm patch): a style that
                        // no longer fits the destination set is dropped
                        // instead of failing the whole clone (ghostty#2497
                        // class saturation would otherwise fail clones
                        // repeatedly during reflow splits).
                        error.OutOfMemory => {
                            dst_cell.style_id = stylepkg.default_id;
                            break :style;
                        },

                        // The style set needs to be rehashed.
                        error.NeedsRehash => return error.StyleSetNeedsRehash,
                    } orelse src_cell.style_id;'''

if old not in src:
    raise SystemExit('page.zig clone style block not found - version drift?')
src = src.replace(old, new, 1)
with open('$PAGE_ZIG', 'w') as f:
    f.write(src)
print('page.zig lossy style clone patched')
"

# ---------------------------------------------------------------
# Patch Terminal.zig — disable resize reflow on wasm
# ---------------------------------------------------------------
python3 -c "
with open('$TERMINAL_ZIG', 'r') as f:
    src = f.read()

if 'wterm wasm patch: reflow disabled' in src:
    print('Terminal.zig already patched')
    raise SystemExit(0)

old = '''    try primary.resize(.{
        .cols = cols,
        .rows = rows,
        .reflow = self.modes.get(.wraparound),
        .prompt_redraw = self.flags.shell_redraws_prompt,
    });'''

new = '''    try primary.resize(.{
        .cols = cols,
        .rows = rows,
        // wterm wasm patch: reflow disabled. Reflowing scrollback with
        // saturated style sets livelocks on grow-after-shrink resizes
        // (ghostty#2497/#43 class); until fixed upstream, wasm builds keep
        // soft-wrapped lines at their original width, matching wterm's
        // built-in Zig core semantics.
        .reflow = if (comptime @import(\"builtin\").target.cpu.arch.isWasm())
            false
        else
            self.modes.get(.wraparound),
        .prompt_redraw = self.flags.shell_redraws_prompt,
    });'''

if old not in src:
    raise SystemExit('Terminal.zig resize block not found - version drift?')
src = src.replace(old, new, 1)
with open('$TERMINAL_ZIG', 'w') as f:
    f.write(src)
print('Terminal.zig resize reflow patched')
"
