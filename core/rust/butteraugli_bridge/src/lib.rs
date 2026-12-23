// C ABI wrapper around the imazen/butteraugli Rust crate for FFWetrics.
//
// Upstream: https://github.com/imazen/butteraugli (0.10.0, BSD-3-Clause).
// The crate is a pure-Rust port of libjxl's Butteraugli metric. It accepts
// packed 8-bit sRGB RGB24 frames, matching the RGB conversion the core
// already performs for SSIMULACRA2.
//
// Butteraugli is stateless across frames; each call builds a reference for
// this frame and scores the distorted frame against it. Retained scratch is
// disabled so the working buffers are returned to the heap before the next
// frame, keeping the peak bounded when libvmaf still has pictures in flight.

use std::ffi::c_char;
use std::slice;

use butteraugli::{ButteraugliParams, ButteraugliReference};

const FW_BUTTERAUGLI_OK: i32 = 0;
const FW_BUTTERAUGLI_INVALID_ARGUMENT: i32 = 1;
const FW_BUTTERAUGLI_FAILED: i32 = 2;
const FW_BUTTERAUGLI_TOO_SMALL: i32 = 3;
const MIN_DIMENSION: u32 = 8;

static VERSION: &[u8] = b"butteraugli-0.10.0 (imazen, libjxl parity)\0";

/// Returns the static, NUL-terminated backend version string.
#[unsafe(no_mangle)]
pub extern "C" fn fw_butteraugli_version() -> *const c_char {
    VERSION.as_ptr().cast()
}

/// Scores two packed sRGB RGB24 frames.
///
/// `reference` and `distorted` must each point to `width * height * 3` bytes.
/// Returns 0 and writes the Butteraugli score on success.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fw_butteraugli_score(
    reference: *const u8,
    distorted: *const u8,
    width: u32,
    height: u32,
    out_score: *mut f64,
) -> i32 {
    if reference.is_null() || distorted.is_null() || out_score.is_null() || width == 0 || height == 0
    {
        return FW_BUTTERAUGLI_INVALID_ARGUMENT;
    }
    if width < MIN_DIMENSION || height < MIN_DIMENSION {
        return FW_BUTTERAUGLI_TOO_SMALL;
    }

    let Some(pixels) = (width as usize).checked_mul(height as usize) else {
        return FW_BUTTERAUGLI_INVALID_ARGUMENT;
    };
    let Some(len) = pixels.checked_mul(3) else {
        return FW_BUTTERAUGLI_INVALID_ARGUMENT;
    };

    // SAFETY: the caller guarantees both buffers are at least `len` bytes and
    // stay alive for the duration of this call.
    let reference = unsafe { slice::from_raw_parts(reference, len) };
    let distorted = unsafe { slice::from_raw_parts(distorted, len) };

    let params = ButteraugliParams::default().with_scratch_cache_bytes(0);
    let Ok(prepared) =
        ButteraugliReference::new(reference, width as usize, height as usize, params)
    else {
        return FW_BUTTERAUGLI_FAILED;
    };
    let Ok(result) = prepared.compare(distorted) else {
        return FW_BUTTERAUGLI_FAILED;
    };
    if !result.score.is_finite() {
        return FW_BUTTERAUGLI_FAILED;
    }

    // SAFETY: checked non-null above.
    unsafe {
        *out_score = result.score;
    }
    FW_BUTTERAUGLI_OK
}
