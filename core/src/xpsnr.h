/*
 * XPSNR (eXtended Perceptually weighted Signal-to-Noise Ratio) for FFWetrics.
 *
 * Port of the 8-bit YUV 4:2:0 path of FFmpeg 9.0.3 libavfilter/vf_xpsnr.c,
 * without the AVFilter/framesync plumbing. The algorithm and constants are
 * unchanged; see xpsnr.c for attribution and licence.
 */

#ifndef FFWETRICS_XPSNR_H
#define FFWETRICS_XPSNR_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct XpsnrContext XpsnrContext;

/*
 * Create a calculator for width x height (luma) 8-bit YUV 4:2:0 pictures.
 * frame_rate is the container frame rate truncated to an integer, matching
 * FFmpeg's vf_xpsnr (a rate >= 32 selects the second-order temporal
 * difference). Returns NULL on invalid dimensions or allocation failure.
 */
XpsnrContext *xpsnr_open(int width, int height, int frame_rate);
void xpsnr_close(XpsnrContext *ctx);

/*
 * Score one frame pair and advance the temporal history. ref/dist point at
 * the Y, U and V planes with the given byte strides; the chroma planes are
 * ((width + 1) / 2) x ((height + 1) / 2). The history must be advanced for
 * every decoded frame, whether or not the frame is reported. out[0..2]
 * receive the per-frame XPSNR of Y, U and V in dB (INFINITY for identical
 * planes, as in FFmpeg). Returns 0 on success, -1 on bad arguments.
 */
int xpsnr_frame(XpsnrContext *ctx,
                const uint8_t *const ref[3], const uint8_t *const dist[3],
                const int ref_stride[3], const int dist_stride[3],
                double out[3]);

/*
 * Add the most recently scored frame to the pooled (sqrt-mean-root) average.
 * Call this only for frames that belong to the reported result.
 */
void xpsnr_add_to_average(XpsnrContext *ctx);

/*
 * Pooled XPSNR over the frames added with xpsnr_add_to_average(), using
 * FFmpeg's sqrt-mean-root pooling. component: 0 = Y, 1 = U, 2 = V.
 */
double xpsnr_average(const XpsnrContext *ctx, int component);

#ifdef __cplusplus
}
#endif

#endif /* FFWETRICS_XPSNR_H */
