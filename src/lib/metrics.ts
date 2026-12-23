import type {
	AnalysisResult,
	AnalysisTiming,
	ChartSeries,
	FrameMetric,
	MediaItem,
	MetricKey,
	MetricStats,
	MetricsSelection,
	ProbeInfo,
	RunState
} from './types';

export interface MetricDefinition {
	key: MetricKey;
	label: string;
	shortLabel: string;
	unit: string;
	color: string;
	digits: number;
	min: number;
	max: number;
	description: string;
}

export const SSIMULACRA2_BACKEND = 'fssimu2-0.2.0 (fast derivative)';
export const BUTTERAUGLI_BACKEND = 'butteraugli-0.10.0 (imazen, libjxl parity)';

export const METRICS: MetricDefinition[] = [
	{
		key: 'vmaf',
		label: 'VMAF',
		shortLabel: 'VMAF',
		unit: '',
		color: 'var(--metric-vmaf)',
		digits: 2,
		min: 0,
		max: 100,
		description: 'Netflix perceptual quality model'
	},
	{
		key: 'ssimulacra2',
		label: 'SSIMULACRA2 (fast)',
		shortLabel: 'SSIMULACRA2',
		unit: '',
		color: 'var(--metric-ssimulacra2)',
		digits: 2,
		min: -100,
		max: 100,
		description:
			'Fast SSIMULACRA2 derivative (fssimu2), 100 = identical; not numerically identical to reference SSIMULACRA2'
	},
	{
		key: 'butteraugli',
		label: 'Butteraugli',
		shortLabel: 'Butteraugli',
		unit: '',
		color: 'var(--metric-butteraugli)',
		digits: 3,
		min: 0,
		max: 4,
		description:
			'Perceptual distance (libjxl Butteraugli), lower is better; 1 ≈ just noticeable, >2 clearly visible. Scores depend on resolution.'
	},
	{
		key: 'psnr',
		label: 'PSNR',
		shortLabel: 'PSNR',
		unit: 'dB',
		color: 'var(--metric-psnr)',
		digits: 2,
		min: 0,
		max: 60,
		description: 'Peak signal-to-noise ratio, Y/Cb/Cr average'
	},
	{
		key: 'ssim',
		label: 'SSIM',
		shortLabel: 'SSIM',
		unit: '',
		color: 'var(--metric-ssim)',
		digits: 4,
		min: 0,
		max: 1,
		description: 'Structural similarity index'
	},
	{
		key: 'msssim',
		label: 'MS-SSIM',
		shortLabel: 'MS-SSIM',
		unit: '',
		color: 'var(--metric-msssim)',
		digits: 4,
		min: 0,
		max: 1,
		description: 'Multi-scale structural similarity, luma'
	},
	{
		key: 'xpsnr',
		label: 'XPSNR',
		shortLabel: 'XPSNR',
		unit: 'dB',
		color: 'var(--metric-xpsnr)',
		digits: 2,
		min: 0,
		max: 60,
		description: 'Extended perceptually weighted PSNR, luma'
	}
];

export const RUN_COLORS = [
	'var(--run-1)',
	'var(--run-2)',
	'var(--run-3)',
	'var(--run-4)',
	'var(--run-5)',
	'var(--run-6)',
	'var(--run-7)',
	'var(--run-8)',
	'var(--run-9)',
	'var(--run-10)'
];

export function metricDefinition(key: MetricKey): MetricDefinition {
	return METRICS.find((metric) => metric.key === key) ?? METRICS[0];
}

export function runColor(index: number): string {
	return RUN_COLORS[index % RUN_COLORS.length];
}

export function valuesFor(frames: FrameMetric[], metric: MetricKey): number[] {
	const values: number[] = [];
	for (const frame of frames) {
		const value = frame[metric];
		if (value !== null && Number.isFinite(value)) {
			values.push(value);
		}
	}
	return values;
}

export function percentile(sorted: number[], p: number): number {
	if (sorted.length === 0) return Number.NaN;
	if (sorted.length === 1) return sorted[0];
	const index = ((sorted.length - 1) * p) / 100;
	const low = Math.floor(index);
	const high = Math.ceil(index);
	const weight = index - low;
	return sorted[low] + (sorted[high] - sorted[low]) * weight;
}

