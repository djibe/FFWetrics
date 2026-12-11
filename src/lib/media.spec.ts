import { describe, expect, it } from 'vitest';
import { lengthTolerance, lengthWarning } from './media';
import type { ProbeInfo } from './types';

function probe(duration: number, fps = 25): ProbeInfo {
	return {
		width: 1920,
		height: 1080,
		fps,
		duration,
		bitrate: 4_000_000,
		bitDepth: 8,
		frames: Math.round(duration * fps),
		codec: 'h264',
		pixelFormat: 'yuv420p',
		colorRange: 'tv',
		container: 'mov,mp4'
	};
}

describe('lengthTolerance', () => {
	it('allows one frame with a 0.1s floor', () => {
		expect(lengthTolerance(25)).toBeCloseTo(0.1);
		expect(lengthTolerance(1)).toBeCloseTo(1);
		expect(lengthTolerance(0)).toBeCloseTo(0.1);
	});
});

describe('lengthWarning', () => {
	it('ignores equal and sub-tolerance durations', () => {
		expect(lengthWarning(probe(3), probe(3))).toBeNull();
		expect(lengthWarning(probe(3), probe(3.05))).toBeNull();
	});

	it('reports a shorter encode with both durations', () => {
		const warning = lengthWarning(probe(3), probe(2.8));
		expect(warning).toContain('0.20s shorter');
		expect(warning).toContain('3.00s vs 2.80s');
		expect(warning).toContain('Both must have the same length');
	});

	it('reports a longer encode', () => {
		expect(lengthWarning(probe(3), probe(8))).toContain('5.00s longer');
	});

	it('uses a full frame tolerance at low frame rates', () => {
		expect(lengthWarning(probe(3, 1), probe(3.9, 1))).toBeNull();
		expect(lengthWarning(probe(3, 1), probe(4.1, 1))).toContain('1.10s longer');
	});

	it('ignores unknown durations', () => {
		expect(lengthWarning(probe(0), probe(3))).toBeNull();
		expect(lengthWarning(probe(3), probe(0))).toBeNull();
	});
});
