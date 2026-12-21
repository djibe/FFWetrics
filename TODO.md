List of TODOs:

- SSIMULACRA2: <https://codecs.wiki/docs/metrics/SSIMULACRA2>, <https://codecs.wiki/docs/metrics/VMAF#comparing-to-ssimulacra2>
- <https://videoprocessing.ai/benchmarks/video-quality-metrics_both.html>
- Colorization: <https://videoprocessing.ai/benchmarks/video-colorization.html>
- Super Resolution: <https://videoprocessing.ai/benchmarks/super-resolution-metrics.html>
- Auto image AVIF/WebP near lossless quality
- Make an accessibility WCAG 2 compliance test and propose fixes
- PSNR, SSIM: coût mineur en 1080p+
- Split the UI in 4 sections using a top navigation bar: Read, Estimate (disable section), Encode (disable section) and Encoding Fidelity
  - The Encoding Fidelity section is the actual evaluation component.
  - The Read section is brand new. It allows to drag and drop or open any local media file and play it in the browser. The UI copies the usual functions of media players. Try to use standard video browser components. Generate a new ffmpeg wasm package for this task to increase codec compatibility. Is it possible to integrate only codecs not integrated by default in browser ? The behavior will be browser native playback and fallback to custom WASM for unsupported codecs. We need to play x264 and other mpeg4, mpeg2, smartphone videos. For audio: mp3, aac, ogg, vorbis, opus, flac, alac, wma, wav (if possible: Ape). For non supported audio codecs, send a warning.

## Notes
