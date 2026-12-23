# AGENTS.md

Guidance for AI coding agents working in this repository.

## Project

FFWetrics is a browser-only video quality metrics tool inspired by FFMetrics. A user drops
one reference video plus any number of encodes, optionally trims the range, and gets per-frame
**VMAF**, **SSIMULACRA2 (fast)**, **Butteraugli**, **PSNR**, **SSIM**, **MS-SSIM** and
**XPSNR**. Everything
runs locally in the browser; there is no backend, no upload and no analytics.

- Stack: SvelteKit 3, Svelte 5 (runes), TypeScript (strict), Vite 8, Tailwind CSS 4,
  Vitest, Playwright.
- Rendering: static SPA (`adapter-static`, `prerender = true`, `ssr = false`).
- Package manager: `pnpm` (do not use npm/yarn to install).
- Metrics core: a committed Emscripten/WebAssembly build of FFmpeg 9.0.3 +
  libvmaf 3.2.0 + dav1d 1.5.5 + fssimu2 0.2.0 (compiled with Zig 0.16.0) with pthreads.
  dav1d is the software AV1 decoder; FFmpeg 9's native `av1` decoder only wraps hardware
  acceleration and must not be enabled.

Read `README.md` for the user-facing description and `core/Dockerfile` for exact core
build flags.

## Commands

Run from the repository root.

```bash
pnpm install          # install dependencies
pnpm dev              # dev server on http://localhost:5173
pnpm build            # production build into build/
pnpm preview          # serve the production build
pnpm check            # svelte-kit sync + svelte-check (types/Svelte diagnostics)
pnpm test:unit        # Vitest (run once: pnpm test:unit -- --run)
pnpm test:e2e         # Playwright (installs browsers, builds + previews, runs *.e2e.ts)
pnpm test             # unit then e2e
pnpm core:build       # rebuild the WASM core (requires Docker Desktop)
```

Manual end-to-end smoke test (uses clips in `test-media/`):

```bash
pnpm build && pnpm preview    # terminal 1
node scripts/smoke.mjs        # terminal 2 (BASE_URL overrides http://localhost:4173)
```

Performance measurement (Lighthouse runs against the preview build; no internet is
required for Lighthouse itself):

```bash
pnpm build && pnpm preview    # terminal 1
pnpm perf                     # mobile preset, writes .lighthouse/mobile.json
pnpm perf:desktop             # desktop preset, writes .lighthouse/desktop.json
```

- Run 3–5 times and compare medians; single runs vary by several points.
- Keep conditions consistent: same network state (the Google Fonts request fails offline
  and falls back to the local fallback font), cold browser profile per run.
- Reports go to the git-ignored `.lighthouse/` directory. `scripts/perf.mjs` uses
  `CHROME_PATH` when set, otherwise Playwright's bundled Chromium (the system Chrome can be
  newer than Lighthouse supports and fail tracing with `NO_NAVSTART`).

Only rebuild a core when changing `core/`; the prebuilt artifacts are committed so normal
development and Netlify deploys do not need Docker. `pnpm core:read:build` rebuilds only the Read
compatibility core.

## Repository layout

```
src/
  routes/                 SvelteKit entry
    +layout.svelte        app shell: browser notice, top navigation, theme, footer
    +layout.ts            prerender = true
    +page.svelte          Encoding Fidelity route (/)
    play/+page.svelte     Play route (/play; /read redirects here)
  lib/
    app.svelte.ts         AppStore: reactive UI state and run orchestration
    engine.ts             MetricsEngine: worker lifecycle, messaging, probe/run/cancel
    metrics.ts            metric defs, stats, CSV/JSON export, chart series
    format.ts             display formatters
    media.ts              File -> MediaItem helpers and validation
    types.ts              shared domain types
    read/                 Read player: capability planner, reader engine client, YUV renderer, types
    workers/
      metrics.worker.ts   dedicated worker: loads WASM core, mounts files, calls fw_*
      read.worker.ts      reader worker: probe + pull video/audio frames from the reader core
    components/           Svelte 5 components (EncodingFidelity, ReadSection, CompatPlayer, etc.)
core/
  Dockerfile              Emscripten build of FFmpeg + dav1d + libvmaf + fssimu2 + butteraugli + bridge
  src/fw_core.cpp         C++ bridge: fw_probe, fw_analyze, fw_set_cancel_ptr
  src/xpsnr.c / xpsnr.h   XPSNR port of FFmpeg vf_xpsnr (8-bit YUV 4:2:0, LGPL-2.1+)
  src/ssimu2_bridge.zig   Zig C ABI around fssimu2 with a reusable per-run workspace
  src/ssimu2_bridge.h     C ABI header for the SSIMULACRA2 bridge
  src/fssimu2/            vendored unmodified fssimu2 0.2.0 sources (Apache-2.0)
  src/butteraugli_bridge.h C ABI header for the Butteraugli bridge
  rust/butteraugli_bridge/ Rust staticlib around imazen/butteraugli 0.10.0 (BSD-3-Clause)
  read/Dockerfile         Emscripten build of the selective FFmpeg reader core
  read/src/reader.cpp     pull API: probe, seek, next video frame (NV12), next audio chunk (f32)
  emscripten-cross.ini    meson cross file for libvmaf and dav1d
static/cores/ffmpeg-9.0.3-libvmaf-3.2.0/
                          committed ffwetrics-core.mjs + .wasm (do not hand-edit)
static/cores/ffmpeg-9.0.3-read/
                          committed ffwetrics-read.mjs + .wasm (do not hand-edit)
scripts/smoke.mjs         full browser smoke run against a preview build
scripts/perf.mjs          Lighthouse performance run against a preview build (.lighthouse/)
test-media/               small clips used by smoke/e2e
```

