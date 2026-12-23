# FFWetrics (ffmpeg Web Metrics)

Browser-only video quality metrics, inspired by [FFMetrics](https://github.com/fifonik/FFMetrics).

The purpose of this web app is to measure how much details have been preserved during video encoding, without installing executables.

Drop one reference video and any number of encodes, trim the range you care about, and score
**VMAF**, **SSIMULACRA2 (fast)**, **Butteraugli**, **PSNR**, **SSIM**, **MS-SSIM** and **XPSNR**
frame by frame.
Everything runs locally in the browser — no uploads, no backend, no analytics.

![FFWetrics](test-media/smoke.png)

## Sections

The top navigation splits the app into four sections:

- **Play** (`/play`, with `/read` redirecting to it) — a local media player. Open or drop any
  audio/video file. When Chromium can
  play the container and codecs natively, it uses a standard `<video>`/`<audio>` element with the
  browser controls. Otherwise a separate FFmpeg 9.0.3 reader core decodes it in a Web Worker and
  plays it through a WebGL2 canvas + Web Audio with matching custom controls. The reader core adds
  MPEG-1/2, MPEG-4 Part 2, MS-MPEG4, WMV/VC-1, ProRes, MJPEG, H.264/HEVC profile gaps, ALAC, WMA,
  Monkey's Audio, AC-3/E-AC-3, DTS, AMR and more, while VP8/VP9/AV1 stay browser-native. Unsupported
  audio is reported with a warning (video keeps playing silently when possible).
- **Estimate** and **Encode** — disabled placeholders for future sections.
- **Encoding Fidelity** (`/`) — the evaluator described below.

The two sections lazy-load separate UI chunks and separate WASM cores; opening Play never downloads
the metrics core, and opening Encoding Fidelity never downloads the reader core.

## What it does

- **Real metrics, not estimates** — a custom WebAssembly core built from
  **FFmpeg 9.0.3** (`libavformat`, `libavcodec`, `libswscale`), **dav1d 1.5.5**,
  **libvmaf 3.2.0**, **fssimu2 0.2.0** (fast SSIMULACRA2 derivative) and
  **imazen/butteraugli 0.10.0** (libjxl-compatible Butteraugli).
- **AV1 in software** — FFmpeg 9's native AV1 decoder is hardware-only, so the core links
  dav1d instead; AV1 encodes are scored like any other codec.
- **1 source + N encodes** — encodes are analysed sequentially to keep memory bounded.
- **Trim start/end** — the intro/outro is skipped without re-encoding; frames are paired by
  presentation timestamp.
- **VMAF, SSIMULACRA2 (fast), Butteraugli, PSNR, SSIM, MS-SSIM and XPSNR** — choose any
  combination. VMAF uses
  the built-in `vmaf_v0.6.1` model and automatically switches to `vmaf_4k_v0.6.1` for 4K sources.
  SSIMULACRA2 is an approximation using the vendored **fssimu2 0.2.0** fast derivative, not
  numerically identical to the reference SSIMULACRA2 implementation. Higher is better, 100 means
  identical, and scores may be negative (it is not a 0–100 percentage). It is opt-in (off by
  default because of its CPU and memory cost): scaled frames are converted from 8-bit YUV to sRGB
  RGB24 using the stream matrix/range (default BT.709 limited), HDR/wide-gamut inputs are flagged
  as approximated, and inputs above ~6 MP skip it with a notice to stay inside the 2 GB WASM heap.
  Butteraugli uses the pure-Rust **imazen/butteraugli 0.10.0** port of libjxl's metric and shares
  the same sRGB RGB24 conversion. Lower is better: scores below 1 are usually indistinguishable,
  above 2 are clearly different, and the scale is resolution-dependent. It is opt-in (off by
  default because of its memory use): whole-frame float planes need roughly 125 bytes per pixel,
  so it is skipped with a notice above ~4 MP, or above ~3 MP when SSIMULACRA2 is also selected.
  MS-SSIM uses libvmaf's 5-scale Wang extractor on luma; it is opt-in (off by default
  because it allocates float planes and scale buffers per worker), needs at least 176x176
  pixels, and is skipped with a notice on smaller clips.
  XPSNR is opt-in (off by default because it adds CPU work): it ports FFmpeg's
  `vf_xpsnr` perceptual weighting and temporal activity for the 8-bit YUV 4:2:0 pipeline,
  charts the luma score, and reports the official sqrt-mean-root pooled luma average in
  **Run details** and the JSON export.
- **Fast modes** — a VMAF-only preset and frame sampling (score every 2nd–5th frame) speed up
  quick iterations. Sampling is flagged because libvmaf's motion term expects consecutive
  frames, and even intervals can be less accurate.
