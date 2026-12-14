import { describe, expect, it } from 'vitest';
import {
	escapeCsv,
	formatBitrate,
	formatBytes,
	formatDuration,
	formatFrameInterval,
	formatMetricValue,
	formatMilliseconds,
	formatResolution,
	pct,
	truncateMiddle
} from './format';

describe('formatBytes', () => {
	it('formats common sizes', () => {
		expect(formatBytes(0)).toBe('—');
		expect(formatBytes(512)).toBe('512 B');
		expect(formatBytes(2048)).toBe('2.0 KB');
		expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
	});
});

describe('formatDuration', () => {
	it('formats mm:ss and h:mm:ss', () => {
		expect(formatDuration(65)).toBe('1:05');
		expect(formatDuration(3665, true)).toBe('1:01:05');
		expect(formatDuration(0)).toBe('—');
	});
});

describe('formatMetricValue', () => {
	it('handles null and digits', () => {
		expect(formatMetricValue(null)).toBe('—');
		expect(formatMetricValue(Number.NaN)).toBe('—');
		expect(formatMetricValue(92.3456, 2)).toBe('92.35');
		expect(formatMetricValue(0.98765, 4)).toBe('0.9877');
	});
});

describe('formatMilliseconds', () => {
	it('switches units from milliseconds to seconds to duration', () => {
		expect(formatMilliseconds(Number.NaN)).toBe('—');
		expect(formatMilliseconds(-1)).toBe('—');
		expect(formatMilliseconds(4.25)).toBe('4.3 ms');
		expect(formatMilliseconds(42.4)).toBe('42 ms');
		expect(formatMilliseconds(999)).toBe('999 ms');
		expect(formatMilliseconds(1250)).toBe('1.25 s');
		expect(formatMilliseconds(12_500)).toBe('12.5 s');
		expect(formatMilliseconds(65_000)).toBe('1:05');
	});
});

describe('formatFrameInterval', () => {
	it('labels sampling intervals with ordinals', () => {
		expect(formatFrameInterval(1)).toBe('every frame');
		expect(formatFrameInterval(2)).toBe('every 2nd frame');
		expect(formatFrameInterval(3)).toBe('every 3rd frame');
		expect(formatFrameInterval(4)).toBe('every 4th frame');
		expect(formatFrameInterval(11)).toBe('every 11th frame');
		expect(formatFrameInterval(21)).toBe('every 21st frame');
	});
});

describe('format helpers', () => {
	it('formats bitrate and resolution', () => {
		expect(formatBitrate(4_500_000)).toBe('4.50 Mbps');
		expect(formatBitrate(320_000)).toBe('320 kbps');
		expect(formatResolution(1920, 1080)).toBe('1920 × 1080');
		expect(formatResolution()).toBe('—');
	});
});

describe('escapeCsv', () => {
	it('quotes values containing separators or quotes', () => {
		expect(escapeCsv('plain')).toBe('plain');
		expect(escapeCsv('a,b')).toBe('"a,b"');
		expect(escapeCsv('say "hi"')).toBe('"say ""hi"""');
		expect(escapeCsv(null)).toBe('');
	});
});

describe('pct', () => {
	it('clamps to 0..100', () => {
		expect(pct(5, 10)).toBe(50);
		expect(pct(20, 10)).toBe(100);
		expect(pct(-1, 10)).toBe(0);
		expect(pct(1, 0)).toBe(0);
	});
});

describe('truncateMiddle', () => {
	it('keeps short values intact and shortens long ones', () => {
		expect(truncateMiddle('short.mp4')).toBe('short.mp4');
		const value = truncateMiddle('a'.repeat(60), 20);
		expect(value).toHaveLength(20);
		expect(value).toContain('…');
	});
});
