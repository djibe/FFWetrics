import { describe, expect, it } from 'vitest';
import {
	escapeCsv,
	formatBitrate,
	formatBytes,
	formatDuration,
	formatMetricValue,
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