- **Per-frame results** — interactive chart with zoom, a zoomable frame inspector that seeks
  the source and encode together, and summary statistics (mean/min/max/percentiles).
- **Run details** — expand the results panel to see decode, SSIMULACRA2, Butteraugli, VMAF-wait,
  XPSNR and flush timings, the pooled XPSNR average, plus peak heap for the focused encode.
- **Export** — per-frame CSV and a JSON summary.
- **Automatic normalisation** — encodes are scaled to the source resolution and converted to
  8-bit YUV 4:2:0. FPS, duration, resolution and colour-range mismatches are reported as notices.
- **Light or dark** — follows the system theme by default, with a manual System/Light/Dark switch
  in the header (the choice is remembered locally).

## Requirements

- **A Chromium-based browser** (Chrome, Edge, Brave, Opera). The core uses `SharedArrayBuffer` +
  pthreads, so the page must be served with cross-origin isolation headers (already configured
  for dev, preview and Netlify). Firefox, Safari and other engines show an in-app notice and are
  not supported yet.
- A desktop-class machine; 1080p / ~15 minutes is the target workload.

## Development

```bash
pnpm install
pnpm dev
```

Open http://localhost:5173.

### Building the WASM cores

The prebuilt cores are committed under `static/cores/`, so you only need these commands if you
change `core/`.

Docker Desktop must be running:

```bash
pnpm core:build       # metrics core: FFmpeg + dav1d + libvmaf
pnpm core:read:build  # reader core: compatibility playback decoders
```

`core:build` builds FFmpeg 9.0.3, dav1d 1.5.5, libvmaf 3.2.0, the Zig-compiled fssimu2
SSIMULACRA2 bridge and the Rust-compiled imazen/butteraugli bridge with Emscripten and writes
`ffwetrics-core.mjs` + `ffwetrics-core.wasm` into
`static/cores/ffmpeg-9.0.3-libvmaf-3.2.0/`.
`core:read:build` builds a smaller FFmpeg-only core (demuxers, parsers, decoders, swscale and
swresample; no encoders, filters, VMAF or AV1) into `static/cores/ffmpeg-9.0.3-read/`
(`ffwetrics-read.mjs` + `.wasm`). Raw elementary-stream demuxers are enabled as probe providers so
MPEG-PS streams are identified correctly.

The app content-hashes each core pair into its own `cores/<hash>/` URL path so the browser never
mixes a cached JS glue file with a `.wasm` from another build. Restart `pnpm dev` after rebuilding
a core.

### Tests

```bash
pnpm test:unit          # Vitest: stats, CSV/JSON export, formatting
pnpm test:e2e           # Playwright smoke test
```

There is also a full end-to-end smoke run that generates nothing but uses the clips in
`test-media/` and drives a real analysis in Chromium:

```bash
pnpm build && pnpm preview   # in one terminal
node scripts/smoke.mjs       # in another
```

For per-stage timings, use the benchmark script against the same preview build:

```bash
pnpm bench
node scripts/bench.mjs --pair test-media/source-1080-long.mp4 test-media/encoded-1080-long.mp4 \
  --metrics vmaf --duration 5 --repeat 3
```

It reports medians for decode, scale, VMAF wait, flush and scoring, plus threads and peak heap.

## How it works

```
+---------------------+        +-------------------------------------------+
|  SvelteKit UI       |        |  Dedicated Web Worker                     |
|  (Svelte 5 runes)   |<-----> |  metrics.worker.ts                        |
+---------------------+        |    |                                      |
                               |    +--> Emscripten module (FFmpeg+VMAF)   |
                               |           |                               |
                               |           +--> WORKERFS (files stay on    |
                               |                disk, read lazily)          |
                               +-------------------------------------------+
```

- The worker mounts the two `File` objects through Emscripten's `WORKERFS`, so nothing is
  copied into the WASM heap up front.
- The HTML preloads `ffwetrics-core.wasm` and the page starts booting the core on mount, so it
  is normally ready before the first file is dropped.
- The C++ bridge (`core/src/fw_core.cpp`) decodes both streams, scales frames with
  `libswscale`, and feeds `VmafPicture`s straight to `libvmaf` — no temporary YUV files.
- Progress is posted from inside the decoding loop; cancellation uses an
  `Atomics`-backed flag in shared memory.
- Per-frame scores are read after `vmaf_read_pictures` is flushed, which is required when
  libvmaf runs with multiple threads.

### Performance notes

- Most of the wall time in an HD run goes to libvmaf feature extraction rather than decoding.
  The **VMAF only** preset and **Frame sampling** cut that work directly: in our tests,
  sampling every 3rd frame roughly halved 1080p H.264 wall time (all frames are still decoded,
  but only a third are scored; see the motion-term caveat above).
