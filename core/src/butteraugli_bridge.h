/*
 * Butteraugli bridge for FFWetrics.
 *
 * Wraps the imazen/butteraugli Rust crate, which scores packed 8-bit sRGB
 * RGB24 frames against libjxl-compatible Butteraugli semantics. Lower is
 * better; the crate's quality thresholds are 1.0 (good) and 2.0 (bad).
 */

#ifndef FFWETRICS_BUTTERAUGLI_BRIDGE_H
#define FFWETRICS_BUTTERAUGLI_BRIDGE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
    FW_BUTTERAUGLI_OK = 0,
    FW_BUTTERAUGLI_INVALID_ARGUMENT = 1,
    FW_BUTTERAUGLI_FAILED = 2,
    FW_BUTTERAUGLI_TOO_SMALL = 3,
};

const char *fw_butteraugli_version(void);
int fw_butteraugli_score(const uint8_t *reference,
                         const uint8_t *distorted,
                         uint32_t width,
                         uint32_t height,
                         double *out_score);

#ifdef __cplusplus
}
#endif

#endif
