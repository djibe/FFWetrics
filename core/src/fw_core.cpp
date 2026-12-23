// FFWetrics metrics core
// ----------------------
// FFmpeg 9.0.3 libraries + libvmaf 3.2.0, compiled to WebAssembly.
//
// The core exposes a small blocking API to the browser worker:
//   fw_probe(path) -> JSON
//   fw_analyze(ref, dist, start, end, vmaf, ssimulacra2, butteraugli, psnr, ssim, msssim, xpsnr, model, step, threads) -> JSON
//   fw_set_cancel_ptr(ptr)
//
// Frames are decoded, scaled, and fed to libvmaf without writing temporary
// YUV files. Input files are mounted through Emscripten WORKERFS by the JS
// worker, so they stay on disk and are read lazily.

#include <emscripten/bind.h>
#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <emscripten/heap.h>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/avutil.h>
#include <libavutil/error.h>
#include <libavutil/imgutils.h>
#include <libavutil/pixdesc.h>
#include <libavutil/pixfmt.h>
#include <libswscale/swscale.h>
#include <libvmaf/libvmaf.h>
}

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iomanip>
#include <sstream>
#include <string>
#include <vector>

#include "butteraugli_bridge.h"
#include "ssimu2_bridge.h"
#include "xpsnr.h"

// ---------------------------------------------------------------------------
// Cancellation + progress
// ---------------------------------------------------------------------------

static int *g_cancel_ptr = nullptr;

static bool is_cancelled() {
    return g_cancel_ptr != nullptr && *g_cancel_ptr != 0;
}

// Monotonic wall-clock time in milliseconds. Used only for the per-run stage
// breakdown reported in the result JSON; the analysis itself is unchanged.
static double now_ms() {
    return emscripten_get_now();
}

EM_JS(void, fw_emit_progress, (int current, int total), {
    if (typeof self !== 'undefined' && self.postMessage) {
        self.postMessage({ type: 'fw-progress', current: current, total: total });
    }
});

// ---------------------------------------------------------------------------
// JSON helpers
// ---------------------------------------------------------------------------

static std::string json_escape(const std::string &value) {
    std::ostringstream out;
    for (unsigned char c : value) {
        switch (c) {
        case '"': out << "\\\""; break;
        case '\\': out << "\\\\"; break;
        case '\b': out << "\\b"; break;
        case '\f': out << "\\f"; break;
        case '\n': out << "\\n"; break;
        case '\r': out << "\\r"; break;
        case '\t': out << "\\t"; break;
        default:
            if (c < 0x20) {
                out << "\\u" << std::hex << std::setw(4) << std::setfill('0')
                    << static_cast<int>(c) << std::dec;
            } else {
                out << static_cast<char>(c);
            }
        }
    }
    return out.str();
}

static std::string json_string(const std::string &value) {
    return "\"" + json_escape(value) + "\"";
}

static std::string json_number(double value, int precision = 6) {
    if (!std::isfinite(value)) {
        return "null";
    }
    std::ostringstream out;
    out << std::fixed << std::setprecision(precision) << value;
    return out.str();
}

static std::string json_bool(bool value) {
    return value ? "true" : "false";
}

static std::string error_json(const std::string &message) {
    return "{\"ok\":false,\"error\":" + json_string(message) + "}";
}

static std::string av_error_string(int error_code) {
    char buffer[AV_ERROR_MAX_STRING_SIZE] = {0};
    av_strerror(error_code, buffer, sizeof(buffer));
    return std::string(buffer);
}

// ---------------------------------------------------------------------------
// Media probing
// ---------------------------------------------------------------------------

struct VideoInfo {
    int width = 0;
    int height = 0;
    double fps = 0.0;
    double duration = 0.0;
    double bitrate = 0.0;
    int bit_depth = 0;
    int64_t frames = 0;
    std::string codec;
    std::string pixel_format;
    std::string color_range;
    int color_range_code = AVCOL_RANGE_UNSPECIFIED;
    int color_space_code = AVCOL_SPC_UNSPECIFIED;
    int color_transfer_code = AVCOL_TRC_UNSPECIFIED;
    int color_primaries_code = AVCOL_PRI_UNSPECIFIED;
    std::string container;
};

static double stream_duration(AVFormatContext *fmt, AVStream *stream) {
    if (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0) {
        return static_cast<double>(fmt->duration) / AV_TIME_BASE;
    }
    if (stream->duration != AV_NOPTS_VALUE && stream->duration > 0) {
        return static_cast<double>(stream->duration) * av_q2d(stream->time_base);
    }
    return 0.0;
}

static double stream_fps(AVFormatContext *fmt, AVStream *stream) {
    AVRational rate = av_guess_frame_rate(fmt, stream, nullptr);
    if (rate.num > 0 && rate.den > 0) {
        return av_q2d(rate);
    }
    if (stream->avg_frame_rate.num > 0 && stream->avg_frame_rate.den > 0) {
        return av_q2d(stream->avg_frame_rate);
    }
    return 0.0;
}

static bool probe_file(const std::string &path, VideoInfo &info, std::string &error) {
    AVFormatContext *fmt = nullptr;
    int ret = avformat_open_input(&fmt, path.c_str(), nullptr, nullptr);
    if (ret < 0) {
        error = "Could not open video: " + av_error_string(ret);
        return false;
    }

    ret = avformat_find_stream_info(fmt, nullptr);
    if (ret < 0) {
        error = "Could not read stream info: " + av_error_string(ret);
        avformat_close_input(&fmt);
        return false;
    }

    int stream_index = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    if (stream_index < 0) {
        error = "No video stream found";
        avformat_close_input(&fmt);
        return false;
    }

    AVStream *stream = fmt->streams[stream_index];
    AVCodecParameters *codecpar = stream->codecpar;
    const AVPixFmtDescriptor *desc = av_pix_fmt_desc_get(static_cast<AVPixelFormat>(codecpar->format));

    info.width = codecpar->width;
    info.height = codecpar->height;
    info.fps = stream_fps(fmt, stream);
    info.duration = stream_duration(fmt, stream);
    info.bitrate = fmt->bit_rate > 0 ? static_cast<double>(fmt->bit_rate)
                                     : static_cast<double>(codecpar->bit_rate);
    info.bit_depth = desc && desc->comp[0].depth > 0 ? desc->comp[0].depth : 8;
    info.frames = stream->nb_frames > 0 ? stream->nb_frames : 0;
    info.codec = avcodec_get_name(codecpar->codec_id);
    const char *pix_fmt_name = av_get_pix_fmt_name(static_cast<AVPixelFormat>(codecpar->format));
    info.pixel_format = pix_fmt_name ? pix_fmt_name : "unknown";
    const char *range_name = av_color_range_name(codecpar->color_range);
    info.color_range = range_name ? range_name : "unknown";
    info.color_range_code = codecpar->color_range;
    info.color_space_code = codecpar->color_space;
    info.color_transfer_code = codecpar->color_trc;
    info.color_primaries_code = codecpar->color_primaries;
    info.container = fmt->iformat && fmt->iformat->name ? fmt->iformat->name : "unknown";

    avformat_close_input(&fmt);
    return true;
}

