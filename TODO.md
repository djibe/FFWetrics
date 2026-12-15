List of TODOs:

- Encoded video, counts 0 frames every time
- PSNR, SSIM: coût mineur en 1080p+
- at 1080p, 85–90 % of the run is waiting for libvmaf feature extraction
- Split the UI in 3 sections: Read, Encode (disabled section) and Measure
  - The Measure section is the actual evaluation component.
  - The Read section is brand new. It allows to drag and drop or open any local media file and play it in the browser. The UI copies the usual functions of media players. Try to use standard video browser components. Evaluate if a new ffmpeg wasm package is suitable rather than using the existing one. We need to play x264 and other mpeg4, mpeg2. For audio: mp3, aac, ogg, vorbis, opus, flac, alac, wma, wav (if possible: Ape). For non supported audio codecs, send a warning.
