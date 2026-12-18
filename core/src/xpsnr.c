/*
 * XPSNR (eXtended Perceptually weighted Signal-to-Noise Ratio) for FFWetrics.
 *
 * Port of the 8-bit YUV 4:2:0 path of FFmpeg 9.0.3 libavfilter/vf_xpsnr.c.
 * The block layout, constants and filtering rules are unchanged. Adaptations:
 *   - the decoded 8-bit planes are read directly (any stride) instead of being
 *     copied into int16 buffers first; the math is identical for 8-bit input;
 *   - the two-frame luma history is stored as uint8 (samples are 0..255),
 *     which yields the same differences when widened to int;
 *   - AVFilter/framesync plumbing is replaced by the small API in xpsnr.h.
 *
 * FFmpeg's loops assume every sample visited around a block is inside the
 * plane; for odd picture sizes at the bottom/right edge they can step up to
 * two samples past it. The accessors below clamp reads to the plane edge and
 * ignore out-of-plane history writes so the WebAssembly build never traps.
 * Where the upstream loops stay in bounds the clamping is a no-op and the
 * scores match FFmpeg's vf_xpsnr.
 *
 * Copyright (c) 2024 Christian R. Helmrich
 * Copyright (c) 2024 Christian Lehmann
 * Copyright (c) 2024 Christian Stoffers
 *
 * This file is part of FFmpeg.
 *
 * FFmpeg is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 2.1 of the License, or (at your option) any later version.
 *
 * FFmpeg is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with FFmpeg; if not, write to the Free Software
 * Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA
 */

#include "xpsnr.h"

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define XPSNR_GAMMA 2
#define XPSNR_DEPTH 8

struct XpsnrContext {
    int width;
    int height;
    int chroma_w;
    int chroma_h;
    int frame_rate;
    int b;            /* block size in luma samples */
    int w_blk;        /* luma block grid width */
    int h_blk;        /* luma block grid height */
    int block_count;  /* allocated entries in sse_luma / weights */
    double avg_act;
    uint64_t max_error_64; /* (2^depth - 1)^2 */
    uint8_t *m1;      /* luma history: previous reference frame */
    uint8_t *m2;      /* luma history: two reference frames ago */
    double *sse_luma; /* per luma block */
    double *weights;  /* per luma block; chroma reuses the luma weights */
    uint64_t wsse64[3];
    double frame_xpsnr[3];
    double sum_wdist[3];
    double sum_xpsnr[3];
    uint64_t num_frames;
};

/* Sample accessors. Out-of-range reads clamp to the plane edge, out-of-plane
 * history writes are dropped (see the file header). */
static inline int plane_at(const uint8_t *p, int stride, int y, int x, int w, int h) {
    if (y < 0) {
        y = 0;
    } else if (y >= h) {
        y = h - 1;
    }
    if (x < 0) {
        x = 0;
    } else if (x >= w) {
        x = w - 1;
    }
    return p[(size_t)y * (size_t)stride + (size_t)x];
}

static inline void plane_put(uint8_t *p, int stride, int y, int x, int w, int h, int value) {
    if ((unsigned)y >= (unsigned)h || (unsigned)x >= (unsigned)w) {
        return;
    }
    p[(size_t)y * (size_t)stride + (size_t)x] = (uint8_t)value;
}

static uint64_t block_sse(const uint8_t *a, int a_stride, const uint8_t *b, int b_stride,
                          int w, int h) {
    uint64_t sse = 0;

    for (int y = 0; y < h; y++) {
        const uint8_t *row_a = a + (size_t)y * (size_t)a_stride;
        const uint8_t *row_b = b + (size_t)y * (size_t)b_stride;
        for (int x = 0; x < w; x++) {
            const int error = (int)row_a[x] - (int)row_b[x];
            sse += (uint64_t)(error * error);
        }
    }
    return sse;
}

