# Builds the FFWetrics metrics core:
#   FFmpeg 9.0.3 (libavformat/libavcodec/libswscale) + libvmaf 3.2.0
#   + dav1d 1.5.5 (software AV1) + fssimu2 0.2.0 (fast SSIMULACRA2)
#   + imazen/butteraugli 0.10.0 + the XPSNR bridge, compiled to WebAssembly
#   with pthreads.
#
# Usage (from repo root):
#   docker build -f core/Dockerfile -t ffwetrics-core core
#   docker run --rm -v "%cd%/static/cores:/out" ffwetrics-core

FROM emscripten/emsdk:7.0.4

ARG FFMPEG_VERSION=9.0.3
ARG VMAF_VERSION=3.2.0
ARG DAV1D_VERSION=1.5.5
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    meson \
    ninja-build \
    pkg-config \
    xz-utils \
    xxd \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build

# ---------------------------------------------------------------------------
# libvmaf
# ---------------------------------------------------------------------------
RUN git clone --depth 1 --branch "v${VMAF_VERSION}" https://github.com/Netflix/vmaf.git vmaf

# libvmaf ships a global `swap` template in svm.cpp. With newer libc++
# that name is found via ADL for std::__split_buffer<svm_node> and makes
# `std::swap` calls ambiguous. Rename the helper to keep ADL quiet.
RUN sed -i -E 's/\bswap\(/svm_swap(/g' vmaf/libvmaf/src/svm.cpp \
    && grep -n "svm_swap" vmaf/libvmaf/src/svm.cpp | head -n 5

COPY emscripten-cross.ini /build/emscripten-cross.ini

RUN cd vmaf/libvmaf \
    && meson setup build \
      --cross-file /build/emscripten-cross.ini \
      --buildtype=release \
      --prefix=/opt/vmaf \
      -Ddefault_library=static \
      -Denable_asm=false \
      -Denable_avx512=false \
      -Denable_tests=false \
      -Denable_docs=false \
      -Denable_tools=false \
      -Denable_cuda=false \
      -Denable_nvtx=false \
      -Denable_float=false \
      -Dbuilt_in_models=true \
    && ninja -C build -j"$(nproc)" \
    && ninja -C build install

# ---------------------------------------------------------------------------
# dav1d
# ---------------------------------------------------------------------------
# FFmpeg 9.x no longer ships a software AV1 decoder: the native `av1`
# decoder only wraps hardware acceleration, which WebAssembly cannot use.
# dav1d provides the C software path FFmpeg's libdav1d wrapper expects.
RUN git clone --depth 1 --branch "${DAV1D_VERSION}" https://code.videolan.org/videolan/dav1d.git dav1d

RUN cd dav1d \
    && meson setup build \
      --cross-file /build/emscripten-cross.ini \
      --buildtype=release \
      --default-library=static \
      --prefix=/opt/dav1d \
      -Denable_asm=false \
      -Denable_tools=false \
      -Denable_tests=false \
      -Denable_examples=false \
      -Denable_docs=false \
      -Dbitdepths=8,16 \
    && ninja -C build -j"$(nproc)" \
    && ninja -C build install

# ---------------------------------------------------------------------------
# FFmpeg
# ---------------------------------------------------------------------------
RUN curl -fsSL "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" -o ffmpeg.tar.xz \
    && tar -xf ffmpeg.tar.xz \
    && mv "ffmpeg-${FFMPEG_VERSION}" ffmpeg

RUN cd ffmpeg \
    && EM_PKG_CONFIG_PATH=/opt/dav1d/lib/pkgconfig \
       emconfigure ./configure \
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
      --disable-swresample \
      --enable-avcodec \
      --enable-avformat \
      --enable-avutil \
      --enable-swscale \
      --enable-pthreads \
      --enable-static \
      --disable-shared \
      --enable-protocol=file \
      --enable-demuxer=mov,matroska,webm,avi,mpegts,flv,ogg \
      --enable-libdav1d \
      --enable-decoder=h264,hevc,vp8,vp9,libdav1d,prores,mpeg2video,mpeg4,flv \
      --enable-parser=h264,hevc,vp8,vp9,av1,mpeg4video,mpegvideo \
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

# ---------------------------------------------------------------------------
# FFWetrics bridge
# ---------------------------------------------------------------------------

# Zig 0.16.0 builds the vendored fssimu2 SSIMULACRA2 sources for the
# wasm32-emscripten target. The tarball is pinned by SHA-256. Install Zig
# before copying the sources so bridge edits do not re-download the toolchain.
ARG ZIG_VERSION=0.16.0
ARG ZIG_SHA256=70e49664a74374b48b51e6f3fdfbf437f6395d42509050588bd49abe52ba3d00
RUN curl -fsSL "https://ziglang.org/download/${ZIG_VERSION}/zig-x86_64-linux-${ZIG_VERSION}.tar.xz" -o /tmp/zig.tar.xz \
    && echo "${ZIG_SHA256}  /tmp/zig.tar.xz" | sha256sum -c - \
    && mkdir -p /opt/zig \
    && tar -xJf /tmp/zig.tar.xz -C /opt/zig --strip-components=1 \
    && rm /tmp/zig.tar.xz