static std::string video_info_json(const VideoInfo &info) {
    std::ostringstream out;
    out << "{";
    out << "\"width\":" << info.width << ",";
    out << "\"height\":" << info.height << ",";
    out << "\"fps\":" << json_number(info.fps, 4) << ",";
    out << "\"duration\":" << json_number(info.duration, 4) << ",";
    out << "\"bitrate\":" << json_number(info.bitrate, 0) << ",";
    out << "\"bitDepth\":" << info.bit_depth << ",";
    out << "\"frames\":" << info.frames << ",";
    out << "\"codec\":" << json_string(info.codec) << ",";
    out << "\"pixelFormat\":" << json_string(info.pixel_format) << ",";
    out << "\"colorRange\":" << json_string(info.color_range) << ",";
    out << "\"container\":" << json_string(info.container);
    out << "}";
    return out.str();
}

// ---------------------------------------------------------------------------
// Streaming frame reader
// ---------------------------------------------------------------------------

class FrameReader {
public:
    ~FrameReader() { close(); }

    bool open(const std::string &path, double start, double end, std::string &error) {
        close();

        int ret = avformat_open_input(&fmt_, path.c_str(), nullptr, nullptr);
        if (ret < 0) {
            error = "Could not open video: " + av_error_string(ret);
            return false;
        }

        ret = avformat_find_stream_info(fmt_, nullptr);
        if (ret < 0) {
            error = "Could not read stream info: " + av_error_string(ret);
            close();
            return false;
        }

        const AVCodec *codec = nullptr;
        stream_index_ = av_find_best_stream(fmt_, AVMEDIA_TYPE_VIDEO, -1, -1, &codec, 0);
        if (stream_index_ < 0 || codec == nullptr) {
            error = "No decodable video stream found";
            close();
            return false;
        }

        AVStream *stream = fmt_->streams[stream_index_];
        time_base_ = stream->time_base;
        duration_ = stream_duration(fmt_, stream);

        dec_ = avcodec_alloc_context3(codec);
        if (!dec_) {
            error = "Could not allocate decoder";
            close();
            return false;
        }

        ret = avcodec_parameters_to_context(dec_, stream->codecpar);
        if (ret < 0) {
            error = "Could not copy decoder parameters: " + av_error_string(ret);
            close();
            return false;
        }

        // Decoding is not the bottleneck; give the CPU to libvmaf instead of
        // oversubscribing the Emscripten pthread pool with frame threads.
        dec_->thread_count = 1;
        dec_->thread_type = 0;

        ret = avcodec_open2(dec_, codec, nullptr);
        if (ret < 0) {
            error = "Could not open decoder: " + av_error_string(ret);
            close();
            return false;
        }

        pkt_ = av_packet_alloc();
        if (!pkt_) {
            error = "Could not allocate packet";
            close();
            return false;
        }

        start_ = std::max(0.0, start);
        end_ = end > 0.0 ? end : 1.0e12;
        if (end_ <= start_) {
            error = "Invalid comparison range";
            close();
            return false;
        }

        if (start_ > 0.0) {
            int64_t ts = static_cast<int64_t>(start_ / av_q2d(time_base_));
            ret = av_seek_frame(fmt_, stream_index_, ts, AVSEEK_FLAG_BACKWARD);
            if (ret < 0) {
                error = "Could not seek to start time: " + av_error_string(ret);
                close();
                return false;
            }
            avcodec_flush_buffers(dec_);
        }

        return true;
    }

    AVFrame *next(std::string &error) {
        while (!eof_) {
            if (is_cancelled()) {
                return nullptr;
            }

            AVFrame *frame = av_frame_alloc();
            if (!frame) {
                error = "Could not allocate frame";
                return nullptr;
            }

            int ret = avcodec_receive_frame(dec_, frame);
            if (ret == 0) {
                double timestamp = frame_timestamp(frame);
                if (timestamp < start_ - 0.0005) {
                    av_frame_free(&frame);
                    continue;
                }
                if (timestamp > end_ + 0.0005) {
                    av_frame_free(&frame);
                    eof_ = true;
                    return nullptr;
                }
                return frame;
            }

            if (ret == AVERROR_EOF) {
                av_frame_free(&frame);
                eof_ = true;
                return nullptr;
            }

            if (ret != AVERROR(EAGAIN)) {
                error = "Decode error: " + av_error_string(ret);
                av_frame_free(&frame);
                eof_ = true;
                return nullptr;
            }

            av_frame_free(&frame);

            ret = av_read_frame(fmt_, pkt_);
            if (ret == AVERROR_EOF) {
                avcodec_send_packet(dec_, nullptr);
                continue;
            }
            if (ret < 0) {
                error = "Read error: " + av_error_string(ret);
                eof_ = true;
                return nullptr;
            }

            if (pkt_->stream_index == stream_index_) {
                ret = avcodec_send_packet(dec_, pkt_);
                av_packet_unref(pkt_);
                if (ret < 0 && ret != AVERROR(EAGAIN)) {
                    if (ret == AVERROR(ENOSYS)) {
                        // FFmpeg 9.x ships hardware-only decoders for some
                        // codecs (AV1); without a software decoder the
                        // hwaccel-less get_format path returns ENOSYS.
                        error = "No software decoder for " +
                                std::string(avcodec_get_name(dec_->codec_id)) +
                                " in this WebAssembly core build";
                    } else {
                        error = "Could not send packet: " + av_error_string(ret);
                    }
                    eof_ = true;
                    return nullptr;
                }
            } else {
                av_packet_unref(pkt_);
            }
        }

        return nullptr;
    }

    void close() {
        if (pkt_) {
            av_packet_free(&pkt_);
        }
        if (dec_) {
            avcodec_free_context(&dec_);
        }
        if (fmt_) {
            avformat_close_input(&fmt_);
        }
        eof_ = false;
        stream_index_ = -1;
        frame_counter_ = 0;
    }

    double duration() const { return duration_; }

    double timestamp(AVFrame *frame) {
        int64_t ts = frame->best_effort_timestamp;
        if (ts == AV_NOPTS_VALUE) {
            ts = frame->pts;
        }
        if (ts == AV_NOPTS_VALUE) {
            return static_cast<double>(frame_counter_++) / 30.0;
        }
        return static_cast<double>(ts) * av_q2d(time_base_);
    }

private:
    double frame_timestamp(AVFrame *frame) { return timestamp(frame); }

    AVFormatContext *fmt_ = nullptr;
    AVCodecContext *dec_ = nullptr;
    AVPacket *pkt_ = nullptr;
    int stream_index_ = -1;
    AVRational time_base_{1, 1};
    double start_ = 0.0;
    double end_ = 1.0e12;
    double duration_ = 0.0;
    int64_t frame_counter_ = 0;
    bool eof_ = false;
};

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

static SwsContext *make_sws(int src_w, int src_h, int src_format, int dst_w, int dst_h,
                            bool scale) {
    return sws_getContext(src_w, src_h, static_cast<AVPixelFormat>(src_format), dst_w, dst_h,
                          AV_PIX_FMT_YUV420P, scale ? SWS_BICUBIC : SWS_POINT, nullptr,
                          nullptr, nullptr);
}