export function computeStats(values: number[]): MetricStats {
	const finite = values.filter((value) => Number.isFinite(value));
	if (finite.length === 0) {
		return {
			count: 0,
			mean: Number.NaN,
			min: Number.NaN,
			max: Number.NaN,
			p1: Number.NaN,
			p5: Number.NaN,
			p95: Number.NaN,
			p99: Number.NaN
		};
	}
	const sorted = [...finite].sort((a, b) => a - b);
	const sum = finite.reduce((total, value) => total + value, 0);
	return {
		count: finite.length,
		mean: sum / finite.length,
		min: sorted[0],
		max: sorted[sorted.length - 1],
		p1: percentile(sorted, 1),
		p5: percentile(sorted, 5),
		p95: percentile(sorted, 95),
		p99: percentile(sorted, 99)
	};
}

export function statsFor(result: AnalysisResult | undefined, metric: MetricKey): MetricStats {
	if (!result) return computeStats([]);
	return computeStats(valuesFor(result.frames, metric));
}

export function worstFrame(result: AnalysisResult | undefined, metric: MetricKey): FrameMetric | null {
	if (!result || result.frames.length === 0) return null;
	let worst: FrameMetric | null = null;
	for (const frame of result.frames) {
		const value = frame[metric];
		if (value === null || !Number.isFinite(value)) continue;
		if (!worst) {
			worst = frame;
			continue;
		}
		const worstValue = worst[metric];
		if (worstValue === null || value < worstValue) {
			worst = frame;
		}
	}
	return worst;
}

export function bestFrame(result: AnalysisResult | undefined, metric: MetricKey): FrameMetric | null {
	if (!result || result.frames.length === 0) return null;
	let best: FrameMetric | null = null;
	for (const frame of result.frames) {
		const value = frame[metric];
		if (value === null || !Number.isFinite(value)) continue;
		if (!best) {
			best = frame;
			continue;
		}
		const bestValue = best[metric];
		if (bestValue === null || value > bestValue) {
			best = frame;
		}
	}
	return best;
}

export function frameAt(result: AnalysisResult | undefined, index: number): FrameMetric | null {
	if (!result || result.frames.length === 0) return null;
	return result.frames[Math.max(0, Math.min(result.frames.length - 1, index))] ?? null;
}

export function frameIndexAtTime(result: AnalysisResult | undefined, time: number): number {
	if (!result || result.frames.length === 0) return 0;
	let closest = 0;
	let distance = Number.POSITIVE_INFINITY;
	for (let i = 0; i < result.frames.length; i++) {
		const current = Math.abs(result.frames[i].t - time);
		if (current < distance) {
			distance = current;
			closest = i;
		}
	}
	return closest;
}

export function buildChartSeries(
	encoded: MediaItem[],
	runStates: Record<string, RunState>
): ChartSeries[] {
	const series: ChartSeries[] = [];
	for (let i = 0; i < encoded.length; i++) {
		const item = encoded[i];
		const state = runStates[item.id];
		if (state?.status === 'done' && state.result) {
			series.push({
				id: item.id,
				label: item.name,
				color: runColor(i),
				frames: state.result.frames
			});
		}
	}
	return series;
}

export function selectedMetrics(selection: MetricsSelection): MetricKey[] {
	return METRICS.filter((metric) => selection[metric.key]).map((metric) => metric.key);
}

export function toCsv(source: MediaItem | null, encoded: MediaItem[], runStates: Record<string, RunState>): string {
	const lines: string[] = [];
	lines.push(
		[
			'run',
			'frame',
			'time_seconds',
			'vmaf',
			'ssimulacra2_fast',
			'butteraugli',
			'psnr',
			'ssim',
			'msssim',
			'xpsnr',
			'reference',
			'reference_width',
			'reference_height',
			'encoded_width',
			'encoded_height'
		].join(',')
	);

	for (const item of encoded) {
		const state = runStates[item.id];
		const result = state?.result;
		if (!result) continue;
		for (const frame of result.frames) {
			lines.push(
				[
					escape(item.name),
					frame.i,
					frame.t.toFixed(4),
					frame.vmaf ?? '',
					frame.ssimulacra2 ?? '',
					frame.butteraugli ?? '',
					frame.psnr ?? '',
					frame.ssim ?? '',
					frame.msssim ?? '',
					frame.xpsnr ?? '',
					escape(source?.name ?? ''),
					result.ref.width,
					result.ref.height,
					result.dist.width,
					result.dist.height
				].join(',')
			);
		}
	}
	return lines.join('\n');
}

