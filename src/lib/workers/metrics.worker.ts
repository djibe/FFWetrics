/// <reference lib="webworker" />

import { describeCoreError } from '#lib/coreErrors';
import type { AnalysisRequest, AnalysisResult, ProbeInfo } from '#lib/types';

interface CoreModule {
	FS: {
		mkdir: (path: string) => void;
		mount: (fs: unknown, options: { files: File[] }, path: string) => void;
		unmount: (path: string) => void;
		rmdir: (path: string) => void;
		filesystems?: Record<string, unknown>;
	};
	WORKERFS?: unknown;
	HEAP32: Int32Array;
	_malloc: (size: number) => number;
	fw_set_cancel_ptr: (ptr: number) => void;
	fw_analyze: (
		ref: string,
		dist: string,
		start: number,
		end: number,
		vmaf: boolean,
		ssimulacra2: boolean,
		butteraugli: boolean,
		psnr: boolean,
		ssim: boolean,
		msssim: boolean,
		xpsnr: boolean,
		model: string,
		frameStep: number,
		threads: number
	) => string;
	fw_version: () => string;
	fw_probe: (path: string) => string;
}

interface InitMessage {
	type: 'init';
	coreDir: string;
}

interface AnalyzeMessage extends AnalysisRequest {
	type: 'analyze';
}

interface ProbeMessage {
	type: 'probe';
	id: string;
	file: File;
}

type IncomingMessage = InitMessage | AnalyzeMessage | ProbeMessage;

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let coreDir = '';
let corePromise: Promise<CoreModule> | null = null;
let core: CoreModule | null = null;
let coreBroken = false;

/**
 * Normalise an error from the WASM core. Fatal errors (OOM aborts, runtime
 * traps) leave the module unusable, so the engine is told to recreate the
 * worker; everything else is returned for the caller to report.
 */
function reportFatalOrText(error: unknown): string | null {
	const info = describeCoreError(error);
	if (!info.fatal) return info.message;

	coreBroken = true;
	core = null;
	corePromise = null;
	ctx.postMessage({ type: 'fatal', error: info.message });
	return null;
}

async function loadCore(): Promise<CoreModule> {
	if (core) return core;
	if (corePromise) return corePromise;
	if (coreBroken) {
		throw new Error('The metrics core is no longer usable');
	}

	if (!coreDir) {
		throw new Error('Core directory was not provided');
	}

	corePromise = (async () => {
		ctx.postMessage({ type: 'engine-loading' });

		const moduleUrl = new URL('ffwetrics-core.mjs', coreDir).href;
		const imported = await import(/* @vite-ignore */ moduleUrl);
		const createCore = imported.default as (options: {
			locateFile: (path: string) => string;
		}) => Promise<CoreModule>;

		const instance = await createCore({
			locateFile: (path: string) => new URL(path, coreDir).href
		});

		const cancelPtr = instance._malloc(4);
		instance.HEAP32[cancelPtr >> 2] = 0;
		instance.fw_set_cancel_ptr(cancelPtr);

		const version = instance.fw_version();
		core = instance;
		ctx.postMessage({
			type: 'ready',
			version,
			sab: instance.HEAP32.buffer,
			cancelPtr
		});
		return instance;
	})().catch((error) => {
		corePromise = null;
		const info = describeCoreError(error);
		if (info.fatal) coreBroken = true;
		ctx.postMessage(
			info.fatal
				? { type: 'fatal', error: info.message }
				: { type: 'engine-error', error: info.message }
		);
		throw error;
	});

	return corePromise;
}

function removeDir(FS: CoreModule['FS'], path: string): void {
	try {
		FS.unmount(path);
	} catch {
		// not mounted
	}
	try {
		FS.rmdir(path);
	} catch {
		// already removed
	}
}

function cleanup(FS: CoreModule['FS'], root: string, refDir: string, distDir: string): void {
	removeDir(FS, refDir);
	removeDir(FS, distDir);
	try {
		FS.rmdir(root);
	} catch {
		// already removed
	}
}

async function probe(request: ProbeMessage): Promise<void> {
	const module = await loadCore();
	const root = `/ffwetrics-probe-${request.id}`;
	const dir = `${root}/input`;

	try {
		module.FS.mkdir(root);
		module.FS.mkdir(dir);
		const workerfs = module.FS.filesystems?.WORKERFS ?? module.WORKERFS;
		if (!workerfs) {
			throw new Error('WORKERFS is not available in the metrics core');
		}
		module.FS.mount(workerfs, { files: [request.file] }, dir);

		const json = module.fw_probe(`${dir}/${request.file.name}`);
		const parsed = JSON.parse(json) as
			| { ok: true; info: ProbeInfo }
			| { ok: false; error?: string };
		if (!parsed.ok) {
			throw new Error(parsed.error ?? 'Could not read video');
		}

		ctx.postMessage({ type: 'probe-result', id: request.id, info: parsed.info });
	} finally {
		removeDir(module.FS, dir);
		try {
			module.FS.rmdir(root);
		} catch {
			// already removed
		}
	}
}

async function analyze(request: AnalyzeMessage): Promise<void> {
	const module = await loadCore();
	const root = `/ffwetrics-${request.id}`;
	const refDir = `${root}/reference`;
	const distDir = `${root}/encoded`;

	try {
		module.FS.mkdir(root);
		module.FS.mkdir(refDir);
		module.FS.mkdir(distDir);
		const workerfs = module.FS.filesystems?.WORKERFS ?? module.WORKERFS;
		if (!workerfs) {
			throw new Error('WORKERFS is not available in the metrics core');
		}
		module.FS.mount(workerfs, { files: [request.refFile] }, refDir);
		module.FS.mount(workerfs, { files: [request.distFile] }, distDir);

		const refPath = `${refDir}/${request.refFile.name}`;
		const distPath = `${distDir}/${request.distFile.name}`;
		const threads = Math.max(
			1,
			Math.min(8, (navigator.hardwareConcurrency || 4) - 1)
		);

		const json = module.fw_analyze(
			refPath,
			distPath,
			request.start,
			request.end,
			request.metrics.vmaf,
			request.metrics.ssimulacra2,
			request.metrics.butteraugli,
			request.metrics.psnr,
			request.metrics.ssim,
			request.metrics.msssim,
			request.metrics.xpsnr,
			request.model,
			request.frameStep,
			threads
		);

		const parsed = JSON.parse(json) as AnalysisResult | { ok: false; error?: string };
		if (!parsed.ok) {
			throw new Error(parsed.error ?? 'Analysis failed');
		}

		ctx.postMessage({ type: 'result', id: request.id, result: parsed });
	} finally {
		cleanup(module.FS, root, refDir, distDir);
	}
}

ctx.onmessage = async (event: MessageEvent<IncomingMessage>) => {
	const message = event.data;

	if (message.type === 'init') {
		coreDir = message.coreDir;
		try {
			await loadCore();
		} catch {
			// loadCore already reported the error
		}
		return;
	}

	if (message.type === 'analyze') {
		try {
			await analyze(message);
		} catch (error) {
			const text = reportFatalOrText(error);
			if (text !== null) {
				ctx.postMessage({ type: 'error', id: message.id, error: text });
			}
		}
		return;
	}

	if (message.type === 'probe') {
		try {
			await probe(message);
		} catch (error) {
			const text = reportFatalOrText(error);
			if (text !== null) {
				ctx.postMessage({ type: 'probe-error', id: message.id, error: text });
			}
		}
	}
};

export {};
