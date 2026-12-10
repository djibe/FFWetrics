# FFWetrics

Browser-only video quality metrics, inspired by [FFMetrics](https://github.com/fifonik/FFMetrics).

Drop one reference video and any number of encodes, trim the range you care about, and score
**VMAF**, **PSNR** and **SSIM** frame by frame. Everything runs locally in the browser — no
uploads, no backend, no analytics.

![FFWetrics](test-media/smoke.png)

## What it does

- **Real metrics, not estimates** — a custom WebAssembly core built from
  **FFmpeg 9.0.2** (`libavformat`, `libavcodec`, `libswscale`) and **libvmaf 3.2.0**.
- **1 source + N encodes** — encodes are analysed sequentially to keep memory bounded.
- **Trim start/end** — the intro/outro is skipped without re-encoding; frames are paired by
  presentation timestamp.
- **VMAF, PSNR and SSIM** — choose any combination. VMAF uses the built-in
  `vmaf_v0.6.1` model and automatically switches to `vmaf_4k_v0.6.1` for 4K sources.
- **Per-frame results** — interactive chart with zoom, a frame inspector that seeks the source
  and encode together, and summary statistics (mean/min/max/percentiles).
- **Export** — per-frame CSV and a JSON summary.
- **Automatic normalisation** — encodes are scaled to the source resolution and converted to
  8-bit YUV 4:2:0. FPS, duration, resolution and colour-range mismatches are reported as notices.

## Requirements

- **Chromium** (Chrome/Edge). The core uses `SharedArrayBuffer` + pthreads, so the page must be
  served with cross-origin isolation headers (already configured for dev, preview and Netlify).
- A desktop-class machine; 1080p / ~15 minutes is the target workload.

## Development

```bash
pnpm install
pnpm dev
```

Open http://localhost:5173.

### Building the WASM core

The prebuilt core is committed under `static/cores/ffmpeg-9.0.2-libvmaf-3.2.0/`, so you only
need this if you change `core/`.

Docker Desktop must be running:

```bash
pnpm core:build
```

This builds FFmpeg 9.0.2 and libvmaf 3.2.0 with Emscripten and writes
`ffwetrics-core.mjs` + `ffwetrics-core.wasm` into `static/cores/ffmpeg-9.0.2-libvmaf-3.2.0/`.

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
- The C++ bridge (`core/src/fw_core.cpp`) decodes both streams, scales frames with
  `libswscale`, and feeds `VmafPicture`s straight to `libvmaf` — no temporary YUV files.
- Progress is posted from inside the decoding loop; cancellation uses an
  `Atomics`-backed flag in shared memory.
- Per-frame scores are read after `vmaf_read_pictures` is flushed, which is required when
  libvmaf runs with multiple threads.

## Deployment (Netlify)

`netlify.toml` sets the build command (`pnpm build`), publishes `build/`, and applies the
COOP/COEP headers required for `SharedArrayBuffer`. The prebuilt core is committed, so Netlify
does not need Docker.

## Limitations

- Chromium only for the MVP.
- 8-bit YUV 4:2:0 pipeline; 10-bit/HDR input is converted and flagged, not measured natively.
- Frame pairing is by index/time, not by content; fps or duration mismatches produce a notice.
- VMAF models are the ones built into libvmaf (no external model files).

## Licence

Application code is MIT. FFmpeg and libvmaf keep their own licences; see `core/`.
