export type MetricKey = 'vmaf' | 'psnr' | 'ssim';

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
	psnr: number | null;
	ssim: number | null;
}

export interface AnalysisResult {
	ok: true;
	ref: ProbeInfo;
	dist: ProbeInfo;
	model: string;
	start: number;
	end: number;
	frameStep: number;
	threads: number;
	/** WASM heap size in bytes after the run (diagnostics). */
	heapBytes?: number;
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