/* High-pass with 2:1 downsampling (pictures larger than 2048x1152). */
static uint64_t highds(const uint8_t *p, int stride, int w, int h, int ox, int oy, int x_act,
                       int y_act, int w_act, int h_act) {
    uint64_t sa_act = 0;

    for (int y = y_act; y < h_act; y += 2) {
        for (int x = x_act; x < w_act; x += 2) {
            const int gy = oy + y;
            const int gx = ox + x;
            const int f =
                12 * (plane_at(p, stride, gy, gx, w, h) + plane_at(p, stride, gy, gx + 1, w, h) +
                      plane_at(p, stride, gy + 1, gx, w, h) +
                      plane_at(p, stride, gy + 1, gx + 1, w, h)) -
                3 * (plane_at(p, stride, gy - 1, gx, w, h) +
                     plane_at(p, stride, gy - 1, gx + 1, w, h) +
                     plane_at(p, stride, gy + 2, gx, w, h) +
                     plane_at(p, stride, gy + 2, gx + 1, w, h)) -
                3 * (plane_at(p, stride, gy, gx - 1, w, h) +
                     plane_at(p, stride, gy, gx + 2, w, h) +
                     plane_at(p, stride, gy + 1, gx - 1, w, h) +
                     plane_at(p, stride, gy + 1, gx + 2, w, h)) -
                2 * (plane_at(p, stride, gy - 1, gx - 1, w, h) +
                     plane_at(p, stride, gy - 1, gx + 2, w, h) +
                     plane_at(p, stride, gy + 2, gx - 1, w, h) +
                     plane_at(p, stride, gy + 2, gx + 2, w, h)) -
                (plane_at(p, stride, gy - 2, gx - 1, w, h) +
                 plane_at(p, stride, gy - 2, gx, w, h) +
                 plane_at(p, stride, gy - 2, gx + 1, w, h) +
                 plane_at(p, stride, gy - 2, gx + 2, w, h) +
                 plane_at(p, stride, gy + 3, gx - 1, w, h) +
                 plane_at(p, stride, gy + 3, gx, w, h) +
                 plane_at(p, stride, gy + 3, gx + 1, w, h) +
                 plane_at(p, stride, gy + 3, gx + 2, w, h) +
                 plane_at(p, stride, gy - 1, gx - 2, w, h) +
                 plane_at(p, stride, gy, gx - 2, w, h) +
                 plane_at(p, stride, gy + 1, gx - 2, w, h) +
                 plane_at(p, stride, gy + 2, gx - 2, w, h) +
                 plane_at(p, stride, gy - 1, gx + 3, w, h) +
                 plane_at(p, stride, gy, gx + 3, w, h) +
                 plane_at(p, stride, gy + 1, gx + 3, w, h) +
                 plane_at(p, stride, gy + 2, gx + 3, w, h));
            sa_act += (uint64_t)(f < 0 ? -f : f);
        }
    }
    return sa_act;
}

/* First-order temporal difference of the previous luma frame. */
static uint64_t diff1st(const uint8_t *m0, int o, uint8_t *m1, int hw, int w, int h, int ox,
                        int oy, int block_width, int block_height) {
    uint64_t ta_act = 0;

    for (int y = 0; y < block_height; y += 2) {
        for (int x = 0; x < block_width; x += 2) {
            const int gy = oy + y;
            const int gx = ox + x;
            int t = 0;

            for (int dy = 0; dy < 2; dy++) {
                for (int dx = 0; dx < 2; dx++) {
                    const int cur = plane_at(m0, o, gy + dy, gx + dx, w, h);
                    t += cur - plane_at(m1, hw, gy + dy, gx + dx, w, h);
                    plane_put(m1, hw, gy + dy, gx + dx, w, h, cur);
                }
            }
            ta_act += (uint64_t)(t < 0 ? -t : t);
        }
    }
    return ta_act * XPSNR_GAMMA;
}

/* Second-order temporal difference (frame rate >= 32). */
static uint64_t diff2nd(const uint8_t *m0, int o, uint8_t *m1, uint8_t *m2, int hw, int w, int h,
                        int ox, int oy, int block_width, int block_height) {
    uint64_t ta_act = 0;

    for (int y = 0; y < block_height; y += 2) {
        for (int x = 0; x < block_width; x += 2) {
            const int gy = oy + y;
            const int gx = ox + x;
            int t = 0;

            for (int dy = 0; dy < 2; dy++) {
                for (int dx = 0; dx < 2; dx++) {
                    const int cur = plane_at(m0, o, gy + dy, gx + dx, w, h);
                    const int prev = plane_at(m1, hw, gy + dy, gx + dx, w, h);
                    const int prev2 = plane_at(m2, hw, gy + dy, gx + dx, w, h);

                    t += cur - 2 * prev + prev2;
                    plane_put(m2, hw, gy + dy, gx + dx, w, h, prev);
                    plane_put(m1, hw, gy + dy, gx + dx, w, h, cur);
                }
            }
            ta_act += (uint64_t)(t < 0 ? -t : t);
        }
    }
    return ta_act * XPSNR_GAMMA;
}

