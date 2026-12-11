export interface CoreErrorInfo {
	message: string;
	/** True when the WASM instance is unusable and the engine must be recreated. */
	fatal: boolean;
}

/**
 * Emscripten surfaces out-of-memory aborts as `Aborted(OOM)` (a
 * `WebAssembly.RuntimeError`) and, when a pthread is torn down before the
 * message reaches JS, as the bare `unwind` sentinel. Either way the module
 * instance is no longer usable, so the engine has to be recreated before the
 * next run. Everything else is reported as-is.
 */
export function describeCoreError(error: unknown): CoreErrorInfo {
	const raw = error instanceof Error ? (error.message || String(error)) : String(error);
	const aborted = error instanceof WebAssembly.RuntimeError || /aborted/i.test(raw);
	const fatal = aborted || raw === 'unwind';

	if (/aborted\s*\(\s*oom\s*\)/i.test(raw) || /out of memory/i.test(raw)) {
		return {
			message:
				'The metrics core ran out of memory. Try a shorter range, a smaller resolution, or fewer encodes at once.',
			fatal: true
		};
	}

	if (fatal) {
		return {
			message:
				'The metrics core stopped unexpectedly. Try a shorter range or a smaller resolution, then run again.',
			fatal: true
		};
	}

	return { message: raw, fatal: false };
}
