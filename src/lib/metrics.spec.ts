import { describe, expect, it } from 'vitest';
import {
	buildChartSeries,
	buildSummaryExport,
	computeStats,
	percentile,
	selectedMetrics,
	statsFor,
	toCsv,
	worstFrame
} from './metrics';
import type { AnalysisResult, AnalysisTiming, FrameMetric, MediaItem, RunState } from './types';

const frames: FrameMetric[] = [
	{ i: 0, t: 0, vmaf: 90, ssimulacra2: 85.5, butteraugli: 1.2, psnr: 40, ssim: 0.98, msssim: 0.99, xpsnr: 45.5 },
	{ i: 1, t: 0.04, vmaf: 80, ssimulacra2: 72.25, butteraugli: 2.5, psnr: 38, ssim: 0.96, msssim: 0.97, xpsnr: 42.25 },
	{ i: 2, t: 0.08, vmaf: 100, ssimulacra2: 94.0, butteraugli: 0.8, psnr: 42, ssim: 0.99, msssim: 0.995, xpsnr: 48.0 },
	{
		i: 3,
		t: 0.12,
		vmaf: null,
		ssimulacra2: null,
		butteraugli: null,
		psnr: null,
		ssim: null,
		msssim: null,
		xpsnr: null
	}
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
		ssimulacra2Backend: 'fssimu2-0.2.0 (fast derivative)',
		butteraugliBackend: 'butteraugli-0.10.0 (imazen, libjxl parity)',
		start: 0,
		end: 10,
		frameStep: 1,
		threads: 4,
		xpsnrAverage: 44.5,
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
		expect(
			selectedMetrics({
				vmaf: false,
				ssimulacra2: false,
				butteraugli: false,
				psnr: true,
				ssim: true,
				msssim: true,
				xpsnr: true
			})
		).toEqual(['psnr', 'ssim', 'msssim', 'xpsnr']);
		expect(
			selectedMetrics({
				vmaf: true,
				ssimulacra2: true,
				butteraugli: true,
				psnr: false,
				ssim: false,
				msssim: false,
				xpsnr: false
			})
		).toEqual(['vmaf', 'ssimulacra2', 'butteraugli']);
		expect(
			selectedMetrics({
				vmaf: false,
				ssimulacra2: true,
				butteraugli: false,
				psnr: false,
				ssim: false,
				msssim: false,
				xpsnr: false
			})
		).toEqual(['ssimulacra2']);
		expect(
			selectedMetrics({
				vmaf: false,
				ssimulacra2: false,
				butteraugli: true,
				psnr: false,
				ssim: false,
				msssim: false,
				xpsnr: false
			})
		).toEqual(['butteraugli']);
		expect(
			selectedMetrics({
				vmaf: false,
				ssimulacra2: false,
				butteraugli: false,
				psnr: false,
				ssim: false,
				msssim: true,
				xpsnr: false
			})
		).toEqual(['msssim']);
		expect(
			selectedMetrics({
				vmaf: false,
				ssimulacra2: false,
				butteraugli: false,
				psnr: false,
				ssim: false,
				msssim: false,
				xpsnr: true
			})
		).toEqual(['xpsnr']);
	});
});