/* Block SSE plus its perceptual weight (spatial + temporal activity). */
static double luma_block_sse_and_activity(XpsnrContext *s, const uint8_t *ref, int ref_stride,
                                          const uint8_t *dist, int dist_stride, int ox, int oy,
                                          int block_width, int block_height, double *ms_act) {
    const int w = s->width;
    const int h = s->height;
    /* threshold is a bit more than HD resolution */
    const int b_val = (w * h > 2048 * 1152) ? 2 : 1;
    const int x_act = ox > 0 ? 0 : b_val;
    const int y_act = oy > 0 ? 0 : b_val;
    const int w_act = (ox + block_width < w) ? block_width : block_width - b_val;
    const int h_act = (oy + block_height < h) ? block_height : block_height - b_val;
    uint64_t sa_act = 0;
    uint64_t ta_act = 0;

    const double sse = (double)block_sse(
        ref + (size_t)oy * (size_t)ref_stride + (size_t)ox, ref_stride,
        dist + (size_t)oy * (size_t)dist_stride + (size_t)ox, dist_stride, block_width,
        block_height);

    if (w_act <= x_act || h_act <= y_act) {
        return sse;
    }

    if (b_val > 1) { /* high-pass with downsampling */
        if (w_act > 12) {
            sa_act = highds(ref, ref_stride, w, h, ox, oy, x_act, y_act, w_act, h_act);
        }
    } else { /* <= HD high-pass without downsampling */
        for (int y = y_act; y < h_act; y++) {
            for (int x = x_act; x < w_act; x++) {
                const int gy = oy + y;
                const int gx = ox + x;
                const int f =
                    12 * plane_at(ref, ref_stride, gy, gx, w, h) -
                    2 * (plane_at(ref, ref_stride, gy, gx - 1, w, h) +
                         plane_at(ref, ref_stride, gy, gx + 1, w, h) +
                         plane_at(ref, ref_stride, gy - 1, gx, w, h) +
                         plane_at(ref, ref_stride, gy + 1, gx, w, h)) -
                    (plane_at(ref, ref_stride, gy - 1, gx - 1, w, h) +
                     plane_at(ref, ref_stride, gy - 1, gx + 1, w, h) +
                     plane_at(ref, ref_stride, gy + 1, gx - 1, w, h) +
                     plane_at(ref, ref_stride, gy + 1, gx + 1, w, h));
                sa_act += (uint64_t)(f < 0 ? -f : f);
            }
        }
    }

    *ms_act = (double)sa_act / ((double)(w_act - x_act) * (double)(h_act - y_act));

    if (b_val > 1) {
        if (s->frame_rate < 32) {
            ta_act = diff1st(ref, ref_stride, s->m1, w, w, h, ox, oy, block_width, block_height);
        } else {
            ta_act = diff2nd(ref, ref_stride, s->m1, s->m2, w, w, h, ox, oy, block_width,
                             block_height);
        }
    } else {
        for (int y = 0; y < block_height; y++) {
            for (int x = 0; x < block_width; x++) {
                const int gy = oy + y;
                const int gx = ox + x;
                const int cur = plane_at(ref, ref_stride, gy, gx, w, h);

                if (s->frame_rate < 32) { /* first-order diff */
                    const int t = cur - plane_at(s->m1, w, gy, gx, w, h);
                    ta_act += XPSNR_GAMMA * (uint64_t)(t < 0 ? -t : t);
                    plane_put(s->m1, w, gy, gx, w, h, cur);
                } else { /* second-order diff (diff of two diffs) */
                    const int prev = plane_at(s->m1, w, gy, gx, w, h);
                    const int t = cur - 2 * prev + plane_at(s->m2, w, gy, gx, w, h);
                    ta_act += XPSNR_GAMMA * (uint64_t)(t < 0 ? -t : t);
                    plane_put(s->m2, w, gy, gx, w, h, prev);
                    plane_put(s->m1, w, gy, gx, w, h, cur);
                }
            }
        }
    }

    /* weight += mean squared temporal activity */
    *ms_act += (double)ta_act / ((double)block_width * (double)block_height);

    /* lower limit, accounts for high-pass gain */
    if (*ms_act < (double)(1 << (XPSNR_DEPTH - 6))) {
        *ms_act = (double)(1 << (XPSNR_DEPTH - 6));
    }
    *ms_act *= *ms_act; /* since SSE is squared */

    return sse;
}

