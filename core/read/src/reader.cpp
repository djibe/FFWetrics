// FFWetrics reader core
// ---------------------
// A small FFmpeg build used by the Read section as a compatibility playback
// fallback. The JS worker drives this pull-based API: it opens one file, asks
// for video frames / audio chunks as its bounded queues have room, and can
// seek between pulls. No file is copied into the WASM heap; inputs are mounted
// lazily through Emscripten WORKERFS.

#include <emscripten/emscripten.h>
#include <emscripten/heap.h>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/avutil.h>
#include <libavutil/channel_layout.h>
#include <libavutil/display.h>
#include <libavutil/error.h>
#include <libavutil/pixdesc.h>
#include <libswresample/swresample.h>
#include <libswscale/swscale.h>
}

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <iomanip>
#include <limits>
#include <sstream>
#include <string>
#include <vector>

namespace {

constexpr double kEpsilon = 1e-4;

std::string g_probe_result;
const char* g_version = "FFmpeg 9.0.3 reader";

// ---------------------------------------------------------------------------
// Small JSON helpers (same conventions as the metrics core)
// ---------------------------------------------------------------------------

std::string json_escape(const std::string& value) {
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

std::string jstr(const std::string& value) {
    return "\"" + json_escape(value) + "\"";
}

std::string jnum(double value, int precision = 6) {
    if (!std::isfinite(value)) return "null";
    std::ostringstream out;
    out << std::fixed << std::setprecision(precision) << value;
    return out.str();
}

std::string jbool(bool value) {
    return value ? "true" : "false";
}

std::string av_error_string(int code) {
    char buffer[AV_ERROR_MAX_STRING_SIZE] = {0};
    av_strerror(code, buffer, sizeof(buffer));
    return std::string(buffer);
}

std::string safe_string(const char* value) {
    return value ? std::string(value) : std::string();
}

std::string stream_metadata(AVStream* stream, const char* key) {
    if (!stream || !stream->metadata) return "";
    AVDictionaryEntry* entry = av_dict_get(stream->metadata, key, nullptr, 0);
    return entry && entry->value ? std::string(entry->value) : std::string();
}

double stream_duration_seconds(AVFormatContext* fmt, AVStream* stream) {
    if (stream->duration != AV_NOPTS_VALUE && stream->duration > 0) {
        return static_cast<double>(stream->duration) * av_q2d(stream->time_base);
    }
    if (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0) {
        return static_cast<double>(fmt->duration) / AV_TIME_BASE;
    }
    return 0.0;
}

double format_duration_seconds(AVFormatContext* fmt) {
    if (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0) {
        return static_cast<double>(fmt->duration) / AV_TIME_BASE;
    }
    double longest = 0.0;
    for (unsigned i = 0; i < fmt->nb_streams; i++) {
        AVStream* stream = fmt->streams[i];
        if (stream->duration != AV_NOPTS_VALUE && stream->duration > 0) {
            const double seconds = static_cast<double>(stream->duration) * av_q2d(stream->time_base);
            if (seconds > longest) longest = seconds;
        }
    }
    return longest;
}

double stream_fps(AVFormatContext* fmt, AVStream* stream) {
    AVRational rate = av_guess_frame_rate(fmt, stream, nullptr);
    if (rate.num > 0 && rate.den > 0) return av_q2d(rate);
    if (stream->avg_frame_rate.num > 0 && stream->avg_frame_rate.den > 0) {
        return av_q2d(stream->avg_frame_rate);
    }
    return 0.0;
}

int stream_rotation(AVStream* stream) {
    const AVPacketSideData* sd = av_packet_side_data_get(
        stream->codecpar->coded_side_data,
        stream->codecpar->nb_coded_side_data,
        AV_PKT_DATA_DISPLAYMATRIX);
    if (!sd || sd->size < 9 * sizeof(int32_t)) return 0;
    const double rotation = av_display_rotation_get(reinterpret_cast<const int32_t*>(sd->data));
    if (!std::isfinite(rotation)) return 0;
    int rounded = static_cast<int>(std::llround(rotation));
    while (rounded > 180) rounded -= 360;
    while (rounded <= -180) rounded += 360;
    return rounded;
}

std::string color_space_name(AVColorSpace space) {
    if (space == AVCOL_SPC_UNSPECIFIED) return "";
    const char* name = av_color_space_name(space);
    return safe_string(name);
}

std::string color_range_name(AVColorRange range) {
    if (range == AVCOL_RANGE_UNSPECIFIED) return "";
    const char* name = av_color_range_name(range);
    return safe_string(name);
}

std::string color_primaries_name(AVColorPrimaries primaries) {
    if (primaries == AVCOL_PRI_UNSPECIFIED) return "";
    const char* name = av_color_primaries_name(primaries);
    return safe_string(name);
}

std::string color_transfer_name(AVColorTransferCharacteristic transfer) {
    if (transfer == AVCOL_TRC_UNSPECIFIED) return "";
    const char* name = av_color_transfer_name(transfer);
    return safe_string(name);
}

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

std::string probe_file(const std::string& path) {
    AVFormatContext* fmt = nullptr;
    int ret = avformat_open_input(&fmt, path.c_str(), nullptr, nullptr);
    if (ret < 0) {
        return "{\"ok\":false,\"error\":" + jstr("Could not open media: " + av_error_string(ret)) + "}";
    }

    ret = avformat_find_stream_info(fmt, nullptr);
    if (ret < 0) {
        avformat_close_input(&fmt);
        return "{\"ok\":false,\"error\":" + jstr("Could not read stream info: " + av_error_string(ret)) + "}";
    }

    const double duration = format_duration_seconds(fmt);
    const double start_time = fmt->start_time != AV_NOPTS_VALUE
        ? static_cast<double>(fmt->start_time) / AV_TIME_BASE
        : 0.0;

    std::ostringstream out;
    out << "{\"ok\":true,\"format\":{"
        << "\"name\":" << jstr(safe_string(fmt->iformat ? fmt->iformat->name : "")) << ","
        << "\"longName\":" << jstr(safe_string(fmt->iformat ? fmt->iformat->long_name : "")) << ","
        << "\"duration\":" << jnum(duration) << ","
        << "\"startTime\":" << jnum(start_time) << ","
        << "\"bitRate\":" << jnum(fmt->bit_rate, 0)
        << "},\"video\":[";

    bool first_video = true;
    for (unsigned i = 0; i < fmt->nb_streams; i++) {
        AVStream* stream = fmt->streams[i];
        AVCodecParameters* par = stream->codecpar;
        if (par->codec_type != AVMEDIA_TYPE_VIDEO) continue;

        const AVPixFmtDescriptor* pix_desc = par->format != AV_PIX_FMT_NONE
            ? av_pix_fmt_desc_get(static_cast<AVPixelFormat>(par->format))
            : nullptr;
        const int bit_depth = pix_desc && pix_desc->comp[0].depth > 0
            ? pix_desc->comp[0].depth
            : std::max(par->bits_per_raw_sample, 0);
        AVRational sar = stream->sample_aspect_ratio;
        if (sar.num <= 0 || sar.den <= 0) sar = par->sample_aspect_ratio;
        if (sar.num <= 0 || sar.den <= 0) sar = AVRational{1, 1};
        const double sar_value = static_cast<double>(sar.num) / sar.den;
        const double dar = par->height > 0
            ? (static_cast<double>(par->width) * sar_value / par->height)
            : 0.0;
        const AVCodecDescriptor* descriptor = avcodec_descriptor_get(par->codec_id);
        const char* profile_name = avcodec_profile_name(par->codec_id, par->profile);

        if (!first_video) out << ",";
        first_video = false;
        out << "{"
            << "\"index\":" << stream->index << ","
            << "\"codec\":" << jstr(safe_string(avcodec_get_name(par->codec_id))) << ","
            << "\"codecLongName\":" << jstr(safe_string(descriptor ? descriptor->long_name : nullptr)) << ","
            << "\"profile\":" << jstr(safe_string(profile_name)) << ","
            << "\"level\":" << par->level << ","
            << "\"width\":" << par->width << ","
            << "\"height\":" << par->height << ","
            << "\"pixFmt\":" << jstr(safe_string(par->format != AV_PIX_FMT_NONE
                    ? av_get_pix_fmt_name(static_cast<AVPixelFormat>(par->format))
                    : nullptr)) << ","
            << "\"bitDepth\":" << bit_depth << ","
            << "\"fps\":" << jnum(stream_fps(fmt, stream), 6) << ","
            << "\"duration\":" << jnum(stream_duration_seconds(fmt, stream)) << ","
            << "\"bitrate\":" << jnum(par->bit_rate > 0 ? par->bit_rate : 0, 0) << ","
            << "\"rotation\":" << stream_rotation(stream) << ","
            << "\"sampleAspectRatio\":" << jnum(sar_value, 6) << ","
            << "\"displayAspectRatio\":" << jnum(dar, 6) << ","
            << "\"colorSpace\":" << jstr(color_space_name(par->color_space)) << ","
            << "\"colorRange\":" << jstr(color_range_name(par->color_range)) << ","
            << "\"colorPrimaries\":" << jstr(color_primaries_name(par->color_primaries)) << ","
            << "\"colorTransfer\":" << jstr(color_transfer_name(par->color_trc)) << ","
            << "\"attachedPic\":" << jbool((stream->disposition & AV_DISPOSITION_ATTACHED_PIC) != 0) << ","
            << "\"default\":" << jbool((stream->disposition & AV_DISPOSITION_DEFAULT) != 0) << ","
            << "\"language\":" << jstr(stream_metadata(stream, "language")) << ","
            << "\"title\":" << jstr(stream_metadata(stream, "title"))
            << "}";
    }

    out << "],\"audio\":[";
    bool first_audio = true;
    for (unsigned i = 0; i < fmt->nb_streams; i++) {
        AVStream* stream = fmt->streams[i];
        AVCodecParameters* par = stream->codecpar;
        if (par->codec_type != AVMEDIA_TYPE_AUDIO) continue;

        char layout[128] = {0};
        av_channel_layout_describe(&par->ch_layout, layout, sizeof(layout));
        const AVCodecDescriptor* descriptor = avcodec_descriptor_get(par->codec_id);
        const char* profile_name = avcodec_profile_name(par->codec_id, par->profile);

        if (!first_audio) out << ",";
        first_audio = false;
        out << "{"
            << "\"index\":" << stream->index << ","
            << "\"codec\":" << jstr(safe_string(avcodec_get_name(par->codec_id))) << ","
            << "\"codecLongName\":" << jstr(safe_string(descriptor ? descriptor->long_name : nullptr)) << ","
            << "\"profile\":" << jstr(safe_string(profile_name)) << ","
            << "\"sampleRate\":" << par->sample_rate << ","
            << "\"channels\":" << par->ch_layout.nb_channels << ","
            << "\"channelLayout\":" << jstr(safe_string(layout)) << ","
            << "\"bitrate\":" << jnum(par->bit_rate > 0 ? par->bit_rate : 0, 0) << ","
            << "\"duration\":" << jnum(stream_duration_seconds(fmt, stream)) << ","
            << "\"default\":" << jbool((stream->disposition & AV_DISPOSITION_DEFAULT) != 0) << ","
            << "\"language\":" << jstr(stream_metadata(stream, "language")) << ","
            << "\"title\":" << jstr(stream_metadata(stream, "title"))
            << "}";
    }
    out << "]}";

    avformat_close_input(&fmt);
    return out.str();
}

// ---------------------------------------------------------------------------
// Stateful pull reader
// ---------------------------------------------------------------------------

class Reader {
public:
    Reader() = default;
    ~Reader() { close(); }

    bool open(const std::string& path, int video_index, int audio_index, int sample_rate);
    int seek(double seconds);

    // Returns 1 for a frame, 0 at EOF, -1 on error.
    int next_video();
    // Returns the number of interleaved stereo frames copied to audioChunk,
    // 0 at EOF, -1 on error.
    int next_audio(int max_frames);

    const std::string& error() const { return error_; }
    const uint8_t* video_data() const { return vout_.empty() ? nullptr : vout_.data(); }
    int video_size() const { return static_cast<int>(vout_.size()); }
    int video_width() const { return vout_w_; }
    int video_height() const { return vout_h_; }
    int video_color_space() const { return vcolor_; }
    double video_pts() const { return vpts_; }
    double video_duration() const { return vdur_; }
    const float* audio_data() const { return audio_chunk_.empty() ? nullptr : audio_chunk_.data(); }
    int audio_frames() const { return achunk_frames_; }
    double audio_pts() const { return achunk_pts_; }

private:
    void close();
    void clear_queues();
    void set_error(const std::string& message) { error_ = message; fatal_ = true; }
    AVPacket* next_packet(std::deque<AVPacket*>& queue);
    int receive_video_frame(AVFrame* frame);
    int receive_audio_frame(AVFrame* frame);
    bool convert_video(AVFrame* frame, double pts, double duration);
    int  convert_audio(AVFrame* frame, double pts, double duration);
    void reset_audio_resampler();
    void append_audio(const float* samples, int frames, double first_pts);
    void compact_audio();

    AVFormatContext* fmt_ = nullptr;
    AVCodecContext* vctx_ = nullptr;
    AVCodecContext* actx_ = nullptr;
    int vindex_ = -1;
    int aindex_ = -1;
    SwsContext* sws_ = nullptr;
    int sws_w_ = 0;
    int sws_h_ = 0;
    int sws_fmt_ = -1;
    SwrContext* swr_ = nullptr;
    int out_rate_ = 48000;

    std::deque<AVPacket*> vpackets_;
    std::deque<AVPacket*> apackets_;
    bool demux_eof_ = false;
    bool vflush_sent_ = false;
    bool aflush_sent_ = false;
    bool vdone_ = false;
    bool adone_ = false;
    bool fatal_ = false;
    double start_offset_ = 0.0;
    double discard_until_ = 0.0;
    double last_video_pts_ = 0.0;
    double last_audio_end_ = 0.0;
    double video_fps_ = 30.0;

    std::vector<uint8_t> vout_;
    int vout_w_ = 0;
    int vout_h_ = 0;
    int vcolor_ = 0;
    double vpts_ = 0.0;
    double vdur_ = 0.0;

    std::vector<float> audio_;
    size_t audio_read_ = 0; // in floats
    double audio_pending_pts_ = std::numeric_limits<double>::quiet_NaN();
    std::vector<float> audio_chunk_;
    int achunk_frames_ = 0;
    double achunk_pts_ = 0.0;

    std::string error_;
};

void Reader::close() {
    clear_queues();
    if (sws_) {
        sws_freeContext(sws_);
        sws_ = nullptr;
    }
    if (swr_) {
        swr_free(&swr_);
        swr_ = nullptr;
    }
    if (vctx_) avcodec_free_context(&vctx_);
    if (actx_) avcodec_free_context(&actx_);
    if (fmt_) avformat_close_input(&fmt_);
    vindex_ = aindex_ = -1;
}

void Reader::clear_queues() {
    for (AVPacket* packet : vpackets_) av_packet_free(&packet);
    for (AVPacket* packet : apackets_) av_packet_free(&packet);
    vpackets_.clear();
    apackets_.clear();
}

void Reader::reset_audio_resampler() {
    if (swr_) {
        swr_free(&swr_);
        swr_ = nullptr;
    }
}

bool Reader::open(const std::string& path, int video_index, int audio_index, int sample_rate) {
    close();
    av_log_set_level(AV_LOG_QUIET);
    error_.clear();
    out_rate_ = sample_rate > 0 ? sample_rate : 48000;

    int ret = avformat_open_input(&fmt_, path.c_str(), nullptr, nullptr);
    if (ret < 0) {
        error_ = "Could not open media: " + av_error_string(ret);
        return false;
    }
    ret = avformat_find_stream_info(fmt_, nullptr);
    if (ret < 0) {
        error_ = "Could not read stream info: " + av_error_string(ret);
        close();
        return false;
    }

    start_offset_ = fmt_->start_time != AV_NOPTS_VALUE
        ? static_cast<double>(fmt_->start_time) / AV_TIME_BASE
        : 0.0;

    if (video_index >= 0) {
        if (static_cast<unsigned>(video_index) >= fmt_->nb_streams) {
            error_ = "Invalid video stream";
            close();
            return false;
        }
        AVStream* stream = fmt_->streams[video_index];
        if (stream->codecpar->codec_type != AVMEDIA_TYPE_VIDEO) {
            error_ = "Selected stream is not video";
            close();
            return false;
        }
        const AVCodec* codec = avcodec_find_decoder(stream->codecpar->codec_id);
        if (!codec) {
            error_ = "No decoder for video codec " + safe_string(avcodec_get_name(stream->codecpar->codec_id));
            close();
            return false;
        }
        vctx_ = avcodec_alloc_context3(codec);
        if (!vctx_) {
            error_ = "Could not allocate video decoder";
            close();
            return false;
        }
        ret = avcodec_parameters_to_context(vctx_, stream->codecpar);
        if (ret < 0) {
            error_ = "Could not configure video decoder: " + av_error_string(ret);
            close();
            return false;
        }
        vctx_->pkt_timebase = stream->time_base;
        vctx_->thread_count = 2;
        vctx_->thread_type = FF_THREAD_FRAME;
        vctx_->strict_std_compliance = FF_COMPLIANCE_EXPERIMENTAL;
        ret = avcodec_open2(vctx_, codec, nullptr);
        if (ret < 0) {
            error_ = "Could not open video decoder: " + av_error_string(ret);
            close();
            return false;
        }
        vindex_ = video_index;
        video_fps_ = stream_fps(fmt_, stream);
        if (video_fps_ <= 0.0) video_fps_ = 30.0;
    }

    if (audio_index >= 0) {
        if (static_cast<unsigned>(audio_index) >= fmt_->nb_streams) {
            error_ = "Invalid audio stream";
            close();
            return false;
        }
        AVStream* stream = fmt_->streams[audio_index];
        if (stream->codecpar->codec_type != AVMEDIA_TYPE_AUDIO) {
            error_ = "Selected stream is not audio";
            close();
            return false;
        }
        const AVCodec* codec = avcodec_find_decoder(stream->codecpar->codec_id);
        if (!codec) {
            error_ = "No decoder for audio codec " + safe_string(avcodec_get_name(stream->codecpar->codec_id));
            close();
            return false;
        }
        actx_ = avcodec_alloc_context3(codec);
        if (!actx_) {
            error_ = "Could not allocate audio decoder";
            close();
            return false;
        }
        ret = avcodec_parameters_to_context(actx_, stream->codecpar);
        if (ret < 0) {
            error_ = "Could not configure audio decoder: " + av_error_string(ret);
            close();
            return false;
        }
        actx_->pkt_timebase = stream->time_base;
        actx_->strict_std_compliance = FF_COMPLIANCE_EXPERIMENTAL;
        ret = avcodec_open2(actx_, codec, nullptr);
        if (ret < 0) {
            error_ = "Could not open audio decoder: " + av_error_string(ret);
            close();
            return false;
        }
        aindex_ = audio_index;
    }

    last_video_pts_ = 0.0;
    last_audio_end_ = 0.0;
    return true;
}

AVPacket* Reader::next_packet(std::deque<AVPacket*>& queue) {
    while (queue.empty() && !demux_eof_ && !fatal_) {
        AVPacket* packet = av_packet_alloc();
        if (!packet) {
            set_error("Out of memory while reading packets");
            return nullptr;
        }
        const int ret = av_read_frame(fmt_, packet);
        if (ret < 0) {
            av_packet_free(&packet);
            if (ret == AVERROR_EOF) {
                demux_eof_ = true;
            } else {
                // Treat demux errors as end of stream but surface the reason.
                demux_eof_ = true;
                set_error("Could not read media: " + av_error_string(ret));
            }
            break;
        }
        if (packet->stream_index == vindex_ && vctx_) {
            vpackets_.push_back(packet);
        } else if (packet->stream_index == aindex_ && actx_) {
            apackets_.push_back(packet);
        } else {
            av_packet_free(&packet);
        }
    }
    if (queue.empty()) return nullptr;
    AVPacket* packet = queue.front();
    queue.pop_front();
    return packet;
}

int Reader::receive_video_frame(AVFrame* frame) {
    for (;;) {
        if (fatal_) return -1;
        int ret = avcodec_receive_frame(vctx_, frame);
        if (ret == 0) return 1;
        if (ret == AVERROR_EOF) {
            vdone_ = true;
            return 0;
        }
        if (ret != AVERROR(EAGAIN)) {
            set_error("Video decode failed: " + av_error_string(ret));
            return -1;
        }

        AVPacket* packet = next_packet(vpackets_);
        if (fatal_) {
            if (packet) av_packet_free(&packet);
            return -1;
        }
        if (!packet) {
            if (!vflush_sent_) {
                vflush_sent_ = true;
                ret = avcodec_send_packet(vctx_, nullptr);
                if (ret < 0 && ret != AVERROR_EOF) {
                    set_error("Video flush failed: " + av_error_string(ret));
                    return -1;
                }
            } else {
                vdone_ = true;
                return 0;
            }
        } else {
            ret = avcodec_send_packet(vctx_, packet);
            av_packet_free(&packet);
            if (ret < 0 && ret != AVERROR(EAGAIN) && ret != AVERROR_EOF) {
                set_error("Video decode failed: " + av_error_string(ret));
                return -1;
            }
        }
    }
}

int Reader::receive_audio_frame(AVFrame* frame) {
    for (;;) {
        if (fatal_) return -1;
        int ret = avcodec_receive_frame(actx_, frame);
        if (ret == 0) return 1;
        if (ret == AVERROR_EOF) {
            adone_ = true;
            return 0;
        }
        if (ret != AVERROR(EAGAIN)) {
            set_error("Audio decode failed: " + av_error_string(ret));
            return -1;
        }

        AVPacket* packet = next_packet(apackets_);
        if (fatal_) {
            if (packet) av_packet_free(&packet);
            return -1;
        }
        if (!packet) {
            if (!aflush_sent_) {
                aflush_sent_ = true;
                ret = avcodec_send_packet(actx_, nullptr);
                if (ret < 0 && ret != AVERROR_EOF) {
                    set_error("Audio flush failed: " + av_error_string(ret));
                    return -1;
                }
            } else {
                adone_ = true;
                return 0;
            }
        } else {
            ret = avcodec_send_packet(actx_, packet);
            av_packet_free(&packet);
            if (ret < 0 && ret != AVERROR(EAGAIN) && ret != AVERROR_EOF) {
                set_error("Audio decode failed: " + av_error_string(ret));
                return -1;
            }
        }
    }
}

bool Reader::convert_video(AVFrame* frame, double pts, double duration) {
    const int out_w = frame->width > 0 ? (frame->width + 1) & ~1 : 0;
    const int out_h = frame->height > 0 ? (frame->height + 1) & ~1 : 0;
    if (out_w <= 0 || out_h <= 0) {
        set_error("Video frame has invalid dimensions");
        return false;
    }
    const int src_fmt = frame->format;
    if (!sws_ || sws_w_ != out_w || sws_h_ != out_h || sws_fmt_ != src_fmt) {
        if (sws_) sws_freeContext(sws_);
        sws_ = sws_getContext(
            frame->width,
            frame->height,
            static_cast<AVPixelFormat>(src_fmt),
            out_w,
            out_h,
            AV_PIX_FMT_NV12,
            SWS_BILINEAR,
            nullptr,
            nullptr,
            nullptr);
        if (!sws_) {
            set_error("Could not create the video converter");
            return false;
        }
        sws_w_ = out_w;
        sws_h_ = out_h;
        sws_fmt_ = src_fmt;
    }

    AVColorSpace space = frame->colorspace;
    if (space == AVCOL_SPC_UNSPECIFIED || space == AVCOL_SPC_RESERVED) {
        space = frame->height >= 720 ? AVCOL_SPC_BT709 : AVCOL_SPC_SMPTE170M;
    }
    if (space == AVCOL_SPC_BT709) vcolor_ = 1;
    else if (space == AVCOL_SPC_BT2020_NCL || space == AVCOL_SPC_BT2020_CL) vcolor_ = 2;
    else vcolor_ = 0;

    const int src_range = frame->color_range == AVCOL_RANGE_JPEG ? 1 : 0;
    const int* coefficients = sws_getCoefficients(space);
    sws_setColorspaceDetails(sws_, coefficients, src_range, coefficients, 0, 0, 1 << 16, 1 << 16);

    vout_.resize(static_cast<size_t>(out_w) * out_h * 3 / 2);
    uint8_t* dst_data[4] = {vout_.data(), vout_.data() + static_cast<size_t>(out_w) * out_h, nullptr, nullptr};
    int dst_linesize[4] = {out_w, out_w, 0, 0};
    const int scaled = sws_scale(
        sws_,
        frame->data,
        frame->linesize,
        0,
        frame->height,
        dst_data,
        dst_linesize);
    if (scaled <= 0) {
        set_error("Video conversion failed");
        return false;
    }
    vout_w_ = out_w;
    vout_h_ = out_h;
    vpts_ = pts;
    vdur_ = duration;
    return true;
}

int Reader::next_video() {
    if (!vctx_ || vdone_) return 0;
    if (fatal_) return -1;

    AVFrame* frame = av_frame_alloc();
    if (!frame) {
        set_error("Out of memory while decoding video");
        return -1;
    }

    int result = 0;
    for (;;) {
        const int got = receive_video_frame(frame);
        if (got < 0) {
            result = -1;
            break;
        }
        if (got == 0) {
            result = 0;
            break;
        }

        int64_t ts = frame->best_effort_timestamp;
        if (ts == AV_NOPTS_VALUE) ts = frame->pts;
        double pts = std::numeric_limits<double>::quiet_NaN();
        if (ts != AV_NOPTS_VALUE) {
            pts = static_cast<double>(ts) * av_q2d(fmt_->streams[vindex_]->time_base) - start_offset_;
        }
        double duration = frame->duration > 0
            ? static_cast<double>(frame->duration) * av_q2d(fmt_->streams[vindex_]->time_base)
            : (video_fps_ > 0.0 ? 1.0 / video_fps_ : 1.0 / 30.0);
        if (!std::isfinite(pts)) {
            pts = vdone_ ? last_video_pts_ : last_video_pts_ + duration;
        }
        if (!(duration > 0.0)) duration = 1.0 / 30.0;
        last_video_pts_ = pts;

        const double end = pts + duration;
        if (discard_until_ > kEpsilon && end <= discard_until_ + kEpsilon) {
            av_frame_unref(frame);
            continue;
        }

        if (!convert_video(frame, pts, duration)) {
            result = -1;
            break;
        }
        av_frame_unref(frame);
        result = 1;
        break;
    }

    av_frame_free(&frame);
    return result;
}

void Reader::append_audio(const float* samples, int frames, double first_pts) {
    if (frames <= 0) return;
    if (!std::isfinite(audio_pending_pts_)) {
        audio_pending_pts_ = first_pts;
        last_audio_end_ = first_pts + static_cast<double>(frames) / out_rate_;
    } else {
        last_audio_end_ += static_cast<double>(frames) / out_rate_;
    }
    audio_.insert(audio_.end(), samples, samples + static_cast<size_t>(frames) * 2);
}

void Reader::compact_audio() {
    if (audio_read_ == 0) return;
    if (audio_read_ >= audio_.size()) {
        audio_.clear();
        audio_read_ = 0;
    } else if (audio_read_ > 65536) {
        audio_.erase(audio_.begin(), audio_.begin() + static_cast<std::ptrdiff_t>(audio_read_));
        audio_read_ = 0;
    }
}

int Reader::convert_audio(AVFrame* frame, double pts, double duration) {
    if (!swr_) {
        AVChannelLayout out_layout;
        av_channel_layout_default(&out_layout, 2);
        int ret = swr_alloc_set_opts2(
            &swr_,
            &out_layout,
            AV_SAMPLE_FMT_FLT,
            out_rate_,
            &frame->ch_layout,
            static_cast<AVSampleFormat>(frame->format),
            frame->sample_rate,
            0,
            nullptr);
        av_channel_layout_uninit(&out_layout);
        if (ret < 0 || !swr_) {
            set_error("Could not create the audio converter: " + av_error_string(ret));
            return -1;
        }
        ret = swr_init(swr_);
        if (ret < 0) {
            set_error("Could not initialise the audio converter: " + av_error_string(ret));
            return -1;
        }
    }

    int capacity = swr_get_out_samples(swr_, frame->nb_samples);
    if (capacity <= 0) capacity = frame->nb_samples * 2 + 64;
    std::vector<float> converted(static_cast<size_t>(capacity) * 2);
    uint8_t* out_planes[1] = {reinterpret_cast<uint8_t*>(converted.data())};
    const int got = swr_convert(
        swr_,
        out_planes,
        capacity,
        const_cast<const uint8_t**>(frame->extended_data),
        frame->nb_samples);
    if (got < 0) {
        set_error("Audio conversion failed: " + av_error_string(got));
        return -1;
    }
    if (got == 0) return 0;

    int skip = 0;
    double kept_pts = pts;
    if (discard_until_ > kEpsilon && std::isfinite(pts)) {
        const double end = pts + duration;
        if (end <= discard_until_ + kEpsilon) {
            return 0;
        }
        if (pts < discard_until_) {
            skip = static_cast<int>(std::llround((discard_until_ - pts) * out_rate_));
            skip = std::clamp(skip, 0, got);
            kept_pts = discard_until_;
        }
    }
    const int remaining = got - skip;
    if (remaining <= 0) return 0;
    if (!std::isfinite(kept_pts)) {
        kept_pts = std::isfinite(last_audio_end_) ? last_audio_end_ : 0.0;
    }
    append_audio(converted.data() + static_cast<size_t>(skip) * 2, remaining, kept_pts);
    return 0;
}

int Reader::next_audio(int max_frames) {
    if (!actx_ || max_frames <= 0) return 0;
    if (fatal_) return -1;
    achunk_frames_ = 0;

    AVFrame* frame = av_frame_alloc();
    if (!frame) {
        set_error("Out of memory while decoding audio");
        return -1;
    }

    int result = 0;
    for (;;) {
        const size_t available = (audio_.size() - audio_read_) / 2;
        if (static_cast<int>(available) >= max_frames) {
            result = max_frames;
            break;
        }
        if (adone_) {
            result = static_cast<int>(available);
            break;
        }

        const int got = receive_audio_frame(frame);
        if (got < 0) {
            result = -1;
            break;
        }
        if (got == 0) {
            result = static_cast<int>(std::min<size_t>(available, static_cast<size_t>(max_frames)));
            break;
        }

        int64_t ts = frame->best_effort_timestamp;
        if (ts == AV_NOPTS_VALUE) ts = frame->pts;
        double pts = std::numeric_limits<double>::quiet_NaN();
        if (ts != AV_NOPTS_VALUE) {
            pts = static_cast<double>(ts) * av_q2d(fmt_->streams[aindex_]->time_base) - start_offset_;
        }
        double duration = frame->sample_rate > 0
            ? static_cast<double>(frame->nb_samples) / frame->sample_rate
            : 0.0;
        if (convert_audio(frame, pts, duration) < 0) {
            result = -1;
            break;
        }
        av_frame_unref(frame);
    }
    av_frame_free(&frame);

    if (result <= 0) return result > 0 ? result : (fatal_ ? -1 : 0);

    const int frames = std::min<int>(result, max_frames);
    audio_chunk_.resize(static_cast<size_t>(frames) * 2);
    std::memcpy(
        audio_chunk_.data(),
        audio_.data() + audio_read_,
        static_cast<size_t>(frames) * 2 * sizeof(float));
    achunk_frames_ = frames;
    achunk_pts_ = audio_pending_pts_;
    if (!std::isfinite(achunk_pts_)) achunk_pts_ = 0.0;
    audio_pending_pts_ = achunk_pts_ + static_cast<double>(frames) / out_rate_;
    audio_read_ += static_cast<size_t>(frames) * 2;
    compact_audio();
    return frames;
}

int Reader::seek(double seconds) {
    if (!fmt_) return -1;
    if (!std::isfinite(seconds) || seconds < 0.0) seconds = 0.0;

    // Clamp to the reported duration when there is one.
    const double duration = format_duration_seconds(fmt_);
    if (duration > 0.0 && seconds > duration) seconds = duration;

    const int64_t target = static_cast<int64_t>(std::llround((start_offset_ + seconds) * AV_TIME_BASE));
    int ret = av_seek_frame(fmt_, -1, target, AVSEEK_FLAG_BACKWARD);
    if (ret < 0) {
        error_ = "Could not seek: " + av_error_string(ret);
        return -1;
    }
    avformat_flush(fmt_);
    clear_queues();
    if (vctx_) avcodec_flush_buffers(vctx_);
    if (actx_) avcodec_flush_buffers(actx_);
    reset_audio_resampler();
    audio_.clear();
    audio_read_ = 0;
    audio_chunk_.clear();
    achunk_frames_ = 0;
    audio_pending_pts_ = std::numeric_limits<double>::quiet_NaN();
    vout_.clear();
    demux_eof_ = false;
    vflush_sent_ = false;
    aflush_sent_ = false;
    vdone_ = false;
    adone_ = false;
    fatal_ = false;
    error_.clear();
    discard_until_ = seconds;
    last_video_pts_ = seconds;
    last_audio_end_ = seconds;
    return 0;
}

// ---------------------------------------------------------------------------
// C ABI exported to the worker
// ---------------------------------------------------------------------------

std::vector<Reader*> g_readers;

Reader* reader_at(int handle) {
    if (handle < 0 || static_cast<size_t>(handle) >= g_readers.size()) return nullptr;
    return g_readers[static_cast<size_t>(handle)];
}

} // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE const char* fw_read_probe(const char* path) {
    av_log_set_level(AV_LOG_QUIET);
    g_probe_result = probe_file(path ? std::string(path) : std::string());
    return g_probe_result.c_str();
}

