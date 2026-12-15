# FFWetrics (ffmpeg Web Metrics)

Browser-only video quality metrics, inspired by [FFMetrics](https://github.com/fifonik/FFMetrics).

The purpose of this web app is to measure how much details have been preserved during video encoding, without installing executables.

Drop one reference video and any number of encodes, trim the range you care about, and score
**VMAF**, **PSNR** and **SSIM** frame by frame. Everything runs locally in the browser — no
uploads, no backend, no analytics.

![FFWetrics](test-media/smoke.png)

## What it does

- **Real metrics, not estimates** — a custom WebAssembly core built from
  **FFmpeg 9.0.3** (`libavformat`, `libavcodec`, `libswscale`), **dav1d 1.5.5** and
  **libvmaf 3.2.0**.
- **AV1 in software** — FFmpeg 9's native AV1 decoder is hardware-only, so the core links
  dav1d instead; AV1 encodes are scored like any other codec.
- **1 source + N encodes** — encodes are analysed sequentially to keep memory bounded.
- **Trim start/end** — the intro/outro is skipped without re-encoding; frames are paired by
  presentation timestamp.
- **VMAF, PSNR and SSIM** — choose any combination. VMAF uses the built-in
  `vmaf_v0.6.1` model and automatically switches to `vmaf_4k_v0.6.1` for 4K sources.
- **Fast modes** — a VMAF-only preset and frame sampling (score every 2nd–5th frame) speed up
  quick iterations. Sampling is flagged because libvmaf's motion term expects consecutive
  frames, and even intervals can be less accurate.
- **Per-frame results** — interactive chart with zoom, a zoomable frame inspector that seeks
  the source and encode together, and summary statistics (mean/min/max/percentiles).
- **Run details** — expand the results panel to see decode, VMAF-wait and flush timings plus
  peak heap for the focused encode.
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

### Building the WASM core

The prebuilt core is committed under `static/cores/ffmpeg-9.0.3-libvmaf-3.2.0/`, so you only
need this if you change `core/`.

Docker Desktop must be running:

```bash
pnpm core:build
```

This builds FFmpeg 9.0.3, dav1d 1.5.5 and libvmaf 3.2.0 with Emscripten and writes
`ffwetrics-core.mjs` + `ffwetrics-core.wasm` into `static/cores/ffmpeg-9.0.3-libvmaf-3.2.0/`.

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
- Expand **Run details** below the results table to see where time went (decode, VMAF wait,
  flush) and the peak heap for the focused encode, or use `pnpm bench` as described above.

## Deployment (Netlify)

`netlify.toml` sets the build command (`pnpm build`), publishes `build/`, and applies the
COOP/COEP headers required for `SharedArrayBuffer`. The prebuilt core is committed, so Netlify
does not need Docker.

## Limitations

- Chromium only for the MVP.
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

## Licence

Application code is MIT. FFmpeg and libvmaf keep their own licences; see `core/`.