describe('buildSummaryExport', () => {
	const timing: AnalysisTiming = {
		totalMs: 1000,
		probeMs: 10,
		openMs: 20,
		setupMs: 30,
		decodeRefMs: 200,
		decodeDistMs: 250,
		scaleMs: 40,
		ssimulacra2Ms: 120,
		butteraugliMs: 80,
		xpsnrMs: 0,
		fetchWaitMs: 300,
		enqueueMs: 5,
		flushMs: 100,
		scoreMs: 2,
		jsonMs: 3,
		heapPeakBytes: 734_003_200
	};

	it('includes settings, probe metadata and stage timings', () => {
		const source = media('ref', 'source.mp4');
		const items = [media('a', 'encoded.mp4')];
		const runs: Record<string, RunState> = {
			a: { status: 'done', progress: 1, result: result({ timing }) }
		};

		const summary = buildSummaryExport(source, items, runs, {
			start: 0,
			end: 10,
			frameStep: 2,
			metrics: ['vmaf', 'ssimulacra2', 'butteraugli']
		});

		expect(summary.settings.frameStep).toBe(2);
		expect(summary.settings.metrics).toEqual(['vmaf', 'ssimulacra2', 'butteraugli']);
		expect(summary.settings.ssimulacra2Backend).toBe('fssimu2-0.2.0 (fast derivative)');
		expect(summary.settings.butteraugliBackend).toBe('butteraugli-0.10.0 (imazen, libjxl parity)');
		expect(summary.runs[0]).toMatchObject({
			name: 'encoded.mp4',
			status: 'done',
			model: 'vmaf_v0.6.1',
			ssimulacra2Backend: 'fssimu2-0.2.0 (fast derivative)',
			butteraugliBackend: 'butteraugli-0.10.0 (imazen, libjxl parity)',
			frames: 4,
			decodedFrames: 4,
			frameStep: 1,
			threads: 4,
			xpsnrAverage: 44.5,
			timing
		});
		expect(summary.runs[0].ref).toEqual({
			width: 1920,
			height: 1080,
			codec: 'h264',
			pixelFormat: 'yuv420p',
			bitDepth: 8
		});
		expect(summary.runs[0].dist?.width).toBe(1280);
	});

	it('leaves diagnostics undefined for unfinished runs', () => {
		const summary = buildSummaryExport(media('ref'), [media('a')], {
			a: { status: 'running', progress: 0.5 }
		}, { start: 0, end: 10, frameStep: 1, metrics: ['vmaf'] });

		expect(summary.runs[0].timing).toBeUndefined();
		expect(summary.runs[0].ref).toBeUndefined();
		expect(summary.runs[0]).toMatchObject({ status: 'running', name: 'a.mp4' });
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
		expect(lines[0]).toContain(
			'run,frame,time_seconds,vmaf,ssimulacra2_fast,butteraugli,psnr,ssim,msssim,xpsnr'
		);
		expect(lines).toHaveLength(5);
		expect(lines[1]).toBe(
			'"encode ""one"".mp4",0,0.0000,90,85.5,1.2,40,0.98,0.99,45.5,my source.mp4,1920,1080,1280,720'
		);
		expect(lines[2]).toContain('1,0.0400,80,72.25,2.5,38,0.96,0.97,42.25,');
		expect(lines[4]).toContain('3,0.1200,,,,,,,,');
	});
});

describe('butteraugli stats', () => {
	it('reads the lower-is-better Butteraugli column', () => {
		const stats = statsFor(result(), 'butteraugli');
		expect(stats.count).toBe(3);
		expect(stats.min).toBe(0.8);
		expect(stats.max).toBe(2.5);
		expect(stats.mean).toBeCloseTo(1.5, 6);
	});
});

describe('ssimulacra2 stats', () => {
	it('reads the fast SSIMULACRA2 column and supports negative scores', () => {
		const stats = statsFor(result(), 'ssimulacra2');
		expect(stats.count).toBe(3);
		expect(stats.min).toBe(72.25);
		expect(stats.max).toBe(94);
		expect(stats.mean).toBeCloseTo((85.5 + 72.25 + 94) / 3, 6);
		expect(worstFrame(result(), 'ssimulacra2')?.i).toBe(1);
		expect(statsFor(result({ frames: [{ ...frames[0], ssimulacra2: -12.5 }] }), 'ssimulacra2').min).toBe(
			-12.5
		);
	});
});

describe('xpsnr stats', () => {
	it('reads the luma XPSNR column', () => {
		const stats = statsFor(result(), 'xpsnr');
		expect(stats.count).toBe(3);
		expect(stats.min).toBe(42.25);
		expect(stats.max).toBe(48);
		expect(stats.mean).toBeCloseTo((45.5 + 42.25 + 48) / 3, 6);
		expect(worstFrame(result(), 'xpsnr')?.i).toBe(1);
	});
});

describe('msssim stats', () => {
	it('reads the luma MS-SSIM column', () => {
		const stats = statsFor(result(), 'msssim');
		expect(stats.count).toBe(3);
		expect(stats.min).toBe(0.97);
		expect(stats.max).toBe(0.995);
		expect(stats.mean).toBeCloseTo((0.99 + 0.97 + 0.995) / 3, 6);
		expect(worstFrame(result(), 'msssim')?.i).toBe(1);
	});
});