static void xpsnr_measure(XpsnrContext *s, const uint8_t *const ref[3],
                          const uint8_t *const dist[3], const int ref_stride[3],
                          const int dist_stride[3]) {
    const int w = s->width;
    const int h = s->height;
    const int b = s->b;
    const int w_blk = s->w_blk;
    const int luma_blocks = w_blk * s->h_blk;
    double wsse_luma = 0.0;

    for (int c = 0; c < 3; c++) {
        s->wsse64[c] = 0;
    }

    if (b >= 4) {
        int idx_blk = 0;

        for (int y = 0; y < h; y += b) { /* block SSE and perceptual weights */
            const int block_height = (y + b > h) ? h - y : b;

            for (int x = 0; x < w; x += b, idx_blk++) {
                const int block_width = (x + b > w) ? w - x : b;
                double ms_act = 1.0;
                double ms_act_prev = 0.0;

                s->sse_luma[idx_blk] = luma_block_sse_and_activity(
                    s, ref[0], ref_stride[0], dist[0], dist_stride[0], x, y, block_width,
                    block_height, &ms_act);
                s->weights[idx_blk] = 1.0 / sqrt(ms_act);

                if (w * h <= 640 * 480) { /* in-line "min-smoothing" as in the paper */
                    if (x == 0) { /* first column */
                        ms_act_prev = (idx_blk > 1 ? s->weights[idx_blk - 2] : 0.0);
                    } else { /* after first column */
                        ms_act_prev = (x > b ? fmax(s->weights[idx_blk - 2], s->weights[idx_blk])
                                             : s->weights[idx_blk]);
                    }
                    if (idx_blk > w_blk) { /* after the first row and first column */
                        ms_act_prev = fmax(ms_act_prev, s->weights[idx_blk - 1 - w_blk]);
                    }
                    if ((idx_blk > 0) && (s->weights[idx_blk - 1] > ms_act_prev)) {
                        s->weights[idx_blk - 1] = ms_act_prev;
                    }
                    if ((x + b >= w) && (y + b >= h) && (idx_blk > w_blk)) {
                        /* last block in picture */
                        ms_act_prev = fmax(s->weights[idx_blk - 1], s->weights[idx_blk - w_blk]);
                        if (s->weights[idx_blk] > ms_act_prev) {
                            s->weights[idx_blk] = ms_act_prev;
                        }
                    }
                }
            }
        }

        idx_blk = 0;
        for (int y = 0; y < h; y += b) { /* weighted sum for luma (Y) */
            for (int x = 0; x < w; x += b, idx_blk++) {
                wsse_luma += s->sse_luma[idx_blk] * s->weights[idx_blk];
            }
        }
        s->wsse64[0] = wsse_luma <= 0.0 ? 0 : (uint64_t)(wsse_luma * s->avg_act + 0.5);
    }

    for (int c = 0; c < 3; c++) { /* finalize WSSE value for each component */
        const int pw = (c == 0) ? w : s->chroma_w;
        const int ph = (c == 0) ? h : s->chroma_h;
        const int rstride = ref_stride[c];
        const int dstride = dist_stride[c];

        if (b < 4) { /* picture is too small for XPSNR, use non-weighted PSNR */
            s->wsse64[c] = block_sse(ref[c], rstride, dist[c], dstride, pw, ph);
        } else if (c > 0) { /* b >= 4: luma was already calculated above */
            int bx = (b * pw) / w;
            int by = (b * ph) / h;
            double wsse_chroma = 0.0;
            int idx_blk = 0;

            if (bx < 1) {
                bx = 1;
            }
            if (by < 1) {
                by = 1;
            }

            for (int y = 0; y < ph; y += by) { /* Cb/Cr XPSNR uses the luma weights */
                const int block_height = (y + by > ph) ? ph - y : by;

                for (int x = 0; x < pw; x += bx, idx_blk++) {
                    const int block_width = (x + bx > pw) ? pw - x : bx;
                    const double weight = idx_blk < luma_blocks ? s->weights[idx_blk] : 0.0;

                    wsse_chroma +=
                        (double)block_sse(ref[c] + (size_t)y * (size_t)rstride + (size_t)x,
                                          rstride,
                                          dist[c] + (size_t)y * (size_t)dstride + (size_t)x,
                                          dstride, block_width, block_height) *
                        weight;
                }
            }
            s->wsse64[c] =
                wsse_chroma <= 0.0 ? 0 : (uint64_t)(wsse_chroma * s->avg_act + 0.5);
        }
    }
}

