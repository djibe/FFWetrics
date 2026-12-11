import { describe, expect, it } from 'vitest';
import { describeCoreError } from '#lib/coreErrors';

describe('describeCoreError', () => {
	it('turns OOM aborts into an actionable fatal message', () => {
		const error = new WebAssembly.RuntimeError(
			'Aborted(OOM). Build with -sASSERTIONS for more info.'
		);
		const info = describeCoreError(error);
		expect(info.fatal).toBe(true);
		expect(info.message).toContain('ran out of memory');
	});

	it('treats the pthread unwind sentinel as fatal', () => {
		const info = describeCoreError('unwind');
		expect(info.fatal).toBe(true);
		expect(info.message).toContain('stopped unexpectedly');
	});

	it('detects aborts that arrive as plain worker error messages', () => {
		const info = describeCoreError(
			'Uncaught RuntimeError: Aborted(OOM). Build with -sASSERTIONS for more info.'
		);
		expect(info.fatal).toBe(true);
		expect(info.message).toContain('ran out of memory');
	});

	it('passes ordinary errors through unchanged', () => {
		const info = describeCoreError(new Error('Could not open video: Invalid data found'));
		expect(info.fatal).toBe(false);
		expect(info.message).toBe('Could not open video: Invalid data found');
	});
});
