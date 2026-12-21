/// <reference lib="webworker" />

interface ReadCoreModule {
	FS: {
		mkdir: (path: string) => void;
		mount: (fs: unknown, options: { files: File[] }, path: string) => void;
		unmount: (path: string) => void;
		rmdir: (path: string) => void;
		filesystems?: Record<string, unknown>;
	};
	WORKERFS?: unknown;
	HEAPU8: Uint8Array;
	HEAPF32: Float32Array;
	stringToNewUTF8: (value: string) => number;
	UTF8ToString: (ptr: number, maxLength?: number) => string;
	_free: (ptr: number) => void;
	_fw_read_probe: (path: number) => number;
	_fw_read_version: () => number;
	_fw_reader_open: (
		path: number,
		videoIndex: number,
		audioIndex: number,
		sampleRate: number
	) => number;
	_fw_reader_close: (handle: number) => void;
	_fw_reader_error: (handle: number) => number;
	_fw_reader_seek: (handle: number, seconds: number) => number;
	_fw_reader_next_video: (handle: number) => number;
	_fw_reader_video_data: (handle: number) => number;
	_fw_reader_video_size: (handle: number) => number;
	_fw_reader_video_width: (handle: number) => number;
	_fw_reader_video_height: (handle: number) => number;
	_fw_reader_video_color_space: (handle: number) => number;
	_fw_reader_video_pts: (handle: number) => number;
	_fw_reader_video_duration: (handle: number) => number;
	_fw_reader_next_audio: (handle: number, maxFrames: number) => number;
	_fw_reader_audio_data: (handle: number) => number;
	_fw_reader_audio_frames: (handle: number) => number;
	_fw_reader_audio_pts: (handle: number) => number;
}

interface InitMessage {
	type: 'init';
	coreDir: string;
}

interface ProbeMessage {
	type: 'probe';
	id: string;
	file: File;
}

interface OpenSessionMessage {
	type: 'open-session';
	id: string;
	file: File;
	videoIndex: number;
	audioIndex: number;
	sampleRate: number;
}

interface PullVideoMessage {
	type: 'pull-video';
	generation: number;
}

interface PullAudioMessage {
	type: 'pull-audio';
	generation: number;
	maxFrames: number;
}

interface SeekMessage {
	type: 'seek';
	id: string;
	time: number;
}

interface CloseSessionMessage {
	type: 'close-session';
}

interface RecycleMessage {
	type: 'recycle-video' | 'recycle-audio';
	buffer: ArrayBuffer;
}

type IncomingMessage =
	| InitMessage
	| ProbeMessage
	| OpenSessionMessage
	| PullVideoMessage
	| PullAudioMessage
	| SeekMessage
	| CloseSessionMessage
	| RecycleMessage;

