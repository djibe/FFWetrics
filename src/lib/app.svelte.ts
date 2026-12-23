import { engine, type EngineStatus } from './engine';
import { METRICS, selectedMetrics } from './metrics';
import { createMediaItem, fileSignature, isVideoFile, lengthWarning } from './media';
import type { MediaItem, MetricKey, MetricsSelection, RunState } from './types';

const INITIAL_METRICS: MetricsSelection = {
	vmaf: true,
	ssimulacra2: false,
	butteraugli: false,
	psnr: true,
	ssim: true,
	msssim: false,
	xpsnr: false
};

class AppStore {
	source = $state<MediaItem | null>(null);
	encoded = $state<MediaItem[]>([]);

	metrics = $state<MetricsSelection>({ ...INITIAL_METRICS });
	start = $state(0);
	end = $state(0);
	/** Analyse every Nth frame (1 = every frame). */
	frameStep = $state(1);

	runs = $state<Record<string, RunState>>({});
	running = $state(false);
	cancelRequested = $state(false);

	engineStatus = $state<EngineStatus>('idle');
	engineVersion = $state('');
	engineError = $state('');

	activeMetric = $state<MetricKey>('vmaf');
	focusedId = $state<string | null>(null);
	cursorIndex = $state(0);
	error = $state('');

	duration = $derived(this.source?.duration ?? 0);

	selectedMetricKeys = $derived(selectedMetrics(this.metrics));
	availableMetrics = $derived(METRICS.filter((metric) => this.metrics[metric.key]));

	doneRuns = $derived(
		this.encoded.filter((item) => this.runs[item.id]?.status === 'done')
	);

	hasResults = $derived(this.doneRuns.length > 0);

	lengthWarnings = $derived.by(() => {
		const warnings: Record<string, string> = {};
		const source = this.source?.exact;
		if (!source) return warnings;
		for (const item of this.encoded) {
			if (!item.exact) continue;
			const warning = lengthWarning(source, item.exact);
			if (warning) warnings[item.id] = warning;
		}
		return warnings;
	});

	lengthMismatchCount = $derived(Object.keys(this.lengthWarnings).length);

	focusedRun = $derived.by(() => {
		const id = this.focusedId ?? this.doneRuns[0]?.id ?? null;
		if (!id) return null;
		const item = this.encoded.find((candidate) => candidate.id === id) ?? null;
		const run = this.runs[id] ?? null;
		return item && run?.result ? { item, run } : null;
	});

	rangeDuration = $derived(Math.max(0, this.end - this.start));

	canRun = $derived(
		!!this.source && this.encoded.length > 0 && this.selectedMetricKeys.length > 0 && !this.running
	);

	constructor() {
		engine.onStatus = (status, version, error) => {
			this.engineStatus = status;
			this.engineVersion = version;
			this.engineError = error;
		};
	}

	private ensureEngine(): void {
		if (this.engineStatus === 'idle' || this.engineStatus === 'error') {
			void engine.init().catch(() => {
				// status callback reports the failure
			});
		}
	}

	/** Start booting the WASM core as soon as the page mounts. */
	preloadEngine(): void {
		this.ensureEngine();
	}

	async addSource(files: File[]): Promise<void> {
		const file = files.find(isVideoFile);
		if (!file) {
			this.error = 'That file is not a supported video.';
			return;
		}
		if (this.source) {
			URL.revokeObjectURL(this.source.url);
		}
		this.error = '';
		this.resetRuns();
		const item = createMediaItem(file);
		this.source = item;
		this.start = 0;
		this.end = 0;
		this.focusedId = null;
		this.ensureEngine();
		await this.probe(item);
		if (!this.end && this.duration) {
			this.end = this.duration;
		}
	}

	async addEncoded(files: File[]): Promise<void> {
		const videos = files.filter(isVideoFile);
		if (videos.length === 0) {
			this.error = 'Those files are not supported videos.';
			return;
		}
		this.error = '';
		this.ensureEngine();

		const existing = new Set(this.encoded.map((item) => fileSignature(item.file)));
		const added: MediaItem[] = [];
		for (const file of videos) {
			const signature = fileSignature(file);
			if (existing.has(signature)) continue;
			existing.add(signature);
			const item = createMediaItem(file);
			added.push(item);
			this.encoded.push(item);
			this.runs[item.id] = { status: 'idle', progress: 0 };
		}

		await Promise.all(added.map((item) => this.probe(item)));
	}

	private itemById(id: string): MediaItem | undefined {
		if (this.source?.id === id) return this.source;
		return this.encoded.find((candidate) => candidate.id === id);
	}

