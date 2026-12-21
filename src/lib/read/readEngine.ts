import type { ReadProbe, ReadProbeFailure } from './types';

export type ReadEngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface VideoFrameEvent {
	type: 'video-frame';
	generation: number;
	buffer: ArrayBuffer;
	pts: number;
	duration: number;
	width: number;
	height: number;
	colorSpace: number;
}

export interface AudioChunkEvent {
	type: 'audio-chunk';
	generation: number;
	buffer: ArrayBuffer;
	pts: number;
	frames: number;
}

export interface EndEvent {
	type: 'video-eof' | 'audio-eof';
	generation: number;
}

export interface PlaybackErrorEvent {
	type: 'playback-error';
	generation: number;
	error: string;
}

export type ReadPlaybackEvent = VideoFrameEvent | AudioChunkEvent | EndEvent | PlaybackErrorEvent;

interface ReadyMessage {
	type: 'ready';
	version: string;
}

interface ProbeResultMessage {
	type: 'probe-result';
	id: string;
	probe: ReadProbe | ReadProbeFailure;
}

interface SessionOpenedMessage {
	type: 'session-opened';
	id: string;
}

interface SeekedMessage {
	type: 'seeked';
	id: string;
}

interface ErrorMessage {
	type: 'probe-error' | 'session-error' | 'seek-error' | 'engine-error' | 'fatal';
	id?: string;
	error: string;
}

interface EngineLoadingMessage {
	type: 'engine-loading';
}

type WorkerMessage =
	| ReadyMessage
	| ProbeResultMessage
	| SessionOpenedMessage
	| SeekedMessage
	| ErrorMessage
	| EngineLoadingMessage
	| ReadPlaybackEvent;

interface Deferred<T> {
	resolve: (value: T) => void;
	reject: (error: Error) => void;
}

interface OpenSessionOptions {
	file: File;
	videoIndex: number;
	audioIndex: number;
	sampleRate: number;
}

function readCoreDir(): string {
	return new URL(
		`${import.meta.env.BASE_URL}cores/${__FFWETRICS_READ_CORE_HASH__}/ffmpeg-9.0.3-read/`,
		document.baseURI
	).href;
}

class ReadEngine {
	private worker: Worker | null = null;
	private initPromise: Promise<void> | null = null;
	private resolveReady: (() => void) | null = null;
	private rejectReady: ((error: Error) => void) | null = null;
	private idCounter = 0;
	private probes = new Map<string, Deferred<ReadProbe>>();
	private opens = new Map<string, Deferred<void>>();
	private seeks = new Map<string, Deferred<void>>();

	status: ReadEngineStatus = 'idle';
	version = '';
	error = '';
	onEvent: ((event: ReadPlaybackEvent) => void) | null = null;
	onFatal: ((error: string) => void) | null = null;

	private nextId(prefix: string): string {
		this.idCounter += 1;
		return `${prefix}-${this.idCounter}`;
	}