EMSCRIPTEN_KEEPALIVE const char* fw_read_version() {
    return g_version;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_open(const char* path, int video_index, int audio_index, int sample_rate) {
    Reader* reader = new Reader();
    if (!reader->open(path ? std::string(path) : std::string(), video_index, audio_index, sample_rate)) {
        delete reader;
        return -1;
    }
    int handle = -1;
    for (size_t i = 0; i < g_readers.size(); i++) {
        if (!g_readers[i]) {
            handle = static_cast<int>(i);
            g_readers[i] = reader;
            break;
        }
    }
    if (handle < 0) {
        handle = static_cast<int>(g_readers.size());
        g_readers.push_back(reader);
    }
    return handle;
}

EMSCRIPTEN_KEEPALIVE void fw_reader_close(int handle) {
    Reader* reader = reader_at(handle);
    if (!reader) return;
    g_readers[static_cast<size_t>(handle)] = nullptr;
    delete reader;
}

EMSCRIPTEN_KEEPALIVE const char* fw_reader_error(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->error().c_str() : "Invalid reader handle";
}

EMSCRIPTEN_KEEPALIVE int fw_reader_seek(int handle, double seconds) {
    Reader* reader = reader_at(handle);
    return reader ? reader->seek(seconds) : -1;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_next_video(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->next_video() : -1;
}

EMSCRIPTEN_KEEPALIVE const unsigned char* fw_reader_video_data(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->video_data() : nullptr;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_video_size(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->video_size() : 0;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_video_width(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->video_width() : 0;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_video_height(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->video_height() : 0;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_video_color_space(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->video_color_space() : 0;
}

EMSCRIPTEN_KEEPALIVE double fw_reader_video_pts(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->video_pts() : 0.0;
}

EMSCRIPTEN_KEEPALIVE double fw_reader_video_duration(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->video_duration() : 0.0;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_next_audio(int handle, int max_frames) {
    Reader* reader = reader_at(handle);
    return reader ? reader->next_audio(max_frames) : -1;
}

EMSCRIPTEN_KEEPALIVE const float* fw_reader_audio_data(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->audio_data() : nullptr;
}

EMSCRIPTEN_KEEPALIVE int fw_reader_audio_frames(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->audio_frames() : 0;
}

EMSCRIPTEN_KEEPALIVE double fw_reader_audio_pts(int handle) {
    Reader* reader = reader_at(handle);
    return reader ? reader->audio_pts() : 0.0;
}

} // extern "C"
