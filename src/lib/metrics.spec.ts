import { describe, expect, it } from 'vitest';
import {
	buildChartSeries,
	computeStats,
	percentile,
	selectedMetrics,
	statsFor,
	toCsv,
	worstFrame
} from './metrics';
import type { AnalysisResult, FrameMetric, MediaItem, RunState } from './types';

const frames: FrameMetric[] = [
	{ i: 0, t: 0, vmaf: 90, psnr: 40, ssim: 0.98 },
	{ i: 1, t: 0.04, vmaf: 80, psnr: 38, ssim: 0.96 },
	{ i: 2, t: 0.08, vmaf: 100, psnr: 42, ssim: 0.99 },
	{ i: 3, t: 0.12, vmaf: null, psnr: null, ssim: null }
];

function result(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
	return {
		ok: true,
		ref: {
			width: 1920,
			height: 1080,
			fps: 25,
			duration: 10,
			bitrate: 4_000_000,
			bitDepth: 8,
			frames: 250,
			codec: 'h264',
			pixelFormat: 'yuv420p',
			colorRange: 'tv',
			container: 'mov,mp4'
		},
		dist: {
			width: 1280,
			height: 720,
			fps: 25,
			duration: 10,
			bitrate: 1_000_000,
			bitDepth: 8,
			frames: 250,
			codec: 'h264',
			pixelFormat: 'yuv420p',
			colorRange: 'tv',
			container: 'mov,mp4'
		},
		model: 'vmaf_v0.6.1',
		start: 0,
		end: 10,
		frameStep: 1,
		threads: 4,
		decodedFrames: frames.length,
		frames,
		warnings: [],
		...overrides
	};
}

function media(id: string, name = `${id}.mp4`): MediaItem {
	return {
		id,
		file: new File([], name),
		name,
		size: 100,
		url: `blob:${id}`,
		probeState: 'ready'
	};
}

describe('percentile', () => {
	it('interpolates between sorted values', () => {
		expect(percentile([10, 20, 30, 40], 0)).toBe(10);
		expect(percentile([10, 20, 30, 40], 100)).toBe(40);
		expect(percentile([10, 20, 30, 40], 50)).toBe(25);
		expect(percentile([10, 20, 30, 40], 25)).toBe(17.5);
	});
});

describe('computeStats', () => {
	it('ignores non-finite values', () => {
		const stats = computeStats([90, 80, 100, Number.NaN]);
		expect(stats.count).toBe(3);
		expect(stats.mean).toBe(90);
		expect(stats.min).toBe(80);
		expect(stats.max).toBe(100);
	});

	it('returns NaNs when there is no data', () => {
		const stats = computeStats([]);
		expect(stats.count).toBe(0);
		expect(Number.isNaN(stats.mean)).toBe(true);
	});
});

describe('statsFor', () => {
	it('computes VMAF stats from an analysis result', () => {
		const stats = statsFor(result(), 'vmaf');
		expect(stats.count).toBe(3);
		expect(stats.mean).toBe(90);
		expect(stats.min).toBe(80);
		expect(stats.max).toBe(100);
	});

	it('handles a missing result', () => {
		expect(statsFor(undefined, 'vmaf').count).toBe(0);
	});
});

describe('worstFrame', () => {
	it('finds the lowest score and skips nulls', () => {
		expect(worstFrame(result(), 'vmaf')?.i).toBe(1);
		expect(worstFrame(undefined, 'vmaf')).toBeNull();
	});
});

describe('selectedMetrics', () => {
	it('returns only enabled metric keys in canonical order', () => {
		expect(selectedMetrics({ vmaf: false, psnr: true, ssim: true })).toEqual(['psnr', 'ssim']);
		expect(selectedMetrics({ vmaf: true, psnr: false, ssim: false })).toEqual(['vmaf']);
	});
});

describe('buildChartSeries', () => {
	it('includes only completed runs in encoded order', () => {
		const items = [media('a'), media('b'), media('c')];
		const runs: Record<string, RunState> = {
			a: { status: 'done', progress: 1, result: result() },
			b: { status: 'running', progress: 0.4 },
			c: { status: 'done', progress: 1, result: result() }
		};
		const series = buildChartSeries(items, runs);
		expect(series.map((entry) => entry.id)).toEqual(['a', 'c']);
		expect(series[0].frames).toHaveLength(4);
	});
});

describe('toCsv', () => {
	it('emits a header and one row per frame', () => {
		const source = media('ref', 'my source.mp4');
		const items = [media('a', 'encode "one".mp4')];
		const runs: Record<string, RunState> = {
			a: { status: 'done', progress: 1, result: result() }
		};
		const csv = toCsv(source, items, runs);
		const lines = csv.split('\n');
		expect(lines[0]).toContain('run,frame,time_seconds,vmaf,psnr,ssim');
		expect(lines).toHaveLength(5);
		expect(lines[1]).toBe('"encode ""one"".mp4",0,0.0000,90,40,0.98,my source.mp4,1920,1080,1280,720');
		expect(lines[4]).toContain('3,0.1200,,,,');
	});
});