	private ensureWorker(): Worker {
		if (this.worker) return this.worker;
		const worker = new Worker(new URL('../workers/read.worker.ts', import.meta.url), {
			type: 'module'
		});
		worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
			this.handleMessage(event.data);
		};
		worker.onerror = (event) => {
			const message = event.message || 'The reader worker crashed';
			this.handleFatal(message);
		};
		this.worker = worker;
		return worker;
	}

	private handleMessage(message: WorkerMessage): void {
		switch (message.type) {
			case 'ready':
				this.status = 'ready';
				this.version = message.version;
				this.error = '';
				this.resolveReady?.();
				this.resolveReady = null;
				this.rejectReady = null;
				break;
			case 'engine-loading':
				this.status = 'loading';
				break;
			case 'engine-error':
				this.status = 'error';
				this.error = message.error;
				this.rejectReady?.(new Error(message.error));
				this.resolveReady = null;
				this.rejectReady = null;
				break;
			case 'fatal':
				this.handleFatal(message.error);
				break;
			case 'probe-result': {
				const pending = this.probes.get(message.id);
				if (!pending) break;
				this.probes.delete(message.id);
				if (message.probe.ok) pending.resolve(message.probe);
				else pending.reject(new Error(message.probe.error));
				break;
			}
			case 'probe-error': {
				const pending = this.probes.get(message.id ?? '');
				if (!pending) break;
				this.probes.delete(message.id ?? '');
				pending.reject(new Error(message.error));
				break;
			}
			case 'session-opened': {
				const pending = this.opens.get(message.id);
				if (!pending) break;
				this.opens.delete(message.id);
				pending.resolve();
				break;
			}
			case 'session-error': {
				const pending = message.id ? this.opens.get(message.id) : undefined;
				if (pending) {
					this.opens.delete(message.id ?? '');
					pending.reject(new Error(message.error));
				} else if (!message.id) {
					this.onFatal?.(message.error);
				}
				break;
			}
			case 'seeked': {
				const pending = this.seeks.get(message.id);
				if (!pending) break;
				this.seeks.delete(message.id);
				pending.resolve();
				break;
			}
			case 'seek-error': {
				const pending = this.seeks.get(message.id ?? '');
				if (!pending) break;
				this.seeks.delete(message.id ?? '');
				pending.reject(new Error(message.error));
				break;
			}
			case 'video-frame':
			case 'audio-chunk':
			case 'video-eof':
			case 'audio-eof':
			case 'playback-error':
				this.onEvent?.(message);
				break;
		}
	}

	private handleFatal(message: string): void {
		this.error = message;
		this.status = 'error';
		this.onFatal?.(message);
		const error = new Error(message);
		this.rejectReady?.(error);
		this.resolveReady = null;
		this.rejectReady = null;
		for (const pending of this.probes.values()) pending.reject(error);
		for (const pending of this.opens.values()) pending.reject(error);
		for (const pending of this.seeks.values()) pending.reject(error);
		this.probes.clear();
		this.opens.clear();
		this.seeks.clear();
	}

	init(): Promise<void> {
		if (this.status === 'ready') return Promise.resolve();
		if (this.initPromise) return this.initPromise;
		const worker = this.ensureWorker();
		const coreDir = readCoreDir();
		this.initPromise = new Promise<void>((resolve, reject) => {
			this.resolveReady = resolve;
			this.rejectReady = reject;
			worker.postMessage({ type: 'init', coreDir });
		}).catch((error) => {
			this.initPromise = null;
			throw error;
		});
		return this.initPromise;
	}

	async probe(file: File): Promise<ReadProbe> {
		await this.init();
		const worker = this.ensureWorker();
		const id = this.nextId('probe');
		return new Promise<ReadProbe>((resolve, reject) => {
			this.probes.set(id, { resolve, reject });
			worker.postMessage({ type: 'probe', id, file });
		});
	}

	async openSession(options: OpenSessionOptions): Promise<void> {
		await this.init();
		const worker = this.ensureWorker();
		const id = this.nextId('open');
		return new Promise<void>((resolve, reject) => {
			this.opens.set(id, { resolve, reject });
			worker.postMessage({ type: 'open-session', id, ...options });
		});
	}

	requestVideo(generation: number): void {
		this.ensureWorker().postMessage({ type: 'pull-video', generation });
	}

	requestAudio(generation: number, maxFrames: number): void {
		this.ensureWorker().postMessage({ type: 'pull-audio', generation, maxFrames });
	}

	async seek(time: number): Promise<void> {
		const worker = this.ensureWorker();
		const id = this.nextId('seek');
		return new Promise<void>((resolve, reject) => {
			this.seeks.set(id, { resolve, reject });
			worker.postMessage({ type: 'seek', id, time });
		});
	}

	closeSession(): void {
		this.worker?.postMessage({ type: 'close-session' });
	}

	recycleVideo(buffer: ArrayBuffer): void {
		this.worker?.postMessage({ type: 'recycle-video', buffer }, [buffer]);
	}

	recycleAudio(buffer: ArrayBuffer): void {
		this.worker?.postMessage({ type: 'recycle-audio', buffer }, [buffer]);
	}

	/** Drop the worker and WASM instance when leaving the Read section. */
	dispose(): void {
		const worker = this.worker;
		this.worker = null;
		this.initPromise = null;
		this.resolveReady = null;
		this.rejectReady = null;
		const error = new Error('Reader was closed');
		for (const pending of this.probes.values()) pending.reject(error);
		for (const pending of this.opens.values()) pending.reject(error);
		for (const pending of this.seeks.values()) pending.reject(error);
		this.probes.clear();
		this.opens.clear();
		this.seeks.clear();
		this.status = 'idle';
		this.version = '';
		this.error = '';
		if (worker) {
			worker.onmessage = null;
			worker.onerror = null;
			worker.terminate();
		}
	}
}

export const readEngine = new ReadEngine();