static int sws_colorspace_from_av(int colorspace) {
    switch (colorspace) {
    case AVCOL_SPC_BT709:
        return SWS_CS_ITU709;
    case AVCOL_SPC_FCC:
        return SWS_CS_FCC;
    case AVCOL_SPC_BT470BG:
    case AVCOL_SPC_SMPTE170M:
        return SWS_CS_ITU601;
    case AVCOL_SPC_SMPTE240M:
        return SWS_CS_SMPTE240M;
    case AVCOL_SPC_BT2020_NCL:
    case AVCOL_SPC_BT2020_CL:
        return SWS_CS_BT2020;
    default:
        return SWS_CS_ITU709;
    }
}

// Convert the scaled 8-bit YUV 4:2:0 frame to packed RGB24 for the RGB-based
// perceptual metrics (SSIMULACRA2 and Butteraugli). Use the stream matrix/range
// when signalled, otherwise default to BT.709 limited range as required by
// their sRGB input convention.
static SwsContext *make_rgb_sws(int width, int height, int colorspace, int color_range) {
    SwsContext *ctx = sws_getContext(width, height, AV_PIX_FMT_YUV420P, width, height,
                                     AV_PIX_FMT_RGB24, SWS_BILINEAR, nullptr, nullptr, nullptr);
    if (!ctx) {
        return nullptr;
    }
    const int coefficients = sws_colorspace_from_av(colorspace);
    const int *table = sws_getCoefficients(coefficients);
    const int src_range = color_range == AVCOL_RANGE_JPEG ? 1 : 0;
    sws_setColorspaceDetails(ctx, table, src_range, table, 0, 0, 1 << 16, 1 << 16);
    return ctx;
}

static int frame_colorspace(const AVFrame *frame, const VideoInfo &info) {
    return frame->colorspace != AVCOL_SPC_UNSPECIFIED ? frame->colorspace : info.color_space_code;
}

static int frame_color_range(const AVFrame *frame, const VideoInfo &info) {
    return frame->color_range != AVCOL_RANGE_UNSPECIFIED ? frame->color_range
                                                         : info.color_range_code;
}

static bool is_hdr_or_wide_gamut(const VideoInfo &info) {
    if (info.color_primaries_code == AVCOL_PRI_BT2020) {
        return true;
    }
    if (info.color_transfer_code == AVCOL_TRC_SMPTE2084 ||
        info.color_transfer_code == AVCOL_TRC_ARIB_STD_B67 ||
        info.color_transfer_code == AVCOL_TRC_BT2020_10 ||
        info.color_transfer_code == AVCOL_TRC_BT2020_12) {
        return true;
    }
    return info.color_space_code == AVCOL_SPC_BT2020_NCL ||
           info.color_space_code == AVCOL_SPC_BT2020_CL;
}

static bool ensure_rgb_sws(SwsContext *&ctx, int &last_colorspace, int &last_range, int width,
                           int height, const AVFrame *frame, const VideoInfo &info) {
    const int colorspace = frame_colorspace(frame, info);
    const int color_range = frame_color_range(frame, info);
    if (ctx && last_colorspace == colorspace && last_range == color_range) {
        return true;
    }
    if (ctx) {
        sws_freeContext(ctx);
        ctx = nullptr;
    }
    ctx = make_rgb_sws(width, height, colorspace, color_range);
    last_colorspace = colorspace;
    last_range = color_range;
    return ctx != nullptr;
}

// The core's heap can grow to 2 GB (see core/Dockerfile). libvmaf allocates
// its feature buffers per thread at the source resolution, so peak memory
// scales with pixel count x thread count. Up to 1080p uses the 8-thread pool,
// 1440p is capped at 4 and 4K stays single/dual threaded. Above ~30 MP (8K)
// no thread count keeps the run inside the heap, so those inputs are rejected
// instead of aborting.
static constexpr double kMaxMegapixels = 30.0;

static double megapixels(const VideoInfo &info) {
    return static_cast<double>(info.width) * static_cast<double>(info.height) / 1.0e6;
}

static int thread_budget(const VideoInfo &ref, const VideoInfo &dist) {
    const double mp = std::max(megapixels(ref), megapixels(dist));
    const bool high_bit_depth = ref.bit_depth > 8 || dist.bit_depth > 8;
    if (mp > 12.0) {
        return 1;
    }
    if (mp > 6.0) {
        // 4K: dav1d's 16-bit pipeline doubles the decoder's frame memory.
        return high_bit_depth ? 1 : 2;
    }
    if (mp > 3.0) {
        return 4;
    }
    // 1080p and below: use the full PTHREAD_POOL_SIZE=8 pool.
    return 8;
}