Import shared code through the `#lib/*` alias (e.g. `import { formatBytes } from '#lib/format'`).

## Architecture notes

- UI state lives in `src/lib/app.svelte.ts` as a single reactive class using Svelte 5 runes
  (`$state`, `$derived`, `$derived.by`). Components receive props/callbacks; there are no
  Svelte stores.
- `MetricsEngine` (`src/lib/engine.ts`) owns the worker. It posts `init`, `probe` and
  `analyze` messages and resolves pending promises from typed worker messages. There is at
  most one analysis in flight.
- The worker loads `ffwetrics-core.mjs` from `static/cores/...`, allocates a 4-byte cancel
  flag, and exposes the core's `SharedArrayBuffer`. Cancellation is an `Atomics` flag read
  by the C++ decode loop; progress is posted from inside that loop.
- Media files are mounted through Emscripten `WORKERFS`, so bytes stay on disk and are read
  lazily. Do not copy whole files into the WASM heap.
- The C++ bridge decodes both streams, scales with `libswscale`, and feeds `VmafPicture`s
  directly to libvmaf. No temporary YUV files.
- Encodes are analysed sequentially to keep memory bounded. Per-frame scores are read after
  the libvmaf flush, which is required for multithreaded runs.
- XPSNR is computed inline in the decode loop right after `sws_scale`, directly from the
  8-bit Y/U/V planes (no libvmaf extractor exists for it). The per-frame luma score is
  emitted in `frames[].xpsnr`; the pooled sqrt-mean-root luma average over reported frames
  is `result.xpsnrAverage`. Its temporal history (two luma frames; `diff1st` below 32 fps,
  `diff2nd` at >=32 fps per FFmpeg's integer-truncated frame rate) must advance on every
  decoded frame even when `frameStep` skips reporting, while only reported frames enter the
  pooled average. `xpsnr_frame` operates on arbitrary strides and clamps edge reads for odd
  dimensions; keep the constants and weighting rules aligned with FFmpeg 9.0.3 `vf_xpsnr.c`.
- SSIMULACRA2 (fast) is not an upstream libvmaf feature: `core/src/ssimu2_bridge.zig` wraps the
  vendored fssimu2 0.2.0 implementation with one reusable workspace per run, and `fw_core.cpp`
  converts each reported frame's scaled 8-bit YUV 4:2:0 picture to packed sRGB RGB24 through
  `libswscale` using the stream matrix/range (defaulting to BT.709 limited). It is a fast
  derivative, not numerically identical to reference SSIMULACRA2; 100 = identical and scores may
  be negative. It is stateless, so only frames reported by `frameStep` are scored. It is off by
  default, warns for HDR/wide-gamut input, and is skipped with a notice above ~6 MP because its
  ~92 bytes/pixel workspace plus RGB buffers (~100 bytes/pixel total) would not safely coexist
  with libvmaf in the 2 GB WASM heap. Keep the vendored fssimu2 sources unmodified and preserve
  its LICENSE/NOTICE. `fw_analyze` takes `do_ssimulacra2` immediately after `do_vmaf`; keep the
  worker and core ABI in sync.
- Butteraugli uses the pure-Rust `imazen/butteraugli` 0.10.0 crate via
  `core/rust/butteraugli_bridge/`, compiled as a static library for `wasm32-unknown-emscripten`
  and linked into the core. It reuses the same packed sRGB RGB24 conversion as SSIMULACRA2 and is
  called only for reported frames (stateless). It is lower-is-better, libjxl-compatible, and its
  score is resolution-dependent. Rayon/imgref/AVX-512 features are disabled; retained scratch is
  zero. `fw_analyze` takes `do_butteraugli` immediately after `do_ssimulacra2`; keep the worker
  and core ABI in sync. The UI places Butteraugli directly after SSIMULACRA2, off by default.
- MS-SSIM is not a custom port: it registers libvmaf 3.2's built-in `float_ms_ssim`
  extractor (`float_ms_ssim` feature score, luma-only, linear 0-1). It needs at least
  176x176 pixels because of the five Gaussian-window scales; smaller inputs are skipped with
  a warning and null scores. It has no temporal state, so frame sampling needs no special
  handling. `fw_analyze` takes `do_msssim` between `do_ssim` and `do_xpsnr`; keep the worker
  and core ABI in sync.
- The pipeline is 8-bit YUV 4:2:0; higher bit depth/HDR input is converted and reported as a
  warning rather than measured natively.

## Conventions

- Formatting matches the existing code: tabs for indentation, single quotes, semicolons,
  trailing commas where the codebase already uses them. There is no Prettier/ESLint config;
  keep diffs consistent with surrounding files.
- TypeScript is strict. Prefer explicit domain types from `src/lib/types.ts` and avoid `any`.
- Svelte components use runes and `$props()`. Do not introduce legacy reactive syntax
  (`export let`, `$:`) or Svelte stores.
- Keep decoding/metric work inside the worker; the main thread handles UI only.
- Unit tests live beside modules as `*.spec.ts` (Vitest, Node environment). Browser flows use
  `*.e2e.ts` (Playwright). Export/stat logic belongs in pure functions in `metrics.ts`/
  `format.ts` so it stays testable.
- User-visible strings and formatting go through `format.ts` helpers where they exist.
- Theme: `system | light | dark` lives in `src/lib/theme.ts` (pure helpers) and
  `src/lib/theme.svelte.ts` (store); the pre-paint script in `src/app.html` applies it before
  first render. Colors must come from the tokens in `src/routes/layout.css` — do not add
  hardcoded hex/rgba values in components. Canvas-based colors (uPlot) are stored as
  `var(--token)` and resolved with `cssColor()` at draw time.
- Never hand-edit generated core artifacts in `static/cores/`; change `core/` and run
  `pnpm core:build`.

## Environment gotchas

- `SharedArrayBuffer`/pthreads require cross-origin isolation. `vite.config.ts` sets
  COOP/COEP for dev and preview; `netlify.toml` sets them in production. If the engine fails
  to start locally, check those headers first.
- Chromium is the supported browser for the current MVP.
- `typescript` stays on 6.x, which is what SvelteKit 3 supports. TypeScript 7's native build
  no longer exposes the classic Compiler API, so `svelte-kit sync` and `svelte-check` need
  7.1+ (or the `@typescript/native` alias plus `svelte-check --tsgo`). Do not bump it as a
  routine dependency update.
- `lucide-svelte` is deprecated; icons come from `@lucide/svelte` (same icon names).
- The core is memory-hungry: `INITIAL_MEMORY` 512 MB, growable to 2 GB. libvmaf allocates
  feature buffers per thread at the source resolution, so `fw_core.cpp` caps the VMAF thread
  count by resolution (8 at ≤1080p, 4 at 1440p, 2 at 4K, 1 for 4K 10-bit) and refuses
  inputs above ~30 MP. Pthreads use 1 MB stacks (`DEFAULT_PTHREAD_STACK_SIZE` in
  `core/Dockerfile`) instead of inheriting the 8 MB main stack, leaving heap for feature
  buffers. Keep that budget in mind when changing `ALLOW_MEMORY_GROWTH`,
  `MAXIMUM_MEMORY` or the thread policy; an OOM abort kills the worker and the engine has to
  recreate it.
- `fw_analyze` feeds libvmaf through its preallocated picture pool (`vmaf_preallocate_pictures`
  + `vmaf_fetch_preallocated_picture`). libvmaf's thread-pool queue is unbounded —
  `vmaf_read_pictures()` only enqueues — so fetching a pool picture, which blocks while the
  pool is empty, is what keeps only ~`n_threads` frame pairs in flight. Without it, every
  decoded frame is queued as two full-size YUV pictures (~6 MB per 1080p frame) and the heap is
  exhausted mid-clip with "Could not allocate encoded VMAF picture". Do not go back to a plain
  `vmaf_picture_alloc` per frame unless another form of backpressure is added.
- XPSNR state is allocated only when `do_xpsnr` is set and freed before `fw_analyze` builds
  the JSON. It holds two 8-bit luma history planes (2 bytes per luma sample) plus per-block
  SSE/weight arrays; at 4K that is ~17 MB of history, so keep it out of the always-allocated
  path. The worker and `fw_analyze` signature changed together; never mix a stale core build
  with the current worker.
- SSIMULACRA2 workspace state is allocated only when `do_ssimulacra2` is set and freed after
  the decode loop, before scoring/JSON; on top of its ~92 bytes/pixel it adds two RGB24 buffers
  (6 bytes/pixel). Keep it opt-in and keep the ~6 MP safety guard (above ~100 bytes/pixel * 6 MP
  plus libvmaf would risk a 2 GB heap abort at 4K). Also keep the YUV→RGB range convention
  aligned with FFmpeg: `sws_setColorspaceDetails` takes 1 = full/JPEG, 0 = limited/MPEG.
- Butteraugli allocates whole-frame float working planes per call (roughly 125 bytes/pixel at
  1080p, about 1 GB at 4K) and frees them before scoring the next frame. It is admitted only up to
  ~4 MP alone and ~3 MP when SSIMULACRA2's workspace is also active; above those limits it is
  skipped with a warning. The shared two-RGB24-buffer allocation is kept while either metric is
  enabled and released after the decode loop. Never relax these guards without measuring peak
  heap alongside libvmaf and SSIMULACRA2 in the 2 GB heap.
- MS-SSIM (`float_ms_ssim`) holds two float luma planes per extractor context plus temporary
  downsampled float images (~10.7 bytes per pixel per in-flight frame), so enabling it with
  SSIM adds substantial heap pressure at 1080p and above. It is off by default; watch the
  peak heap if changing its defaults or the thread budget.
- `core:build` and `core:read:build` require Docker Desktop and write directly to `static/cores/`;
  expect large binary diffs when a core changes.
- The core files keep fixed names. `vite.config.ts` hashes each core pair into
  `__FFWETRICS_CORE_HASH__` / `__FFWETRICS_READ_CORE_HASH__` and the engines load them from
  `cores/<hash>/ffmpeg-.../`; a path segment is used so Emscripten's pthread workers keep the hash
  when they resolve the glue relative to `import.meta.url`. Dev/preview middleware rewrite the
  versioned paths to the committed static files (`netlify.toml` does the same in production);
  dev serves `/cores/` with `no-cache` while preview/production keep `immutable`. After rebuilding
  a core, restart `pnpm dev` so the hash is recomputed. Never mix artifacts from different builds:
  embind bakes invoker signatures into the glue, and a mismatch fails with
  `invokerFactory is not a function`.
- The Play section owns a second, independent worker/core (`ffwetrics-read`) so it never loads
  the metrics core. `src/lib/read/plan.ts` is the pure native-vs-compat capability planner; native
  playback uses `<video>/<audio controls>`, compatibility playback uses `CompatPlayer.svelte`
  (WebGL2 NV12 renderer + Web Audio scheduling + worker-pulled frame/audio queues). The compat
  pipeline is whole-file; unsupported audio is dropped with a warning rather than mixing native
  video with WASM audio. H.264 and HEVC decoders are included for profile/platform gaps; VP8/VP9/AV1
  stay native-only. The reader Dockerfile also needs the raw elementary-stream demuxers (mpegvideo,
  m4v, h264, hevc, vc1, mjpeg) as probe providers, otherwise MPEG-PS streams lose their video
  stream during probing. `Reader::open`/`fw_read_probe` run from an Emscripten worker and suppress
  FFmpeg console logging; the bridge returns NV12 video (8-bit SDR) and 48 kHz stereo float audio.
  Keep `src/lib/workers/read.worker.ts`, `src/lib/read/readEngine.ts`, and the bridge ABI in sync.

## Verification checklist

- Logic/type change: `pnpm check` and `pnpm test:unit`.
- UI or worker change: also run `pnpm test:e2e` (or the manual smoke run).
- Core change: rebuild with `pnpm core:build` (metrics) or `pnpm core:read:build` (Play), then run
  the tests against a fresh `pnpm build && pnpm preview`.