- VMAF threads scale with CPU cores up to the resolution cap (8 at ≤1080p, 4 at 1440p, 2 at 4K,
  1 for 4K 10-bit). Pthread stacks are 1 MB so memory stays available for feature buffers.
- Expand **Run details** below the results table to see where time went (decode, convert,
  XPSNR, VMAF wait, flush), the pooled XPSNR average and the peak heap for the focused
  encode, or use `pnpm bench` as described above.

## Deployment (Netlify)

`netlify.toml` sets the build command (`pnpm build`), publishes `build/`, and applies the
COOP/COEP headers required for `SharedArrayBuffer`. The prebuilt core is committed, so Netlify
does not need Docker.

## Limitations

- Chromium only for the MVP.
- Play's compatibility player is software decoding in WebAssembly. Legacy codecs usually keep up
  in real time; 1080p+ H.264/HEVC fallback may need buffering and 4K may not be real time.
  HDR/high-bit-depth input is converted to 8-bit SDR with a warning, surround audio is downmixed
  to stereo, and embedded subtitles/track switching are not available in compatibility mode.
- Play probes every opened file with the reader core, including files that end up using native
  playback, so codec decisions and unsupported-audio warnings are based on the real streams.
  The probe core is only downloaded when a file is opened in Play.
- 8-bit YUV 4:2:0 pipeline; 10-bit/HDR input is converted and flagged, not measured natively.
- AV1 is decoded in software by dav1d, which has no SIMD assembly in WebAssembly, so it is
  noticeably slower than H.264/HEVC decoding at the same resolution (4K AV1 is the slowest case).
- The WASM heap starts at 512 MB and can grow to 2 GB. VMAF threads are capped by resolution
  (8 at ≤1080p, 4 at 1440p, 2 at 4K and 1 for 4K 10-bit), so 4K runs are supported
  but slower; inputs above ~30 MP (8K) are refused instead of aborting. Peak memory depends on
  resolution and thread count, not clip length: decoded frames are throttled through a bounded
  picture pool before they reach libvmaf.
- Frame pairing is by index/time, not by content; fps or duration mismatches produce a notice.
- VMAF models are the ones built into libvmaf (no external model files).
- MS-SSIM is luma-only, uses the standard 5 scales and is reported on a linear 0-1 scale. It
  needs at least 176x176 pixels (smaller inputs skip it with a notice). Its float buffers add
  noticeable memory and CPU work at 1080p and above, which is why it is off by default; when
  enabled with SSIM, both float extractors allocate buffers per libvmaf worker.
- XPSNR is measured on the same 8-bit YUV 4:2:0 frames as the other metrics. The per-frame
  series, table and CSV show luma (Y) XPSNR; the Run details panel and JSON summary also
  include the pooled luma average. Upstream `vf_xpsnr` merges reference and distorted frames
  into one filter stream, while FFWetrics reads the two decoded frames directly; temporal
  history is still advanced on every decoded frame, including frames skipped by sampling.
- SSIMULACRA2 is a fast derivative via fssimu2 0.2.0, not the reference Cloudinary metric. Its
  reusable workspace needs roughly 92 bytes per pixel (plus two RGB24 frame buffers), so it is
  off by default and skipped with a notice above ~6 MP (4K) where it would not safely fit beside
  libvmaf in the 2 GB WASM heap. It is computed only for reported frames (unlike XPSNR, it has no
  temporal state), and the RGB conversion is an approximation for HDR/wide-gamut input. The CSV
  column is `ssimulacra2_fast` and the JSON summary records the `fssimu2-0.2.0` backend.
- Butteraugli is computed only for reported frames and is stateless. It is lower-is-better, and
  because the metric assumes a fixed pixels-per-degree viewing model its scores are only directly
  comparable between encodes at the same resolution. Its whole-frame working buffers are freed
  after each frame; it is skipped with a notice above ~4 MP (about 1 GB at 4K) or above ~3 MP
  when SSIMULACRA2's workspace is also live. The CSV column is `butteraugli`, per-frame values
  are shown to three decimals, and the JSON summary records the `butteraugli-0.10.0` backend.

## Licence

Application code is MIT. FFmpeg and libvmaf keep their own licences; see `core/`.
`core/src/xpsnr.c` is a port of the 8-bit path of FFmpeg 9.0.3's
`libavfilter/vf_xpsnr.c` and carries its LGPL-2.1-or-later licence and copyright notice.
`core/src/fssimu2/` vendors unmodified fssimu2 0.2.0 sources under the Apache License 2.0; see
the `LICENSE` and `NOTICE` files in that directory. Butteraugli uses the
`imazen/butteraugli` 0.10.0 crate under the BSD-3-Clause licence; see `core/rust/`.