function escape(value: string): string {
	if (/[",\n\r]/.test(value)) {
		return `"${value.replace(/"/g, '""')}"`;
	}
	return value;
}

export type SummaryProbe = Pick<
	ProbeInfo,
	'width' | 'height' | 'codec' | 'pixelFormat' | 'bitDepth'
>;

export interface SummaryExport {
	generatedAt: string;
	source: {
		name: string;
		size: number;
		width?: number;
		height?: number;
		duration?: number;
	} | null;
	settings: {
		start: number;
		end: number;
		frameStep: number;
		metrics: MetricKey[];
		ssimulacra2Backend?: string;
		butteraugliBackend?: string;
	};
	runs: Array<{
		name: string;
		status: string;
		model?: string;
		ssimulacra2Backend?: string;
		butteraugliBackend?: string;
		warnings?: string[];
		frames?: number;
		decodedFrames?: number;
		frameStep?: number;
		threads?: number;
		xpsnrAverage?: number | null;
		timing?: AnalysisTiming;
		ref?: SummaryProbe;
		dist?: SummaryProbe;
		stats?: Record<string, MetricStats>;
		error?: string;
	}>;
}

function summaryProbe(info: ProbeInfo): SummaryProbe {
	return {
		width: info.width,
		height: info.height,
		codec: info.codec,
		pixelFormat: info.pixelFormat,
		bitDepth: info.bitDepth
	};
}

export function buildSummaryExport(
	source: MediaItem | null,
	encoded: MediaItem[],
	runStates: Record<string, RunState>,
	settings: { start: number; end: number; frameStep: number; metrics: MetricKey[] }
): SummaryExport {
	const ssimulacra2Backend = settings.metrics.includes('ssimulacra2')
		? encoded
				.map((item) => runStates[item.id]?.result?.ssimulacra2Backend)
				.find((value): value is string => Boolean(value)) ?? SSIMULACRA2_BACKEND
		: undefined;
	const butteraugliBackend = settings.metrics.includes('butteraugli')
		? encoded
				.map((item) => runStates[item.id]?.result?.butteraugliBackend)
				.find((value): value is string => Boolean(value)) ?? BUTTERAUGLI_BACKEND
		: undefined;
	const summarySettings: SummaryExport['settings'] = { ...settings };
	if (ssimulacra2Backend) summarySettings.ssimulacra2Backend = ssimulacra2Backend;
	if (butteraugliBackend) summarySettings.butteraugliBackend = butteraugliBackend;
	return {
		generatedAt: new Date().toISOString(),
		source: source
			? {
					name: source.name,
					size: source.size,
					width: source.width,
					height: source.height,
					duration: source.duration
				}
			: null,
		settings: summarySettings,
		runs: encoded.map((item) => {
			const state = runStates[item.id];
			const result = state?.result;
			const stats: Record<string, MetricStats> = {};
			if (result) {
				for (const metric of METRICS) {
					const metricStats = statsFor(result, metric.key);
					if (metricStats.count > 0) {
						stats[metric.key] = metricStats;
					}
				}
			}
			return {
				name: item.name,
				status: state?.status ?? 'idle',
				model: result?.model,
				ssimulacra2Backend: result?.ssimulacra2Backend || undefined,
				butteraugliBackend: result?.butteraugliBackend || undefined,
				warnings: result?.warnings,
				frames: result?.frames.length,
				decodedFrames: result?.decodedFrames,
				frameStep: result?.frameStep,
				threads: result?.threads,
				xpsnrAverage: result?.xpsnrAverage ?? undefined,
				timing: result?.timing,
				ref: result ? summaryProbe(result.ref) : undefined,
				dist: result ? summaryProbe(result.dist) : undefined,
				stats: Object.keys(stats).length ? stats : undefined,
				error: state?.error
			};
		})
	};
}
