//! Hand-written stand-in for the general `build_options` module
//! (Config.addOptions). The ghostty-vt module graph references little
//! or none of it thanks to lazy analysis; fields are added here only
//! when a compile error names them.
pub const slow_runtime_safety: bool = false;
pub const simd: bool = false;
