export type MetricKey =
	| 'vmaf'
	| 'ssimulacra2'
	| 'butteraugli'
	| 'psnr'
	| 'ssim'
	| 'msssim'
	| 'xpsnr';

export type MetricsSelection = Record<MetricKey, boolean>;

export interface ProbeInfo {
	width: number;
	height: number;
	fps: number;
	duration: number;
	bitrate: number;
	bitDepth: number;
	frames: number;
	codec: string;
	pixelFormat: string;
	colorRange: string;
	container: string;
}

export interface FrameMetric {
	i: number;
	t: number;
	vmaf: number | null;
	ssimulacra2: number | null;
	butteraugli: number | null;
	psnr: number | null;
	ssim: number | null;
	msssim: number | null;
	xpsnr: number | null;
}

/**
 * Per-run stage breakdown reported by the WASM core. All durations are
 * milliseconds; `fetchWaitMs` is time the decoder spent blocked on libvmaf's
 * preallocated picture pool (i.e. waiting for feature extraction).
 */
export interface AnalysisTiming {
	totalMs: number;
	probeMs: number;
	openMs: number;
	setupMs: number;
	decodeRefMs: number;
	decodeDistMs: number;
	scaleMs: number;
	ssimulacra2Ms: number;
	butteraugliMs: number;
	xpsnrMs: number;
	fetchWaitMs: number;
	enqueueMs: number;
	flushMs: number;
	scoreMs: number;
	jsonMs: number;
	heapPeakBytes: number;
}

export interface AnalysisResult {
	ok: true;
	ref: ProbeInfo;
	dist: ProbeInfo;
	model: string;
	/** Backend used for the fast SSIMULACRA2 derivative, or empty when off. */
	ssimulacra2Backend?: string;
	/** Backend used for Butteraugli, or empty when off. */
	butteraugliBackend?: string;
	start: number;
	end: number;
	frameStep: number;
	threads: number;
	/**
	 * Pooled luma XPSNR over the reported frames (FFmpeg's sqrt-mean-root
	 * pooling, not the arithmetic mean of the per-frame dB values); null when
	 * XPSNR was not selected.
	 */
	xpsnrAverage?: number | null;
	/** WASM heap size in bytes after the run (diagnostics). */
	heapBytes?: number;
	/** Stage timings for the run (diagnostics). */
	timing?: AnalysisTiming;
	decodedFrames: number;
	frames: FrameMetric[];
	warnings: string[];
}

export interface MediaItem {
	id: string;
	file: File;
	name: string;
	size: number;
	url: string;
	width?: number;
	height?: number;
	duration?: number;
	probeState: 'pending' | 'ready' | 'error';
	probeError?: string;
	exact?: ProbeInfo;
}

export type RunStatus = 'idle' | 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface RunState {
	status: RunStatus;
	progress: number;
	result?: AnalysisResult;
	error?: string;
}

export interface AnalysisRequest {
	id: string;
	refFile: File;
	distFile: File;
	start: number;
	end: number;
	metrics: MetricsSelection;
	model: string;
	frameStep: number;
}

export interface ChartSeries {
	id: string;
	label: string;
	color: string;
	frames: FrameMetric[];
}

export interface MetricStats {
	count: number;
	mean: number;
	min: number;
	max: number;
	p1: number;
	p5: number;
	p95: number;
	p99: number;
}
