List of TODOs:

- Lighthouse
- When dropping the encoded video, Encoded video displays 0 frames every time
- PSNR, SSIM: coût mineur en 1080p+
- Split the UI in 3 sections: Read, Encode (disabled section) and Measure
  - The Measure section is the actual evaluation component.
  - The Read section is brand new. It allows to drag and drop or open any local media file and play it in the browser. The UI copies the usual functions of media players. Try to use standard video browser components. Evaluate if a new ffmpeg wasm package is suitable rather than using the existing one. We need to play x264 and other mpeg4, mpeg2. For audio: mp3, aac, ogg, vorbis, opus, flac, alac, wma, wav (if possible: Ape). For non supported audio codecs, send a warning.

## Notes

### Threads

ses_d8c2a0e91ffeZBm9QK3dybF3a5

Recommendation:

- If the goal is minimum time to first metric result, keep an eager pool; the preload + mount-time boot already hides it well. If we want fewer idle threads, a small pool (e.g., 2) plus on-demand growth is a compromise.
- If the goal is adaptive thread counts / less low-end overhead, lazy pooling is the cleaner approach; just benchmark setupMs, time-to-first-result, and core-ready time before/after rather than assuming it’s a free win.
- Either way, measure the actual cost: compare (a) ready time from navigation, (b) first-run wall time and setupMs, and (c) second-run time. That will show whether worker creation is ~100 ms or ~400 ms here.
