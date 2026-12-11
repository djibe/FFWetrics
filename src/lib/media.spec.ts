import { describe, expect, it } from 'vitest';
import { lengthWarning } from './media';
import type { ProbeInfo } from './types';

function probe(duration: number, fps = 25, frames = Math.round(duration * fps)): ProbeInfo {
	return {
		width: 1920,
		height: 1080,
		fps,
		duration,
		bitrate: 4_000_000,
		bitDepth: 8,
		frames,
		codec: 'h264',
		pixelFormat: 'yuv420p',
		colorRange: 'tv',
		container: 'mov,mp4'
	};
}

describe('lengthWarning', () => {
	it('ignores matching frame counts and durations', () => {
		expect(lengthWarning(probe(3), probe(3))).toBeNull();
	});

	it('allows a one-frame muxing difference', () => {
		expect(lengthWarning(probe(3, 25, 75), probe(3, 25, 74))).toBeNull();
		expect(lengthWarning(probe(3, 25, 75), probe(3, 25, 76))).toBeNull();
	});

	it('reports fewer and more frames', () => {
		const fewer = lengthWarning(probe(3, 25, 75), probe(3, 25, 72));
		expect(fewer).toContain('3 fewer frames');
		expect(fewer).toContain('72 vs 75');
		expect(fewer).toContain('Both must have the same length');

		expect(lengthWarning(probe(3, 25, 75), probe(3, 25, 80))).toContain('5 more frames');
	});

	it('falls back to duration when frame counts are unavailable', () => {
		expect(lengthWarning(probe(3, 25, 0), probe(3.4, 25, 0))).toBeNull();
		const warning = lengthWarning(probe(3, 25, 0), probe(2.4, 25, 0));
		expect(warning).toContain('0.60s shorter');
		expect(warning).toContain('3.00s vs 2.40s');
	});

	it('falls back to duration when frame rates differ', () => {
		expect(lengthWarning(probe(3, 25, 75), probe(3, 30, 90))).toBeNull();
		expect(lengthWarning(probe(3, 25, 75), probe(2.4, 30, 72))).toContain('0.60s shorter');
	});

	it('falls back to duration when frame rates are unknown', () => {
		expect(lengthWarning(probe(3, 0, 75), probe(2.4, 0, 70))).toContain('0.60s shorter');
	});

	it('ignores unknown durations', () => {
		expect(lengthWarning(probe(0, 25, 0), probe(3, 25, 0))).toBeNull();
		expect(lengthWarning(probe(3, 25, 0), probe(0, 25, 0))).toBeNull();
	});
});