static std::string fw_analyze_inner(std::string ref_path, std::string dist_path, double start,
                                    double end, bool do_vmaf, bool do_ssimulacra2,
                                    bool do_butteraugli, bool do_psnr, bool do_ssim, bool do_msssim,
                                    bool do_xpsnr, std::string model_name, int frame_step,
                                    int n_threads) {
    if (!do_vmaf && !do_ssimulacra2 && !do_butteraugli && !do_psnr && !do_ssim && !do_msssim &&
        !do_xpsnr) {
        return error_json("Select at least one metric");
    }

    if (frame_step < 1) {
        frame_step = 1;
    }
    if (frame_step > 30) {
        frame_step = 30;
    }
    if (n_threads < 1) {
        n_threads = 1;
    }
    if (n_threads > 16) {
        n_threads = 16;
    }

    const double total_start = now_ms();

    VideoInfo ref_info;
    VideoInfo dist_info;
    std::string error;

    // Probe first: this gives us the model size and mismatch warnings before
    // opening both readers.
    const double probe_start = now_ms();
    if (!probe_file(ref_path, ref_info, error)) {
        return error_json("Reference: " + error);
    }
    if (!probe_file(dist_path, dist_info, error)) {
        return error_json("Encoded: " + error);
    }
    const double probe_ms = now_ms() - probe_start;

    const double ref_mp = megapixels(ref_info);
    const double dist_mp = megapixels(dist_info);
    if (ref_mp > kMaxMegapixels || dist_mp > kMaxMegapixels) {
        const VideoInfo &larger = ref_mp > dist_mp ? ref_info : dist_info;
        std::ostringstream message;
        message << "Input resolution " << larger.width << "x" << larger.height
                << " exceeds the 2 GB WebAssembly heap (about 4K); use a smaller reference or "
                   "encode.";
        return error_json(message.str());
    }
    n_threads = std::min(n_threads, thread_budget(ref_info, dist_info));

    if (model_name.empty()) {
        model_name = (ref_info.width >= 3000 || ref_info.height >= 2000)
                         ? "vmaf_4k_v0.6.1"
                         : "vmaf_v0.6.1";
    }

    std::vector<std::string> warnings;
    if (ref_info.width != dist_info.width || ref_info.height != dist_info.height) {
        std::ostringstream warning;
        warning << "Encoded resolution " << dist_info.width << "x" << dist_info.height
                << " differs from reference " << ref_info.width << "x" << ref_info.height
                << "; encoded video was scaled to the reference resolution.";
        warnings.push_back(warning.str());
    }
    if (ref_info.fps > 0.0 && dist_info.fps > 0.0 &&
        std::fabs(ref_info.fps - dist_info.fps) > 0.01) {
        std::ostringstream warning;
        warning << "Frame rate differs (" << std::fixed << std::setprecision(3) << ref_info.fps
                << " vs " << dist_info.fps
                << " fps); frames are paired by index, so results may be inaccurate.";
        warnings.push_back(warning.str());
    }
    if (ref_info.duration > 0.0 && dist_info.duration > 0.0 &&
        std::fabs(ref_info.duration - dist_info.duration) > 0.5) {
        std::ostringstream warning;
        warning << "Duration differs (" << std::fixed << std::setprecision(2)
                << ref_info.duration << "s vs " << dist_info.duration
                << "s); the overlapping range is compared.";
        warnings.push_back(warning.str());
    }
    if (ref_info.bit_depth > 8 || dist_info.bit_depth > 8) {
        warnings.push_back(
            "Input is higher than 8-bit; this MVP core converts frames to 8-bit "
            "YUV 4:2:0 before measuring.");
    }
    if (ref_info.color_range != dist_info.color_range) {
        warnings.push_back("Color range differs between reference and encoded video.");
    }

    bool ssimu2_enabled = do_ssimulacra2;
    if (do_ssimulacra2) {
        warnings.push_back(
            "SSIMULACRA2 (fast) uses the fssimu2 derivative and is not numerically identical to "
            "reference SSIMULACRA2.");
        if (is_hdr_or_wide_gamut(ref_info) || is_hdr_or_wide_gamut(dist_info)) {
            warnings.push_back(
                "SSIMULACRA2 (fast) converts the 8-bit YUV frames to RGB using SDR colour metadata; "
                "HDR or wide-gamut input is approximated.");
        }
        // The fssimu2 Workspace holds ~92 bytes/pixel (two f16 frame pairs plus
        // 20 f32 work planes), and the two RGB24 buffers add 6 bytes/pixel.
        // Above ~6 MP that no longer safely coexists with libvmaf inside the
        // 2 GB WASM heap, so skip the metric with a notice instead of risking
        // an abort mid-run.
        const double ref_pixels = static_cast<double>(ref_info.width) * ref_info.height;
        const double ssimu2_bytes = ref_pixels * 100.0;
        const double kSsimu2MaxPixels = 6.0e6;
        if (ref_pixels > kSsimu2MaxPixels) {
            ssimu2_enabled = false;
            std::ostringstream warning;
            warning << "SSIMULACRA2 (fast) is skipped at " << ref_info.width << "x"
                    << ref_info.height << ": its reusable working buffers need about "
                    << std::fixed << std::setprecision(0) << (ssimu2_bytes / (1024.0 * 1024.0))
                    << " MB (~100 bytes per pixel), above the 6 MP safety limit for the 2 GB "
                       "WebAssembly heap.";
            warnings.push_back(warning.str());
        }
    }

    bool butteraugli_enabled = do_butteraugli;
    if (do_butteraugli) {
        if (is_hdr_or_wide_gamut(ref_info) || is_hdr_or_wide_gamut(dist_info)) {
            warnings.push_back(
                "Butteraugli converts the 8-bit YUV frames to RGB using SDR colour metadata; HDR "
                "or wide-gamut input is approximated.");
        }
        // Butteraugli builds whole-frame float working planes (about 125 bytes
        // per pixel at 1080p with its retained scratch disabled). At 4K that
        // alone is around 1 GB, which cannot safely coexist with libvmaf in
        // the 2 GB WASM heap. Allow up to ~4 MP alone, and up to ~3 MP when
        // SSIMULACRA2's ~100 bytes/pixel workspace is also live.
        const double ref_pixels = static_cast<double>(ref_info.width) * ref_info.height;
        const double kButteraugliMaxPixels = 4.0e6;
        const double kButteraugliCombinedMaxPixels = 3.0e6;
        if (ref_info.width < 8 || ref_info.height < 8) {
            butteraugli_enabled = false;
            warnings.push_back("Butteraugli requires at least 8x8 pixels; skipped for this input.");
        } else if (ref_pixels > kButteraugliMaxPixels) {
            butteraugli_enabled = false;
            std::ostringstream warning;
            warning << "Butteraugli is skipped at " << ref_info.width << "x" << ref_info.height
                    << ": its whole-frame working buffers need about "
                    << std::fixed << std::setprecision(0)
                    << (ref_pixels * 125.0 / (1024.0 * 1024.0))
                    << " MB (~125 bytes per pixel), above the 4 MP safety limit for the 2 GB "
                       "WebAssembly heap.";
            warnings.push_back(warning.str());
        } else if (ssimu2_enabled && ref_pixels > kButteraugliCombinedMaxPixels) {
            butteraugli_enabled = false;
            std::ostringstream warning;
            warning << "Butteraugli is skipped because SSIMULACRA2 is also selected at "
                    << ref_info.width << "x" << ref_info.height
                    << "; their combined working buffers exceed the 3 MP safety limit for the "
                       "2 GB WebAssembly heap. Deselect SSIMULACRA2 to measure Butteraugli here.";
            warnings.push_back(warning.str());
        }
    }

    // libvmaf's 5-scale MS-SSIM needs a Gaussian window (11 taps) at every
    // scale; the smallest scale is 1/16 of the luma plane, so both dimensions
    // must be at least 176 pixels. Skip the extractor with a notice instead of
    // failing the whole run for tiny inputs.
    const int kMsSsimMinDim = 176;
    const bool msssim_supported =
        ref_info.width >= kMsSsimMinDim && ref_info.height >= kMsSsimMinDim;
    if (do_msssim && !msssim_supported) {
        std::ostringstream warning;
        warning << "MS-SSIM requires a resolution of at least " << kMsSsimMinDim << "x"
                << kMsSsimMinDim << " (reference is " << ref_info.width << "x"
                << ref_info.height << "); skipped.";
        warnings.push_back(warning.str());
    }

    FrameReader ref_reader;
    FrameReader dist_reader;
    const double open_start = now_ms();
    if (!ref_reader.open(ref_path, start, end, error)) {
        return error_json("Reference: " + error);
    }
    if (!dist_reader.open(dist_path, start, end, error)) {
        return error_json("Encoded: " + error);
    }
    const double open_ms = now_ms() - open_start;

    const double setup_start = now_ms();
    VmafConfiguration vmaf_config = {VMAF_LOG_LEVEL_ERROR, static_cast<unsigned>(n_threads),
                                     static_cast<unsigned>(frame_step), 0, 0};
    VmafContext *vmaf = nullptr;
    VmafModel *model = nullptr;
    int ret = vmaf_init(&vmaf, vmaf_config);
    if (ret < 0) {
        return error_json("Could not initialize libvmaf");
    }

    if (do_vmaf) {
        VmafModelConfig model_config;
        model_config.name = "vmaf";
        model_config.flags = 0;
        ret = vmaf_model_load(&model, &model_config, model_name.c_str());
        if (ret < 0) {
            vmaf_close(vmaf);
            return error_json("Could not load VMAF model " + model_name);
        }
        ret = vmaf_use_features_from_model(vmaf, model);
        if (ret < 0) {
            vmaf_model_destroy(model);
            vmaf_close(vmaf);
            return error_json("Could not register VMAF model features");
        }
    }

    if (do_psnr) {
        ret = vmaf_use_feature(vmaf, "psnr", nullptr);
        if (ret < 0) {
            if (model) vmaf_model_destroy(model);
            vmaf_close(vmaf);
            return error_json("Could not register PSNR feature");
        }
    }

    if (do_ssim) {
        // libvmaf 3.2 registers the SSIM extractor as "float_ssim"; it emits
        // the "float_ssim" feature score.
        ret = vmaf_use_feature(vmaf, "float_ssim", nullptr);
        if (ret < 0) {
            if (model) vmaf_model_destroy(model);
            vmaf_close(vmaf);
            return error_json("Could not register SSIM feature");
        }
    }

    const bool msssim_enabled = do_msssim && msssim_supported;
    if (msssim_enabled) {
        // Standard 5-scale Wang MS-SSIM on luma (libvmaf "float_ms_ssim").
        ret = vmaf_use_feature(vmaf, "float_ms_ssim", nullptr);
        if (ret < 0) {
            if (model) vmaf_model_destroy(model);
            vmaf_close(vmaf);
            return error_json("Could not register MS-SSIM feature");
        }
    }

    const int ref_width = ref_info.width;
    const int ref_height = ref_info.height;
    const double fps = ref_info.fps > 0.0 ? ref_info.fps : 30.0;
    const double range_duration = end > 0.0 ? (end - start) : ref_info.duration;
    const int estimated_frames = range_duration > 0.0
                                     ? std::max(1, static_cast<int>(range_duration * fps))
                                     : 0;

    // libvmaf's thread pool has an unbounded job queue: vmaf_read_pictures()
    // only enqueues and returns. Decoding is much faster than the feature
    // extractors, so feeding it as fast as frames arrive parks every decoded
    // frame in that queue (two full-size YUV pictures per frame, ~6 MB at
    // 1080p). That is what exhausted the heap and made vmaf_picture_alloc()
    // fail with "Could not allocate encoded VMAF picture".
    //
    // Its picture pool gives the missing backpressure: fetch returns a
    // preallocated picture and blocks while the pool is empty, so at most
    // ~n_threads frame pairs are ever in flight. Two extra pictures cover the
    // n-1/n-2 references libvmaf keeps for temporal extractors, plus slack.
    const unsigned pool_pictures = static_cast<unsigned>(n_threads) * 2 + 4;
    VmafPictureConfiguration pic_config = {};
    pic_config.pic_params.w = static_cast<unsigned>(ref_width);
    pic_config.pic_params.h = static_cast<unsigned>(ref_height);
    pic_config.pic_params.bpc = 8;
    pic_config.pic_params.pix_fmt = VMAF_PIX_FMT_YUV420P;
    pic_config.pic_cnt = pool_pictures;
    ret = vmaf_preallocate_pictures(vmaf, pic_config);
    if (ret < 0) {
        if (model) vmaf_model_destroy(model);
        vmaf_close(vmaf);
        return error_json(
            "Could not reserve memory for VMAF pictures; try a shorter range or a smaller "
            "resolution.");
    }
    const double setup_ms = now_ms() - setup_start;

    XpsnrContext *xpsnr = nullptr;
    if (do_xpsnr) {
        // FFmpeg's vf_xpsnr truncates the frame rate to an integer and uses
        // the second-order temporal difference from 32 fps upwards.
        xpsnr = xpsnr_open(ref_width, ref_height, static_cast<int>(fps));
        if (!xpsnr) {
            if (model) vmaf_model_destroy(model);
            vmaf_close(vmaf);
            return error_json("Could not allocate XPSNR state");
        }
    }

    FwSsimu2Context *ssimu2 = nullptr;
    SwsContext *ref_rgb_sws = nullptr;
    SwsContext *dist_rgb_sws = nullptr;
    int ref_rgb_colorspace = -1;
    int ref_rgb_range = -1;
    int dist_rgb_colorspace = -1;
    int dist_rgb_range = -1;
    std::vector<uint8_t> ref_rgb;
    std::vector<uint8_t> dist_rgb;
    if (ssimu2_enabled) {
        ssimu2 = fw_ssimu2_open(static_cast<unsigned>(ref_width),
                                static_cast<unsigned>(ref_height));
        if (!ssimu2) {
            ssimu2_enabled = false;
            warnings.push_back(
                "SSIMULACRA2 (fast) could not allocate its working buffers; skipped.");
        }
    }
    if (ssimu2_enabled || butteraugli_enabled) {
        const size_t rgb_size = static_cast<size_t>(ref_width) *
                                static_cast<size_t>(ref_height) * 3u;
        ref_rgb.resize(rgb_size);
        dist_rgb.resize(rgb_size);
    }
    SwsContext *ref_sws = nullptr;
    SwsContext *dist_sws = nullptr;
    int ref_sws_format = -1;
    int dist_sws_format = -1;
    int dist_sws_width = 0;
    int dist_sws_height = 0;

    std::vector<double> frame_times;
    frame_times.reserve(estimated_frames > 0 ? estimated_frames : 1024);
    // Per-decoded-frame luma XPSNR (NaN for frames skipped by frame_step).
    std::vector<double> xpsnr_frames;
    if (xpsnr) {
        xpsnr_frames.reserve(estimated_frames > 0 ? estimated_frames : 1024);
    }
    // Per-decoded-frame SSIMULACRA2 (NaN for frames skipped by frame_step).
    std::vector<double> ssimu2_frames;
    if (ssimu2) {
        ssimu2_frames.reserve(estimated_frames > 0 ? estimated_frames : 1024);
    }
    // Per-decoded-frame Butteraugli (NaN for frames skipped by frame_step).
    std::vector<double> butteraugli_frames;
    if (butteraugli_enabled) {
        butteraugli_frames.reserve(estimated_frames > 0 ? estimated_frames : 1024);
    }

    int index = 0;
    bool cancelled = false;
    bool decode_error = false;
    int last_progress = -1;

    double decode_ref_ms = 0.0;
    double decode_dist_ms = 0.0;
    double scale_ms = 0.0;
    double ssimu2_ms = 0.0;
    double butteraugli_ms = 0.0;
    double xpsnr_ms = 0.0;
    double fetch_ms = 0.0;
    double enqueue_ms = 0.0;
    size_t heap_peak_bytes = static_cast<size_t>(emscripten_get_heap_size());

    while (true) {
        if (is_cancelled()) {
            cancelled = true;
            break;
        }

        const double decode_ref_start = now_ms();
        AVFrame *ref_frame = ref_reader.next(error);
        decode_ref_ms += now_ms() - decode_ref_start;
        if (!ref_frame) {
            if (!error.empty()) decode_error = true;
            break;
        }

        const double decode_dist_start = now_ms();
        AVFrame *dist_frame = dist_reader.next(error);
        decode_dist_ms += now_ms() - decode_dist_start;
        if (!dist_frame) {
            av_frame_free(&ref_frame);
            if (!error.empty()) decode_error = true;
            break;
        }

        if (ref_frame->format != ref_sws_format) {
            if (ref_sws) sws_freeContext(ref_sws);
            ref_sws = make_sws(ref_frame->width, ref_frame->height, ref_frame->format, ref_width,
                               ref_height, false);
            ref_sws_format = ref_frame->format;
            if (!ref_sws) {
                av_frame_free(&ref_frame);
                av_frame_free(&dist_frame);
                decode_error = true;
                error = "Could not create reference scaler";
                break;
            }
        }

        const bool needs_scale = dist_frame->width != ref_width ||
                                 dist_frame->height != ref_height ||
                                 dist_frame->format != dist_sws_format;
        if (needs_scale) {
            if (dist_sws) sws_freeContext(dist_sws);
            dist_sws = make_sws(dist_frame->width, dist_frame->height, dist_frame->format,
                                ref_width, ref_height, true);
            dist_sws_format = dist_frame->format;
            dist_sws_width = dist_frame->width;
            dist_sws_height = dist_frame->height;
            if (!dist_sws) {
                av_frame_free(&ref_frame);
                av_frame_free(&dist_frame);
                decode_error = true;
                error = "Could not create encoded scaler";
                break;
            }
        }

        const double fetch_start = now_ms();
        VmafPicture ref_pic;
        VmafPicture dist_pic;
        if (vmaf_fetch_preallocated_picture(vmaf, &ref_pic) < 0) {
            av_frame_free(&ref_frame);
            av_frame_free(&dist_frame);
            decode_error = true;
            error = "Could not reserve a reference VMAF picture";
            break;
        }
        // Blocks while libvmaf still holds the pictures of earlier frames.
        if (vmaf_fetch_preallocated_picture(vmaf, &dist_pic) < 0) {
            vmaf_picture_unref(&ref_pic);
            av_frame_free(&ref_frame);
            av_frame_free(&dist_frame);
            decode_error = true;
            error = "Could not reserve an encoded VMAF picture";
            break;
        }
        fetch_ms += now_ms() - fetch_start;

        int ref_stride[4] = {static_cast<int>(ref_pic.stride[0]),
                             static_cast<int>(ref_pic.stride[1]),
                             static_cast<int>(ref_pic.stride[2]), 0};
        int dist_stride[4] = {static_cast<int>(dist_pic.stride[0]),
                              static_cast<int>(dist_pic.stride[1]),
                              static_cast<int>(dist_pic.stride[2]), 0};

        uint8_t *ref_dst[4] = {static_cast<uint8_t *>(ref_pic.data[0]),
                               static_cast<uint8_t *>(ref_pic.data[1]),
                               static_cast<uint8_t *>(ref_pic.data[2]), nullptr};
        uint8_t *dist_dst[4] = {static_cast<uint8_t *>(dist_pic.data[0]),
                                static_cast<uint8_t *>(dist_pic.data[1]),
                                static_cast<uint8_t *>(dist_pic.data[2]), nullptr};

        const double scale_start = now_ms();
        sws_scale(ref_sws, ref_frame->data, ref_frame->linesize, 0, ref_frame->height,
                  ref_dst, ref_stride);
        sws_scale(dist_sws, dist_frame->data, dist_frame->linesize, 0, dist_frame->height,
                  dist_dst, dist_stride);
        scale_ms += now_ms() - scale_start;

        if (xpsnr) {
            // XPSNR is causal: its temporal activity uses the two previous
            // reference frames, so the history must advance for every decoded
            // frame even when frame_step drops the score from the result.
            const double xpsnr_start = now_ms();
            const uint8_t *ref_planes[3] = {
                static_cast<const uint8_t *>(ref_pic.data[0]),
                static_cast<const uint8_t *>(ref_pic.data[1]),
                static_cast<const uint8_t *>(ref_pic.data[2])};
            const uint8_t *dist_planes[3] = {
                static_cast<const uint8_t *>(dist_pic.data[0]),
                static_cast<const uint8_t *>(dist_pic.data[1]),
                static_cast<const uint8_t *>(dist_pic.data[2])};
            const int ref_strides[3] = {static_cast<int>(ref_pic.stride[0]),
                                        static_cast<int>(ref_pic.stride[1]),
                                        static_cast<int>(ref_pic.stride[2])};
            const int dist_strides[3] = {static_cast<int>(dist_pic.stride[0]),
                                         static_cast<int>(dist_pic.stride[1]),
                                         static_cast<int>(dist_pic.stride[2])};
            double scores[3] = {0.0, 0.0, 0.0};
            const int xret =
                xpsnr_frame(xpsnr, ref_planes, dist_planes, ref_strides, dist_strides, scores);
            xpsnr_ms += now_ms() - xpsnr_start;
            if (xret != 0) {
                vmaf_picture_unref(&ref_pic);
                vmaf_picture_unref(&dist_pic);
                av_frame_free(&ref_frame);
                av_frame_free(&dist_frame);
                decode_error = true;
                error = "Could not compute XPSNR";
                break;
            }
            if ((index % frame_step) == 0) {
                // Only reported frames count toward the pooled average, so it
                // describes the same frame set as the per-frame series.
                xpsnr_add_to_average(xpsnr);
                xpsnr_frames.push_back(scores[0]);
            } else {
                xpsnr_frames.push_back(std::nan(""));
            }
        }

        if (ssimu2 || butteraugli_enabled) {
            if ((index % frame_step) == 0) {
                // SSIMULACRA2 and Butteraugli are stateless, so only reported
                // frames need the RGB conversion and score. Convert once and
                // feed the same sRGB buffers to whichever metrics are enabled.
                const double rgb_start = now_ms();
                if (!ensure_rgb_sws(ref_rgb_sws, ref_rgb_colorspace, ref_rgb_range, ref_width,
                                    ref_height, ref_frame, ref_info) ||
                    !ensure_rgb_sws(dist_rgb_sws, dist_rgb_colorspace, dist_rgb_range, ref_width,
                                    ref_height, dist_frame, dist_info)) {
                    vmaf_picture_unref(&ref_pic);
                    vmaf_picture_unref(&dist_pic);
                    av_frame_free(&ref_frame);
                    av_frame_free(&dist_frame);
                    decode_error = true;
                    error = "Could not create RGB converter for SSIMULACRA2/Butteraugli";
                    break;
                }
                const uint8_t *ref_rgb_planes[4] = {
                    static_cast<const uint8_t *>(ref_pic.data[0]),
                    static_cast<const uint8_t *>(ref_pic.data[1]),
                    static_cast<const uint8_t *>(ref_pic.data[2]), nullptr};
                const uint8_t *dist_rgb_planes[4] = {
                    static_cast<const uint8_t *>(dist_pic.data[0]),
                    static_cast<const uint8_t *>(dist_pic.data[1]),
                    static_cast<const uint8_t *>(dist_pic.data[2]), nullptr};
                int src_ref_stride[4] = {static_cast<int>(ref_pic.stride[0]),
                                         static_cast<int>(ref_pic.stride[1]),
                                         static_cast<int>(ref_pic.stride[2]), 0};
                int src_dist_stride[4] = {static_cast<int>(dist_pic.stride[0]),
                                          static_cast<int>(dist_pic.stride[1]),
                                          static_cast<int>(dist_pic.stride[2]), 0};
                uint8_t *ref_rgb_dst[4] = {ref_rgb.data(), nullptr, nullptr, nullptr};
                uint8_t *dist_rgb_dst[4] = {dist_rgb.data(), nullptr, nullptr, nullptr};
                int rgb_stride[4] = {ref_width * 3, 0, 0, 0};
                sws_scale(ref_rgb_sws, ref_rgb_planes, src_ref_stride, 0, ref_height, ref_rgb_dst,
                          rgb_stride);
                sws_scale(dist_rgb_sws, dist_rgb_planes, src_dist_stride, 0, ref_height,
                          dist_rgb_dst, rgb_stride);
                const double rgb_ms = now_ms() - rgb_start;

                if (ssimu2) {
                    double ssimu2_score = 0.0;
                    const double ssimu2_start = now_ms();
                    const int sret =
                        fw_ssimu2_score(ssimu2, ref_rgb.data(), dist_rgb.data(),
                                        static_cast<unsigned>(ref_width),
                                        static_cast<unsigned>(ref_height), &ssimu2_score);
                    ssimu2_ms += now_ms() - ssimu2_start;
                    if (sret != FW_SSIMU2_OK) {
                        vmaf_picture_unref(&ref_pic);
                        vmaf_picture_unref(&dist_pic);
                        av_frame_free(&ref_frame);
                        av_frame_free(&dist_frame);
                        decode_error = true;
                        error = "Could not compute SSIMULACRA2";
                        break;
                    }
                    ssimu2_frames.push_back(ssimu2_score);
                }

                if (butteraugli_enabled) {
                    double butteraugli_score = 0.0;
                    const double butteraugli_start = now_ms();
                    const int bret = fw_butteraugli_score(
                        ref_rgb.data(), dist_rgb.data(), static_cast<uint32_t>(ref_width),
                        static_cast<uint32_t>(ref_height), &butteraugli_score);
                    butteraugli_ms += now_ms() - butteraugli_start;
                    if (bret != FW_BUTTERAUGLI_OK) {
                        vmaf_picture_unref(&ref_pic);
                        vmaf_picture_unref(&dist_pic);
                        av_frame_free(&ref_frame);
                        av_frame_free(&dist_frame);
                        decode_error = true;
                        error = "Could not compute Butteraugli";
                        break;
                    }
                    butteraugli_frames.push_back(butteraugli_score);
                }

                // Charge the shared conversion to whichever metric runs; when
                // both run, SSIMULACRA2 absorbs it so it is counted once.
                if (ssimu2) {
                    ssimu2_ms += rgb_ms;
                } else {
                    butteraugli_ms += rgb_ms;
                }
            } else {
                if (ssimu2) ssimu2_frames.push_back(std::nan(""));
                if (butteraugli_enabled) butteraugli_frames.push_back(std::nan(""));
            }
        }

        frame_times.push_back(ref_reader.timestamp(ref_frame));

        const double enqueue_start = now_ms();
        ret = vmaf_read_pictures(vmaf, &ref_pic, &dist_pic, static_cast<unsigned>(index));
        enqueue_ms += now_ms() - enqueue_start;

        av_frame_free(&ref_frame);
        av_frame_free(&dist_frame);

        if (ret < 0) {
            // On success libvmaf owns both pictures and has zeroed the
            // structs; a non-NULL ref means it rejected them and we still have
            // to return them to the pool (otherwise vmaf_close() waits for
            // them forever).
            if (ref_pic.ref) vmaf_picture_unref(&ref_pic);
            if (dist_pic.ref) vmaf_picture_unref(&dist_pic);
            decode_error = true;
            error = "libvmaf could not read frames";
            break;
        }

        index++;
        if (index != last_progress && (index % 5 == 0 || index == 1)) {
            last_progress = index;
            fw_emit_progress(index, estimated_frames);
        }
        heap_peak_bytes =
            std::max(heap_peak_bytes, static_cast<size_t>(emscripten_get_heap_size()));
    }

    if (ref_sws) sws_freeContext(ref_sws);
    if (dist_sws) sws_freeContext(dist_sws);
    if (ref_rgb_sws) sws_freeContext(ref_rgb_sws);
    if (dist_rgb_sws) sws_freeContext(dist_rgb_sws);
    if (ssimu2) {
        fw_ssimu2_close(ssimu2);
        ssimu2 = nullptr;
    }

    // Flush the feature extractors. With n_threads > 1, per-frame scores only
    // become available after this point.
    double flush_ms = 0.0;
    if (!cancelled && !decode_error && index > 0) {
        fw_emit_progress(index, estimated_frames);
        const double flush_start = now_ms();
        ret = vmaf_read_pictures(vmaf, nullptr, nullptr, 0);
        flush_ms = now_ms() - flush_start;
        if (ret < 0) {
            decode_error = true;
            error = "libvmaf could not flush";
        }
    }
    heap_peak_bytes = std::max(heap_peak_bytes, static_cast<size_t>(emscripten_get_heap_size()));

    // Pooled luma XPSNR over the reported frames (FFmpeg's sqrt-mean-root
    // pooling; not the arithmetic mean of the per-frame dB values).
    const double xpsnr_average_y = xpsnr ? xpsnr_average(xpsnr, 0) : std::nan("");
    if (xpsnr) {
        xpsnr_close(xpsnr);
        xpsnr = nullptr;
    }

    std::ostringstream frames;
    frames << "[";
    bool first_frame = true;
    double score_ms = 0.0;
    double json_ms = 0.0;

    if (!cancelled && !decode_error && index > 0) {
        for (int i = 0; i < index; i++) {
            if (is_cancelled()) {
                cancelled = true;
                break;
            }
            if (frame_step > 1 && (i % frame_step) != 0) {
                continue;
            }

            const double score_start = now_ms();
            double vmaf_score = std::nan("");
            double ssimu2_score = std::nan("");
            double butteraugli_score = std::nan("");
            double psnr_score = std::nan("");
            double ssim_score = std::nan("");
            double msssim_score = std::nan("");
            double xpsnr_score = std::nan("");

            if (!ssimu2_frames.empty() && i < static_cast<int>(ssimu2_frames.size())) {
                ssimu2_score = ssimu2_frames[static_cast<size_t>(i)];
            }

            if (!butteraugli_frames.empty() && i < static_cast<int>(butteraugli_frames.size())) {
                butteraugli_score = butteraugli_frames[static_cast<size_t>(i)];
            }

            if (!xpsnr_frames.empty() && i < static_cast<int>(xpsnr_frames.size())) {
                xpsnr_score = xpsnr_frames[static_cast<size_t>(i)];
            }

            if (do_vmaf && model) {
                double score = 0.0;
                if (vmaf_score_at_index(vmaf, model, &score, static_cast<unsigned>(i)) == 0) {
                    vmaf_score = score;
                }
            }

            if (do_psnr) {
                double y = 0.0, cb = 0.0, cr = 0.0;
                int e1 = vmaf_feature_score_at_index(vmaf, "psnr_y", &y,
                                                     static_cast<unsigned>(i));
                int e2 = vmaf_feature_score_at_index(vmaf, "psnr_cb", &cb,
                                                     static_cast<unsigned>(i));
                int e3 = vmaf_feature_score_at_index(vmaf, "psnr_cr", &cr,
                                                     static_cast<unsigned>(i));
                if (e1 == 0 && e2 == 0 && e3 == 0) {
                    // Match FFMetrics / ffmpeg's `psnr_avg`: the arithmetic mean
                    // of the luma and two chroma plane PSNRs.
                    psnr_score = (y + cb + cr) / 3.0;
                }
            }

            if (do_ssim) {
                double score = 0.0;
                if (vmaf_feature_score_at_index(vmaf, "float_ssim", &score,
                                                static_cast<unsigned>(i)) == 0) {
                    ssim_score = score;
                }
            }

            if (msssim_enabled) {
                double score = 0.0;
                if (vmaf_feature_score_at_index(vmaf, "float_ms_ssim", &score,
                                                static_cast<unsigned>(i)) == 0) {
                    msssim_score = score;
                }
            }
            score_ms += now_ms() - score_start;

            const double json_start = now_ms();
            if (!first_frame) {
                frames << ",";
            }
            first_frame = false;

            frames << "{";
            frames << "\"i\":" << i << ",";
            frames << "\"t\":" << json_number(frame_times[i], 4) << ",";
            frames << "\"vmaf\":" << json_number(vmaf_score, 4) << ",";
            frames << "\"ssimulacra2\":" << json_number(ssimu2_score, 4) << ",";
            frames << "\"butteraugli\":" << json_number(butteraugli_score, 4) << ",";
            frames << "\"psnr\":" << json_number(psnr_score, 4) << ",";
            frames << "\"ssim\":" << json_number(ssim_score, 6) << ",";
            frames << "\"msssim\":" << json_number(msssim_score, 6) << ",";
            frames << "\"xpsnr\":" << json_number(xpsnr_score, 4);
            frames << "}";
            json_ms += now_ms() - json_start;
        }
    }
    frames << "]";

    if (model) {
        vmaf_model_destroy(model);
    }
    vmaf_close(vmaf);

    heap_peak_bytes = std::max(heap_peak_bytes, static_cast<size_t>(emscripten_get_heap_size()));
    const double total_ms = now_ms() - total_start;

    if (cancelled) {
        return error_json("cancelled");
    }

    if (decode_error) {
        return error_json(error.empty() ? "Decode failed" : error);
    }

    if (index == 0) {
        return error_json("No frames decoded in the selected range");
    }

    std::ostringstream warnings_json;
    warnings_json << "[";
    for (size_t i = 0; i < warnings.size(); i++) {
        if (i > 0) warnings_json << ",";
        warnings_json << json_string(warnings[i]);
    }
    warnings_json << "]";

    const std::string ssimu2_backend =
        do_ssimulacra2 ? std::string(fw_ssimu2_version()) + " (fast derivative)" : "";
    const std::string butteraugli_backend =
        do_butteraugli ? std::string(fw_butteraugli_version()) : "";

    std::ostringstream result;
    result << "{";
    result << "\"ok\":true,";
    result << "\"ref\":" << video_info_json(ref_info) << ",";
    result << "\"dist\":" << video_info_json(dist_info) << ",";
    result << "\"model\":" << json_string(do_vmaf ? model_name : "") << ",";
    result << "\"ssimulacra2Backend\":" << json_string(ssimu2_backend) << ",";
    result << "\"butteraugliBackend\":" << json_string(butteraugli_backend) << ",";
    result << "\"start\":" << json_number(start, 4) << ",";
    result << "\"end\":" << json_number(end > 0.0 ? end : ref_info.duration, 4) << ",";
    result << "\"frameStep\":" << frame_step << ",";
    result << "\"xpsnrAverage\":" << json_number(xpsnr_average_y, 4) << ",";
    result << "\"threads\":" << n_threads << ",";
    result << "\"heapBytes\":" << emscripten_get_heap_size() << ",";
    // Per-stage diagnostics (milliseconds). fetchWaitMs is time spent blocked
    // on libvmaf's preallocated picture pool, i.e. waiting for feature
    // extraction; large decode*Ms instead points at software decoding.
    result << "\"timing\":{";
    result << "\"totalMs\":" << json_number(total_ms, 2) << ",";
    result << "\"probeMs\":" << json_number(probe_ms, 2) << ",";
    result << "\"openMs\":" << json_number(open_ms, 2) << ",";
    result << "\"setupMs\":" << json_number(setup_ms, 2) << ",";
    result << "\"decodeRefMs\":" << json_number(decode_ref_ms, 2) << ",";
    result << "\"decodeDistMs\":" << json_number(decode_dist_ms, 2) << ",";
    result << "\"scaleMs\":" << json_number(scale_ms, 2) << ",";
    result << "\"ssimulacra2Ms\":" << json_number(ssimu2_ms, 2) << ",";
    result << "\"butteraugliMs\":" << json_number(butteraugli_ms, 2) << ",";
    result << "\"xpsnrMs\":" << json_number(xpsnr_ms, 2) << ",";
    result << "\"fetchWaitMs\":" << json_number(fetch_ms, 2) << ",";
    result << "\"enqueueMs\":" << json_number(enqueue_ms, 2) << ",";
    result << "\"flushMs\":" << json_number(flush_ms, 2) << ",";
    result << "\"scoreMs\":" << json_number(score_ms, 2) << ",";
    result << "\"jsonMs\":" << json_number(json_ms, 2) << ",";
    result << "\"heapPeakBytes\":"
           << static_cast<unsigned long long>(heap_peak_bytes);
    result << "},";
    result << "\"decodedFrames\":" << index << ",";
    result << "\"frames\":" << frames.str() << ",";
    result << "\"warnings\":" << warnings_json.str();
    result << "}";
    return result.str();
}