	private async probe(item: MediaItem): Promise<void> {
		// Mutate the reactive instance (a $state proxy), not the raw object we
		// were handed, otherwise derived values such as `duration` never update.
		const target = this.itemById(item.id);
		if (!target) return;

		target.probeState = 'pending';
		try {
			const info = await engine.probe(target.file);
			target.exact = info;
			target.width = info.width;
			target.height = info.height;
			target.duration = info.duration;
			target.probeState = 'ready';
		} catch (error) {
			target.probeState = 'error';
			target.probeError = error instanceof Error ? error.message : String(error);
		}
	}

	removeSource(): void {
		if (!this.source) return;
		URL.revokeObjectURL(this.source.url);
		this.source = null;
		this.start = 0;
		this.end = 0;
		this.resetRuns();
	}

	removeEncoded(id: string): void {
		const item = this.encoded.find((candidate) => candidate.id === id);
		if (item) URL.revokeObjectURL(item.url);
		this.encoded = this.encoded.filter((candidate) => candidate.id !== id);
		const next = { ...this.runs };
		delete next[id];
		this.runs = next;
		if (this.focusedId === id) {
			this.focusedId = null;
		}
	}

	setRange(start: number, end: number): void {
		const max = this.duration || Math.max(start, end);
		const safeStart = Math.max(0, Math.min(start, max));
		const safeEnd = Math.max(safeStart, Math.min(end, max));
		this.start = safeStart;
		this.end = safeEnd;
	}

	resetRange(): void {
		this.start = 0;
		this.end = this.duration;
	}

	setFrameStep(step: number): void {
		const rounded = Math.round(step);
		this.frameStep = Number.isFinite(rounded) ? Math.min(30, Math.max(1, rounded)) : 1;
	}

	setMetrics(selection: MetricsSelection): void {
		const next = { ...selection };
		if (selectedMetrics(next).length === 0) {
			this.error = 'Keep at least one metric selected.';
			return;
		}
		this.metrics = next;
		if (!next[this.activeMetric]) {
			const fallback = METRICS.find((metric) => next[metric.key]);
			if (fallback) this.activeMetric = fallback.key;
		}
	}

	toggleMetric(key: MetricKey): void {
		this.setMetrics({ ...this.metrics, [key]: !this.metrics[key] });
	}

	focusRun(id: string): void {
		this.focusedId = id;
		this.cursorIndex = 0;
	}

	resetRuns(): void {
		this.runs = {};
		for (const item of this.encoded) {
			this.runs[item.id] = { status: 'idle', progress: 0 };
		}
		this.running = false;
		this.cancelRequested = false;
	}

	async runAll(): Promise<void> {
		if (!this.source) {
			this.error = 'Add a source video first.';
			return;
		}
		if (this.encoded.length === 0) {
			this.error = 'Add at least one encoded video to compare.';
			return;
		}
		const metricKeys = selectedMetrics(this.metrics);
		if (metricKeys.length === 0) {
			this.error = 'Select at least one metric.';
			return;
		}

		this.error = '';
		this.running = true;
		this.cancelRequested = false;
		this.cursorIndex = 0;
		this.focusedId = null;

		const start = this.start;
		const end = this.end || this.duration;
		const source = this.source;

		for (const item of this.encoded) {
			this.runs[item.id] = { status: 'idle', progress: 0 };
		}

		for (const item of this.encoded) {
			if (this.cancelRequested) {
				this.runs[item.id] = { status: 'cancelled', progress: 0 };
				continue;
			}

			this.runs[item.id] = { status: 'running', progress: 0 };

			try {
				const result = await engine.run(
					{
						id: item.id,
						refFile: source.file,
						distFile: item.file,
						start,
						end,
						metrics: { ...this.metrics },
						model: '',
						frameStep: this.frameStep
					},
					(current, total) => {
						const ratio = total > 0 ? current / total : 0;
						const existing = this.runs[item.id];
						this.runs[item.id] = {
							status: 'running',
							progress: Math.max(existing?.progress ?? 0, Math.min(1, ratio))
						};
					}
				);
				this.runs[item.id] = { status: 'done', progress: 1, result };
				if (!this.focusedId) this.focusedId = item.id;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const cancelled = this.cancelRequested || /cancel/i.test(message);
				this.runs[item.id] = {
					status: cancelled ? 'cancelled' : 'error',
					progress: 0,
					error: cancelled ? 'Cancelled' : message
				};
				if (!cancelled) {
					this.error = message;
				}
				// A crashed core cannot run the remaining encodes; report them
				// instead of trying again with a broken instance.
				if (engine.status === 'error') {
					for (const rest of this.encoded) {
						const queued = this.runs[rest.id];
						if (queued && queued.status === 'idle') {
							this.runs[rest.id] = { status: 'error', progress: 0, error: message };
						}
					}
					break;
				}
			}
		}

		this.running = false;
		this.cancelRequested = false;
	}

	cancel(): void {
		if (!this.running) return;
		this.cancelRequested = true;
		engine.cancel();
	}
}

export const app = new AppStore();
