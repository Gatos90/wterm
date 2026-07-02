//! Hand-written equivalent of the `terminal_options` module that
//! GhosttyZig.initVt() builds via b.addOptions() for the ghostty-vt
//! module (see TerminalBuildOptions in src/terminal/build_options.zig).
//! Values mirror wterm's build: artifact=.lib, oniguruma=false, simd=false.
pub const Artifact = enum { ghostty, lib };

pub const artifact: Artifact = .lib;
pub const c_abi: bool = false;
pub const oniguruma: bool = false;
pub const simd: bool = false;
pub const slow_runtime_safety: bool = false;
pub const kitty_graphics: bool = false;
pub const tmux_control_mode: bool = false;