static double pooled_xpsnr(double sum_wdist, double sum_xpsnr, int w, int h,
                           uint64_t max_error_64, uint64_t num_frames) {
    if (num_frames == 0) {
        return INFINITY;
    }
    if (sum_wdist >= (double)num_frames) { /* square-mean-root average */
        const double avg_dist = sum_wdist / (double)num_frames;
        const double num64 = (double)w * (double)h * (double)max_error_64;

        return 10.0 * log10(num64 / (avg_dist * avg_dist));
    }
    return sum_xpsnr / (double)num_frames; /* older log-domain average */
}

XpsnrContext *xpsnr_open(int width, int height, int frame_rate) {
    if (width <= 0 || height <= 0) {
        return NULL;
    }

    XpsnrContext *s = (XpsnrContext *)calloc(1, sizeof(*s));
    if (!s) {
        return NULL;
    }

    s->width = width;
    s->height = height;
    s->chroma_w = (width + 1) / 2;
    s->chroma_h = (height + 1) / 2;
    s->frame_rate = frame_rate;
    s->max_error_64 = (1ULL << XPSNR_DEPTH) - 1;
    s->max_error_64 *= s->max_error_64;

    const double r = (double)width * (double)height / (3840.0 * 2160.0);
    int b = 4 * (int)(32.0 * sqrt(r) + 0.5);
    if (b < 1) {
        b = 1;
    }
    s->b = b;
    s->w_blk = (width + b - 1) / b;
    s->h_blk = (height + b - 1) / b;

    int block_count = s->w_blk * s->h_blk;
    if (b >= 4) {
        int bx = (b * s->chroma_w) / width;
        int by = (b * s->chroma_h) / height;
        int chroma_blocks;

        if (bx < 1) {
            bx = 1;
        }
        if (by < 1) {
            by = 1;
        }
        chroma_blocks =
            ((s->chroma_w + bx - 1) / bx) * ((s->chroma_h + by - 1) / by);
        if (chroma_blocks > block_count) {
            block_count = chroma_blocks;
        }
    }
    s->block_count = block_count;

    const double r_safe = r > 0.00001 ? r : 0.00001;
    /* the sqrt(a_pic) normalization, matching FFmpeg's fixed-point code */
    s->avg_act = sqrt(16.0 * (double)(1 << (2 * XPSNR_DEPTH - 9)) / sqrt(r_safe));

    s->sse_luma = (double *)calloc((size_t)block_count, sizeof(double));
    s->weights = (double *)calloc((size_t)block_count, sizeof(double));
    s->m1 = (uint8_t *)calloc((size_t)width * (size_t)height, 1);
    s->m2 = (uint8_t *)calloc((size_t)width * (size_t)height, 1);

    if (!s->sse_luma || !s->weights || !s->m1 || !s->m2) {
        xpsnr_close(s);
        return NULL;
    }
    return s;
}

void xpsnr_close(XpsnrContext *s) {
    if (!s) {
        return;
    }
    free(s->sse_luma);
    free(s->weights);
    free(s->m1);
    free(s->m2);
    free(s);
}

int xpsnr_frame(XpsnrContext *s, const uint8_t *const ref[3], const uint8_t *const dist[3],
                const int ref_stride[3], const int dist_stride[3], double out[3]) {
    if (!s || !ref || !dist || !ref_stride || !dist_stride || !out) {
        return -1;
    }
    for (int c = 0; c < 3; c++) {
        if (!ref[c] || !dist[c]) {
            return -1;
        }
    }

    xpsnr_measure(s, ref, dist, ref_stride, dist_stride);

    for (int c = 0; c < 3; c++) {
        const int pw = (c == 0) ? s->width : s->chroma_w;
        const int ph = (c == 0) ? s->height : s->chroma_h;
        const double sqrt_wsse = sqrt((double)s->wsse64[c]);

        s->frame_xpsnr[c] = pooled_xpsnr(sqrt_wsse, INFINITY, pw, ph, s->max_error_64, 1);
        out[c] = s->frame_xpsnr[c];
    }
    return 0;
}

void xpsnr_add_to_average(XpsnrContext *s) {
    if (!s) {
        return;
    }
    for (int c = 0; c < 3; c++) {
        s->sum_wdist[c] += sqrt((double)s->wsse64[c]);
        s->sum_xpsnr[c] += s->frame_xpsnr[c];
    }
    s->num_frames++;
}

double xpsnr_average(const XpsnrContext *s, int component) {
    if (!s || component < 0 || component > 2) {
        return NAN;
    }
    const int pw = (component == 0) ? s->width : s->chroma_w;
    const int ph = (component == 0) ? s->height : s->chroma_h;

    return pooled_xpsnr(s->sum_wdist[component], s->sum_xpsnr[component], pw, ph,
                        s->max_error_64, s->num_frames);
}