static std::string fw_analyze(std::string ref_path, std::string dist_path, double start,
                              double end, bool do_vmaf, bool do_ssimulacra2, bool do_butteraugli,
                              bool do_psnr, bool do_ssim, bool do_msssim, bool do_xpsnr,
                              std::string model_name, int frame_step, int n_threads) {
    return fw_analyze_inner(std::move(ref_path), std::move(dist_path), start, end, do_vmaf,
                            do_ssimulacra2, do_butteraugli, do_psnr, do_ssim, do_msssim,
                            do_xpsnr, std::move(model_name), frame_step, n_threads);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

static std::string fw_probe(std::string path) {
    VideoInfo info;
    std::string error;
    if (!probe_file(path, info, error)) {
        return error_json(error);
    }
    return "{\"ok\":true,\"info\":" + video_info_json(info) + "}";
}

static void fw_set_cancel_ptr(unsigned int ptr) {
    g_cancel_ptr = reinterpret_cast<int *>(static_cast<uintptr_t>(ptr));
}

static std::string fw_version() {
    return std::string("FFmpeg ") + av_version_info() + " / libvmaf " + vmaf_version() +
           " / " + fw_ssimu2_version() + " / " + fw_butteraugli_version();
}

EMSCRIPTEN_BINDINGS(ffwetrics_core) {
    emscripten::function("fw_probe", &fw_probe);
    emscripten::function("fw_analyze", &fw_analyze);
    emscripten::function("fw_set_cancel_ptr", &fw_set_cancel_ptr);
    emscripten::function("fw_version", &fw_version);
}
