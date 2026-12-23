/*
 * SSIMULACRA2 (fast derivative) bridge for FFWetrics.
 *
 * Wraps the vendored fssimu2 0.2.0 implementation (Apache-2.0), which scores
 * packed 8-bit sRGB RGB24 frames. The context holds one reusable workspace.
 */

#ifndef FFWETRICS_SSIMU2_BRIDGE_H
#define FFWETRICS_SSIMU2_BRIDGE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct FwSsimu2Context FwSsimu2Context;

enum {
    FW_SSIMU2_OK = 0,
    FW_SSIMU2_INVALID_ARGUMENT = 1,
    FW_SSIMU2_OUT_OF_MEMORY = 2,
};

const char *fw_ssimu2_version(void);
FwSsimu2Context *fw_ssimu2_open(unsigned width, unsigned height);
int fw_ssimu2_score(FwSsimu2Context *ctx,
                    const uint8_t *reference,
                    const uint8_t *distorted,
                    unsigned width,
                    unsigned height,
                    double *out_score);
void fw_ssimu2_close(FwSsimu2Context *ctx);

#ifdef __cplusplus
}
#endif

#endif