# Rust builds the imazen/butteraugli crate (libjxl-compatible Butteraugli) for
# the wasm32-emscripten target. The crate is pure Rust; Rayon/AVX-512 wrappers
# are disabled in Cargo.toml and the bridge takes packed sRGB bytes directly.
ARG RUST_VERSION=1.99.0
ENV RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo
RUN curl -fsSL https://sh.rustup.rs -o /tmp/rustup.sh \
    && sh /tmp/rustup.sh -y --profile minimal --default-toolchain "${RUST_VERSION}" \
       --target wasm32-unknown-emscripten --no-modify-path \
    && rm /tmp/rustup.sh
ENV PATH="/opt/cargo/bin:${PATH}"

COPY rust /build/rust
RUN cd /build/rust/butteraugli_bridge \
    && RUSTFLAGS="-C target-feature=+simd128,+atomics,+bulk-memory" cargo build --release --locked \
       --target wasm32-unknown-emscripten \
    && cp target/wasm32-unknown-emscripten/release/libffwetrics_butteraugli_bridge.a \
       /build/libbutteraugli.a \
    && ls -lh /build/libbutteraugli.a

COPY src /build/src

# Compile the small Zig bridge around the vendored fssimu2 implementation.
# It is a static object archive linked into the Emscripten module below; the
# public fssimu2 C ABI is not used because it allocates a fresh workspace on
# every score. The bridge exposes an open/score/close context that reuses one
# Workspace across frames.
RUN /opt/zig/zig build-lib \
      -target wasm32-emscripten \
      -OReleaseFast \
      -mcpu=generic+simd128 \
      -fPIC \
      -lc \
      -I/build/src \
      --cache-dir /build/zig-cache \
      --global-cache-dir /build/zig-global \
      -femit-bin=/build/libfssimu2.a \
      /build/src/ssimu2_bridge.zig \
    && ls -lh /build/libfssimu2.a

# Emscripten sizes each pthread stack from STACK_SIZE unless
# DEFAULT_PTHREAD_STACK_SIZE is set. libvmaf's feature-extractor workers need
# far less than 8 MB; 1 MB per thread keeps heap headroom for feature buffers.
# The bridge is compiled with atomics/bulk-memory so its Rust objects are valid
# in a pthread/shared-memory module. Rust's prebuilt compiler_builtins for
# wasm32-unknown-emscripten predates that feature set, so suppress wasm-ld's
# per-object feature compatibility check; the final module still gets its
# feature set from these em++ flags, and those prebuilt objects contain no
# atomics or bulk-memory instructions of their own.
RUN mkdir -p /out \
    && em++ \
      -O3 \
      -msimd128 \
      -pthread \
      -Wl,--no-check-features \
      -std=c++17 \
      -I/opt/ffmpeg/include \
      -I/opt/vmaf/include \
      /build/src/fw_core.cpp \
      /build/src/xpsnr.c \
      /build/libfssimu2.a \
      /build/libbutteraugli.a \
      /opt/ffmpeg/lib/libavformat.a \
      /opt/ffmpeg/lib/libavcodec.a \
      /opt/ffmpeg/lib/libswscale.a \
      /opt/ffmpeg/lib/libavutil.a \
      /opt/vmaf/lib/libvmaf.a \
      /opt/dav1d/lib/libdav1d.a \
      -lm \
      -lembind \
      -sMODULARIZE=1 \
      -sEXPORT_ES6=1 \
      -sEXPORT_NAME=createFFWetricsCore \
      -sENVIRONMENT=worker \
      -sNO_EXIT_RUNTIME=1 \
      -sALLOW_MEMORY_GROWTH=1 \
      -sMEMORY_GROWTH_LINEAR_STEP=268435456 \
      -sGROWABLE_ARRAYBUFFERS=1 \
      -sINITIAL_MEMORY=536870912 \
      -sMAXIMUM_MEMORY=2147483648 \
      -sPTHREAD_POOL_SIZE=8 \
      -sPTHREAD_POOL_SIZE_STRICT=0 \
      -sSTACK_SIZE=8388608 \
      -sDEFAULT_PTHREAD_STACK_SIZE=1048576 \
      -sWASM_BIGINT=1 \
      -sFORCE_FILESYSTEM=1 \
      -sASSERTIONS=0 \
      -sEXPORTED_FUNCTIONS=_malloc,_free \
      -sEXPORTED_RUNTIME_METHODS=FS,HEAP32,HEAPU8,WORKERFS \
      --js-library /emsdk/upstream/emscripten/src/lib/libworkerfs.js \
      -o /out/ffwetrics-core.mjs \
    && ls -lh /out

FROM scratch AS artifacts
COPY --from=0 /out/ /