interface Session {
	handle: number;
	root: string;
	dir: string;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let coreDir = '';
let corePromise: Promise<ReadCoreModule> | null = null;
let core: ReadCoreModule | null = null;
let session: Session | null = null;

const videoPool: ArrayBuffer[] = [];
const audioPool: ArrayBuffer[] = [];

function takeBuffer(pool: ArrayBuffer[], byteLength: number): ArrayBuffer {
	const index = pool.findIndex((buffer) => buffer.byteLength === byteLength);
	if (index >= 0) return pool.splice(index, 1)[0];
	return new ArrayBuffer(byteLength);
}

function postError(message: string, fatal = false): void {
	ctx.postMessage(fatal ? { type: 'fatal', error: message } : { type: 'session-error', error: message });
}

async function loadCore(): Promise<ReadCoreModule> {
	if (core) return core;
	if (corePromise) return corePromise;
	if (!coreDir) throw new Error('Reader core directory was not provided');

	corePromise = (async () => {
		ctx.postMessage({ type: 'engine-loading' });
		const moduleUrl = new URL('ffwetrics-read.mjs', coreDir).href;
		const imported = await import(/* @vite-ignore */ moduleUrl);
		const createCore = imported.default as (options: {
			locateFile: (path: string) => string;
		}) => Promise<ReadCoreModule>;
		const instance = await createCore({
			locateFile: (path: string) => new URL(path, coreDir).href
		});
		core = instance;
		const versionPtr = instance._fw_read_version();
		ctx.postMessage({ type: 'ready', version: instance.UTF8ToString(versionPtr) });
		return instance;
	})().catch((error) => {
		corePromise = null;
		const message = error instanceof Error ? error.message : String(error);
		ctx.postMessage({ type: 'engine-error', error: message });
		throw error;
	});

	return corePromise;
}

function withCString<T>(module: ReadCoreModule, value: string, callback: (ptr: number) => T): T {
	const ptr = module.stringToNewUTF8(value);
	try {
		return callback(ptr);
	} finally {
		module._free(ptr);
	}
}

function mountFile(module: ReadCoreModule, file: File, tag: string): { root: string; dir: string; path: string } {
	const root = `/ffwetrics-read-${tag}`;
	const dir = `${root}/input`;
	module.FS.mkdir(root);
	module.FS.mkdir(dir);
	const workerfs = module.FS.filesystems?.WORKERFS ?? module.WORKERFS;
	if (!workerfs) throw new Error('WORKERFS is not available in the reader core');
	module.FS.mount(workerfs, { files: [file] }, dir);
	return { root, dir, path: `${dir}/${file.name}` };
}

function unmountDir(module: ReadCoreModule, root: string, dir: string): void {
	try {
		module.FS.unmount(dir);
	} catch {
		// not mounted
	}
	try {
		module.FS.rmdir(dir);
	} catch {
		// already removed
	}
	try {
		module.FS.rmdir(root);
	} catch {
		// already removed
	}
}

function readerError(module: ReadCoreModule, handle: number): string {
	try {
		return module.UTF8ToString(module._fw_reader_error(handle));
	} catch {
		return 'Reader failed';
	}
}

function closeSession(): void {
	if (!session || !core) {
		session = null;
		return;
	}
	try {
		core._fw_reader_close(session.handle);
	} catch {
		// The core may already be unusable; the worker can still unmount.
	}
	unmountDir(core, session.root, session.dir);
	session = null;
}

async function probe(message: ProbeMessage): Promise<void> {
	const module = await loadCore();
	const tag = `probe-${message.id}`;
	const mounted = mountFile(module, message.file, tag);
	try {
		const json = withCString(module, mounted.path, (ptr) =>
			module.UTF8ToString(module._fw_read_probe(ptr))
		);
		ctx.postMessage({ type: 'probe-result', id: message.id, probe: JSON.parse(json) });
	} finally {
		unmountDir(module, mounted.root, mounted.dir);
	}
}

async function openSession(message: OpenSessionMessage): Promise<void> {
	const module = await loadCore();
	closeSession();
	const tag = `session-${message.id}`;
	let mounted: { root: string; dir: string; path: string } | null = null;
	try {
		mounted = mountFile(module, message.file, tag);
		const handle = withCString(module, mounted.path, (ptr) =>
			module._fw_reader_open(ptr, message.videoIndex, message.audioIndex, message.sampleRate)
		);
		if (handle < 0) {
			throw new Error('Could not open the compatibility decoder');
		}
		session = { handle, root: mounted.root, dir: mounted.dir };
		ctx.postMessage({ type: 'session-opened', id: message.id });
	} catch (error) {
		if (mounted) unmountDir(module, mounted.root, mounted.dir);
		const text = error instanceof Error ? error.message : String(error);
		ctx.postMessage({ type: 'session-error', id: message.id, error: text });
	}
}

function pullVideo(message: PullVideoMessage): void {
	if (!core || !session) return;
	const handle = session.handle;
	try {
		const result = core._fw_reader_next_video(handle);
		if (result < 0) {
			ctx.postMessage({ type: 'playback-error', generation: message.generation, error: readerError(core, handle) });
			return;
		}
		if (result === 0) {
			ctx.postMessage({ type: 'video-eof', generation: message.generation });
			return;
		}
		const size = core._fw_reader_video_size(handle);
		const ptr = core._fw_reader_video_data(handle);
		const buffer = takeBuffer(videoPool, size);
		if (buffer.byteLength !== size) throw new Error('Video buffer size mismatch');
		new Uint8Array(buffer).set(core.HEAPU8.subarray(ptr, ptr + size));
		ctx.postMessage(
			{
				type: 'video-frame',
				generation: message.generation,
				buffer,
				pts: core._fw_reader_video_pts(handle),
				duration: core._fw_reader_video_duration(handle),
				width: core._fw_reader_video_width(handle),
				height: core._fw_reader_video_height(handle),
				colorSpace: core._fw_reader_video_color_space(handle)
			},
			[buffer]
		);
	} catch (error) {
		postError(error instanceof Error ? error.message : String(error));
	}
}

function pullAudio(message: PullAudioMessage): void {
	if (!core || !session) return;
	const handle = session.handle;
	try {
		const frames = core._fw_reader_next_audio(handle, message.maxFrames);
		if (frames < 0) {
			ctx.postMessage({ type: 'playback-error', generation: message.generation, error: readerError(core, handle) });
			return;
		}
		if (frames === 0) {
			ctx.postMessage({ type: 'audio-eof', generation: message.generation });
			return;
		}
		const byteLength = frames * 2 * Float32Array.BYTES_PER_ELEMENT;
		const ptr = core._fw_reader_audio_data(handle);
		const buffer = takeBuffer(audioPool, byteLength);
		if (buffer.byteLength !== byteLength) throw new Error('Audio buffer size mismatch');
		const offset = ptr >> 2;
		new Float32Array(buffer).set(core.HEAPF32.subarray(offset, offset + frames * 2));
		ctx.postMessage(
			{
				type: 'audio-chunk',
				generation: message.generation,
				buffer,
				pts: core._fw_reader_audio_pts(handle),
				frames
			},
			[buffer]
		);
	} catch (error) {
		postError(error instanceof Error ? error.message : String(error));
	}
}

function seek(message: SeekMessage): void {
	if (!core || !session) {
		ctx.postMessage({ type: 'seek-error', id: message.id, error: 'No active compatibility session' });
		return;
	}
	const result = core._fw_reader_seek(session.handle, message.time);
	if (result < 0) {
		ctx.postMessage({ type: 'seek-error', id: message.id, error: readerError(core, session.handle) });
	} else {
		ctx.postMessage({ type: 'seeked', id: message.id });
	}
}

async function handle(message: IncomingMessage): Promise<void> {
	try {
		switch (message.type) {
			case 'init':
				coreDir = message.coreDir;
				await loadCore();
				break;
			case 'probe':
				await probe(message);
				break;
			case 'open-session':
				await openSession(message);
				break;
			case 'pull-video':
				pullVideo(message);
				break;
			case 'pull-audio':
				pullAudio(message);
				break;
			case 'seek':
				seek(message);
				break;
			case 'close-session':
				closeSession();
				break;
			case 'recycle-video':
				if (videoPool.length < 6) videoPool.push(message.buffer);
				break;
			case 'recycle-audio':
				if (audioPool.length < 8) audioPool.push(message.buffer);
				break;
		}
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		const id = 'id' in message ? message.id : undefined;
		if (id) {
			ctx.postMessage({ type: `${message.type.split('-')[0]}-error`, id, error: text });
		} else {
			postError(text);
		}
	}
}

ctx.onmessage = (event: MessageEvent<IncomingMessage>) => {
	void handle(event.data);
};

export {};
