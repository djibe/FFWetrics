import { describe, expect, it } from 'vitest';
import { clampTime, displaySize, formatClock } from './format';

describe('formatClock', () => {
	it('formats short and long media times', () => {
		expect(formatClock(0)).toBe('0:00');
		expect(formatClock(9.9)).toBe('0:09');
		expect(formatClock(65)).toBe('1:05');
		expect(formatClock(3661)).toBe('1:01:01');
		expect(formatClock(Number.NaN)).toBe('0:00');
	});
});

describe('clampTime', () => {
	it('clamps seek targets to the known duration', () => {
		expect(clampTime(-5, 10)).toBe(0);
		expect(clampTime(5, 10)).toBe(5);
		expect(clampTime(15, 10)).toBe(10);
		expect(clampTime(Number.NaN, 10)).toBe(0);
	});
});

describe('displaySize', () => {
	it('applies sample aspect ratio and swaps dimensions for quarter turns', () => {
		expect(displaySize(1920, 1080, 1, 0)).toEqual({ width: 1920, height: 1080 });
		expect(displaySize(720, 576, 16 / 15, 0)).toEqual({ width: 768, height: 576 });
		expect(displaySize(1920, 1080, 1, 90)).toEqual({ width: 1080, height: 1920 });
		expect(displaySize(1920, 1080, 1, -90)).toEqual({ width: 1080, height: 1920 });
		expect(displaySize(1920, 1080, 1, 180)).toEqual({ width: 1920, height: 1080 });
	});
});
