import { describeCoreError } from './coreErrors';
import type { AnalysisRequest, AnalysisResult, ProbeInfo } from './types';

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

interface PendingRun {
	resolve: (result: AnalysisResult) => void;
	reject: (error: Error) => void;
	onProgress: (current: number, total: number) => void;
}

interface ReadyMessage {
	type: 'ready';
	version: string;
	sab: SharedArrayBuffer;
	cancelPtr: number;
}

interface EngineLoadingMessage {
	type: 'engine-loading';
}

interface EngineErrorMessage {
	type: 'engine-error';
	error: string;
}

interface FatalMessage {
	type: 'fatal';
	error: string;
}

interface ProgressMessage {
	type: 'fw-progress';
	current: number;
	total: number;
}

interface ResultMessage {
	type: 'result';
	id: string;
	result: AnalysisResult;
}

interface RunErrorMessage {
	type: 'error';
	id: string;
	error: string;
}

interface ProbeResultMessage {
	type: 'probe-result';
	id: string;
	info: ProbeInfo;
}

interface ProbeErrorMessage {
	type: 'probe-error';
	id: string;
	error: string;
}

type WorkerMessage =
	| ReadyMessage
	| EngineLoadingMessage
	| EngineErrorMessage
	| FatalMessage
	| ProgressMessage
	| ResultMessage
	| RunErrorMessage
	| ProbeResultMessage
	| ProbeErrorMessage;

class MetricsEngine {
	private worker: Worker | null = null;
	private readyPromise: Promise<void> | null = null;
	private resolveReady: (() => void) | null = null;
	private rejectReady: ((error: Error) => void) | null = null;
	private pending: PendingRun | null = null;
	private activeId: string | null = null;
	private probes = new Map<
		string,
		{ resolve: (info: ProbeInfo) => void; reject: (error: Error) => void }
	>();
	private cancelView: Int32Array | null = null;

	status: EngineStatus = 'idle';
	version = '';
	error = '';
	onStatus: ((status: EngineStatus, version: string, error: string) => void) | null = null;

	private setStatus(status: EngineStatus, version = this.version, error = this.error): void {
		this.status = status;
		this.version = version;
		this.error = error;
		this.onStatus?.(status, version, error);
	}

	private ensureWorker(): Worker {
		if (this.worker) return this.worker;

		const worker = new Worker(new URL('./workers/metrics.worker.ts', import.meta.url), {
			type: 'module'
		});

		worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
			const message = event.data;

			switch (message.type) {
				case 'ready': {
					this.cancelView = new Int32Array(message.sab, message.cancelPtr, 1);
					this.setStatus('ready', message.version, '');
					this.resolveReady?.();
					this.resolveReady = null;
					this.rejectReady = null;
					break;
				}
				case 'engine-loading': {
					this.setStatus('loading');
					break;
				}
				case 'engine-error': {
					this.setStatus('error', this.version, message.error);
					this.rejectReady?.(new Error(message.error));
					this.resolveReady = null;
					this.rejectReady = null;
					this.failPending(new Error(message.error));
					break;
				}
				case 'fatal': {
					this.handleFatal(message.error);
					break;
				}
				case 'fw-progress': {
					if (this.pending) {
						this.pending.onProgress(message.current, message.total);
					}
					break;
				}
				case 'result': {
					if (this.pending && this.activeId === message.id) {
						const pending = this.pending;
						this.pending = null;
						this.activeId = null;
						this.resetCancel();
						pending.resolve(message.result);
					}
					break;
				}
				case 'error': {
					if (this.pending && this.activeId === message.id) {
						const pending = this.pending;
						this.pending = null;
						this.activeId = null;
						this.resetCancel();
						pending.reject(new Error(message.error));
					}
					break;
				}
				case 'probe-result': {
					const entry = this.probes.get(message.id);
					if (entry) {
						this.probes.delete(message.id);
						entry.resolve(message.info);
					}
					break;
				}
				case 'probe-error': {
					const entry = this.probes.get(message.id);
					if (entry) {
						this.probes.delete(message.id);
						entry.reject(new Error(message.error));
					}
					break;
				}
			}
		};

		worker.onerror = (event) => {
			const info = describeCoreError(event.message || 'The metrics worker crashed');
			this.handleFatal(info.message);
		};

		this.worker = worker;
		return worker;
	}

	/**
	 * A crashed or out-of-memory WASM instance cannot be reused: drop the
	 * worker so the next init() starts a fresh core with a fresh heap.
	 */
	private handleFatal(message: string): void {
		const error = new Error(message);

		if (this.worker) {
			this.worker.onmessage = null;
			this.worker.onerror = null;
			this.worker.terminate();
			this.worker = null;
		}
		this.readyPromise = null;
		this.cancelView = null;

		this.setStatus('error', this.version, message);

		this.rejectReady?.(error);
		this.resolveReady = null;
		this.rejectReady = null;

		this.failPending(error);
		for (const entry of this.probes.values()) {
			entry.reject(error);
		}
		this.probes.clear();
	}

	private failPending(error: Error): void {
		if (!this.pending) return;
		const pending = this.pending;
		this.pending = null;
		this.activeId = null;
		this.resetCancel();
		pending.reject(error);
	}

	private resetCancel(): void {
		if (this.cancelView) {
			Atomics.store(this.cancelView, 0, 0);
		}
	}

	init(): Promise<void> {
		if (this.status === 'ready') return Promise.resolve();
		if (this.readyPromise) return this.readyPromise;

		const worker = this.ensureWorker();
		const coreDir = new URL(
			`${import.meta.env.BASE_URL}cores/${__FFWETRICS_CORE_HASH__}/ffmpeg-9.0.3-libvmaf-3.2.0/`,
			document.baseURI
		).href;

		this.readyPromise = new Promise<void>((resolve, reject) => {
			this.resolveReady = resolve;
			this.rejectReady = reject;
			worker.postMessage({ type: 'init', coreDir });
		});

		this.readyPromise.catch(() => {
			this.readyPromise = null;
		});

		return this.readyPromise;
	}

	async run(
		request: AnalysisRequest,
		onProgress: (current: number, total: number) => void
	): Promise<AnalysisResult> {
		if (this.pending) {
			throw new Error('An analysis is already running');
		}

		await this.init();
		const worker = this.ensureWorker();

		if (!this.cancelView) {
			throw new Error('Engine is not ready');
		}
		this.resetCancel();
		this.activeId = request.id;

		return new Promise<AnalysisResult>((resolve, reject) => {
			this.pending = { resolve, reject, onProgress };

			const payload = {
				type: 'analyze' as const,
				id: request.id,
				refFile: request.refFile,
				distFile: request.distFile,
				start: request.start,
				end: request.end,
				metrics: request.metrics,
				model: request.model,
				frameStep: request.frameStep
			};

			worker.postMessage(payload);
		});
	}

	async probe(file: File): Promise<ProbeInfo> {
		await this.init();
		const worker = this.ensureWorker();
		const id = `probe-${Date.now()}-${Math.random().toString(36).slice(2)}`;

		return new Promise<ProbeInfo>((resolve, reject) => {
			this.probes.set(id, { resolve, reject });
			worker.postMessage({ type: 'probe', id, file });
		});
	}

	cancel(): void {
		if (this.cancelView) {
			Atomics.store(this.cancelView, 0, 1);
		}
	}
}

export const engine = new MetricsEngine();
