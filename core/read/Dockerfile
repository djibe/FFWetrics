# Builds the FFWetrics reader core: a deliberately small FFmpeg 9.0.3 build
# (demuxers, parsers, decoders, swscale and swresample) used only as the
# compatibility playback fallback in the Read section.
#
# Usage (from repo root):
#   pnpm core:read:build

FROM emscripten/emsdk:7.0.4

ARG FFMPEG_VERSION=9.0.3
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    xz-utils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build

RUN curl -fsSL "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" -o ffmpeg.tar.xz \
    && tar -xf ffmpeg.tar.xz \
    && mv "ffmpeg-${FFMPEG_VERSION}" ffmpeg

# The reader never encodes, muxes, filters or accesses the network. Keep the
# modern profile/platform-gap decoders (H.264, HEVC) alongside the legacy
# codecs browsers do not ship, plus the audio decoders needed when a file takes
# the whole-file compatibility path. VP8/VP9/AV1 stay browser-native.
RUN cd ffmpeg \
    && emconfigure ./configure \
      --prefix=/opt/ffmpeg \
      --target-os=none \
      --arch=x86_32 \
      --enable-cross-compile \
      --disable-asm \
      --disable-stripping \
      --disable-programs \
      --disable-doc \
      --disable-debug \
      --disable-runtime-cpudetect \
      --disable-autodetect \
      --disable-network \
      --disable-everything \
      --disable-avdevice \
      --disable-avfilter \
      --enable-avcodec \
      --enable-avformat \
      --enable-avutil \
      --enable-swscale \
      --enable-swresample \
      --enable-pthreads \
      --enable-static \
      --disable-shared \
      --enable-protocol=file \
      --enable-demuxer=mov,matroska,avi,mpegps,mpegts,flv,ogg,asf,mp3,wav,flac,aac,ape,aiff,amr,wv,mpegvideo,m4v,h264,hevc,vc1,mjpeg \
      --enable-decoder=h264,hevc,mpeg1video,mpeg2video,mpeg4,msmpeg4v1,msmpeg4v2,msmpeg4,wmv1,wmv2,wmv3,vc1,prores,flv,mjpeg,h263,h263p,aac,aac_latm,mp3,mp2,mp1,vorbis,opus,flac,alac,wmav1,wmav2,wmapro,wmalossless,ape,ac3,eac3,dca,amrnb,amrwb,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_f64le,pcm_u8,pcm_s8,pcm_alaw,pcm_mulaw,pcm_s16be,pcm_s24be,pcm_s32be,pcm_f32be,pcm_f64be,adpcm_ima_wav,adpcm_ms,adpcm_ima_qt \
      --enable-parser=h264,hevc,mpeg4video,mpegvideo,vc1,flac,aac,aac_latm,opus,vorbis,mjpeg,h263,mpegaudio,ac3,dca \
      --nm=emnm \
      --ar=emar \
      --ranlib=emranlib \
      --cc=emcc \
      --cxx=em++ \
      --dep-cc=emcc \
      --extra-cflags="-O3 -msimd128 -pthread" \
      --extra-ldflags="-O3 -msimd128 -pthread" \
    && emmake make -j"$(nproc)" \
    && emmake make install

COPY read/src /build/src

RUN mkdir -p /out \
    && em++ \
      -O3 \
      -msimd128 \
      -pthread \
      -std=c++17 \
      -I/opt/ffmpeg/include \
      /build/src/reader.cpp \
      /opt/ffmpeg/lib/libavformat.a \
      /opt/ffmpeg/lib/libavcodec.a \
      /opt/ffmpeg/lib/libswresample.a \
      /opt/ffmpeg/lib/libswscale.a \
      /opt/ffmpeg/lib/libavutil.a \
      -lm \
      -sMODULARIZE=1 \
      -sEXPORT_ES6=1 \
      -sEXPORT_NAME=createFFWetricsReader \
      -sENVIRONMENT=worker \
      -sNO_EXIT_RUNTIME=1 \
      -sALLOW_MEMORY_GROWTH=1 \
      -sMEMORY_GROWTH_LINEAR_STEP=67108864 \
      -sGROWABLE_ARRAYBUFFERS=1 \
      -sINITIAL_MEMORY=268435456 \
      -sMAXIMUM_MEMORY=1073741824 \
      -sPTHREAD_POOL_SIZE=4 \
      -sPTHREAD_POOL_SIZE_STRICT=0 \
      -sSTACK_SIZE=8388608 \
      -sDEFAULT_PTHREAD_STACK_SIZE=1048576 \
      -sWASM_BIGINT=1 \
      -sFORCE_FILESYSTEM=1 \
      -sASSERTIONS=0 \
      -sEXPORTED_FUNCTIONS=_malloc,_free,_fw_read_probe,_fw_read_version,_fw_reader_open,_fw_reader_close,_fw_reader_error,_fw_reader_seek,_fw_reader_next_video,_fw_reader_video_data,_fw_reader_video_size,_fw_reader_video_width,_fw_reader_video_height,_fw_reader_video_color_space,_fw_reader_video_pts,_fw_reader_video_duration,_fw_reader_next_audio,_fw_reader_audio_data,_fw_reader_audio_frames,_fw_reader_audio_pts \
      -sEXPORTED_RUNTIME_METHODS=FS,HEAPU8,HEAPF32,WORKERFS,UTF8ToString,stringToNewUTF8 \
      --js-library /emsdk/upstream/emscripten/src/lib/libworkerfs.js \
      -o /out/ffwetrics-read.mjs \
    && ls -lh /out

FROM scratch AS artifacts
COPY --from=0 /out/ /
