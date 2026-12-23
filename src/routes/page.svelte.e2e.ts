import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const media = path.resolve('test-media');

const FIREFOX_UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:141.0) Gecko/20100101 Firefox/141.0';

test.describe('browser support notice', () => {
	test.use({ userAgent: FIREFOX_UA });

	test('warns Firefox users that a Chromium browser is required', async ({ page }) => {
		await page.goto('/');

		const notice = page.locator('.browser-notice');
		await expect(notice).toBeVisible();
		await expect(notice).toContainText('Chrome (or another Chromium browser) is required');
		await expect(notice.getByRole('link', { name: /get chrome/i })).toHaveAttribute(
			'href',
			'https://www.google.com/chrome/'
		);

		await notice.getByRole('button', { name: /dismiss/i }).click();
		await expect(notice).toHaveCount(0);
	});
});

test.describe('supported browser', () => {
	test('does not show the notice under Chromium', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('.browser-notice')).toHaveCount(0);
	});
});

test.describe('theme', () => {
	test('follows the system scheme by default', async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.goto('/');

		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await expect(page.getByRole('button', { name: 'System theme' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	});

	test('manual choice overrides the system and persists across reloads', async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

		await page.locator('.theme-toggle').getByRole('button', { name: 'Dark theme' }).click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await expect(page.getByRole('button', { name: 'Dark theme' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	});

	test('returning to system tracks OS changes again', async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.goto('/');
		await expect(page.locator('.theme-toggle')).toBeVisible();

		await page.getByRole('button', { name: 'Light theme' }).click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

		await page.getByRole('button', { name: 'System theme' }).click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

		await page.emulateMedia({ colorScheme: 'light' });
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	});
});

declare global {
	interface Window {
		__ffwHeapBytes?: number[];
	}
}

async function analyse(
	page: Page,
	encoded: string,
	source = 'source.mp4',
	frameStep = 1,
	xpsnr = false,
	msssim = false,
	ssimulacra2 = false,
	butteraugli = false
): Promise<void> {
	// The core reports the WASM heap size in every result. Record it so tests
	// can assert that memory stays bounded instead of growing per frame.
	await page.addInitScript(() => {
		window.__ffwHeapBytes = [];
		const OriginalWorker = window.Worker;
		window.Worker = class extends OriginalWorker {
			constructor(url: string | URL, options?: WorkerOptions) {
				super(url, options);
				this.addEventListener('message', (event: MessageEvent) => {
					const data = event.data as { type?: string; result?: { heapBytes?: number } };
					const heapBytes = data?.result?.heapBytes;
					if (data?.type === 'result' && typeof heapBytes === 'number') {
						window.__ffwHeapBytes?.push(heapBytes);
					}
				});
			}
		} as typeof Worker;
	});

	await page.goto('/');

	// Adding a source also boots the WASM core.
	await page.locator('input[type=file]').first().setInputFiles(path.join(media, source));

	// The engine reports its FFmpeg / libvmaf versions once the core is up.
	await expect(page.locator('.status')).toHaveAttribute('data-status', 'ready', {
		timeout: 180_000
	});
	await expect(page.locator('.status .text')).toContainText('FFmpeg');

	// Wait until the source has been probed and the trim range is populated.
	await expect
		.poll(async () => Number(await page.locator('#trim-end').inputValue()), {
			timeout: 60_000
		})
		.toBeGreaterThan(0);

	if (frameStep !== 1) {
		await page.locator('#frame-step').selectOption(String(frameStep));
	}

	if (xpsnr) {
		await page.locator('[data-metric="xpsnr"]').click();
	}

	if (msssim) {
		await page.locator('[data-metric="msssim"]').click();
	}

	if (ssimulacra2) {
		await page.locator('[data-metric="ssimulacra2"]').click();
	}

	if (butteraugli) {
		await page.locator('[data-metric="butteraugli"]').click();
	}

	// The only remaining file input is the encoded-video dropzone.
	await page.locator('input[type=file]').first().setInputFiles(path.join(media, encoded));

	const run = page.getByRole('button', { name: /run comparison/i });
	await expect(run).toBeEnabled();
	await run.click();

	// Results: chart legend and per-frame table.
	await expect(page.locator('.chart-wrap')).toBeVisible({ timeout: 240_000 });
	await expect(page.locator('.legend')).toContainText(encoded);
}

async function metricMeans(page: Page): Promise<number[]> {
	return page.evaluate(() =>
		Array.from(document.querySelectorAll('td.metric.mean')).map((cell) =>
			Number.parseFloat(cell.textContent ?? '')
		)
	);
}

/** WASM heap (MiB) reported by the most recent analysis. */
async function lastHeapMb(page: Page): Promise<number> {
	const heaps = await page.evaluate(() => window.__ffwHeapBytes ?? []);
	return heaps.length ? Math.round(heaps[heaps.length - 1] / 1048576) : 0;
}

test('preloads the wasm core and boots the engine on page mount', async ({ page }) => {
	const preload = page.locator('link[rel="preload"][as="fetch"]');
	await page.goto('/');
	await expect(preload).toHaveAttribute(
		'href',
		/cores\/[0-9a-f]{12}\/ffmpeg-9\.0\.3-libvmaf-3\.2\.0\/ffwetrics-core\.wasm$/
	);
	// The engine is ready before any file is added.
	await expect(page.locator('.status')).toHaveAttribute('data-status', 'ready', {
		timeout: 180_000
	});
});

test('analyses a sample encode end to end', async ({ page }) => {
	test.setTimeout(300_000);

	await analyse(page, 'encoded.mp4');

	const means = await metricMeans(page);
	expect(means).toHaveLength(3);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}

	// Sanity-check against a native FFmpeg + libvmaf run of the same clips
	// (VMAF 61.17, PSNR 30.46, SSIM 0.9119).
	expect(means[0]).toBeGreaterThan(40);
	expect(means[1]).toBeGreaterThan(20);
	expect(means[2]).toBeGreaterThan(0.5);

	// Diagnostics report the core's stage timings for the focused run.
	const diagnostics = page.locator('details.diagnostics');
	await expect(diagnostics).toBeVisible();
	await diagnostics.locator('summary').click();
	await expect(diagnostics).toContainText('Decode reference');
	await expect(diagnostics).toContainText('Wait for VMAF pool');
	await expect(diagnostics).toContainText('threads');

	// Frame inspector: plain-wheel zoom is shared by both panes, drag pans, and
	// double-click returns to fit.
	const stage = page.locator('.preview .stage');
	await expect(stage).toBeVisible();
	await stage.scrollIntoViewIfNeeded();
	const stageBox = await stage.boundingBox();
	expect(stageBox).not.toBeNull();
	if (!stageBox) throw new Error('Frame inspector stage is not measurable');

	await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
	await page.mouse.wheel(0, -400);
	await expect
		.poll(async () => Number(await stage.getAttribute('data-zoom')))
		.toBeGreaterThan(1);

	const transforms = await page
		.locator('.preview .pane video')
		.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).transform));
	expect(transforms).toHaveLength(2);
	for (const transform of transforms) expect(transform).not.toBe('none');

	const focusBefore = Number(await stage.getAttribute('data-focus-x'));
	await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(
		stageBox.x + stageBox.width / 2 + 40,
		stageBox.y + stageBox.height / 2,
		{ steps: 4 }
	);
	await page.mouse.up();
	await expect
		.poll(async () => Number(await stage.getAttribute('data-focus-x')))
		.not.toBe(focusBefore);

	await stage.dblclick({ position: { x: stageBox.width / 2, y: stageBox.height / 2 } });
	await expect.poll(async () => Number(await stage.getAttribute('data-zoom'))).toBeCloseTo(1, 5);

	// A zoom icon opens the same viewer as a full-width modal overlay.
	const preview = page.locator('.preview');
	const expand = page.getByRole('button', { name: /full-width comparison/i });
	await expand.click();
	await expect(preview).toHaveAttribute('data-expanded', 'true');
	await expect(preview).toHaveAttribute('role', 'dialog');
	await expect(stage).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(preview).toHaveAttribute('data-expanded', 'false');
	await expect(expand).toBeFocused();

	// Exports download locally as CSV and JSON.
	const csv = page.waitForEvent('download');
	await page.getByRole('button', { name: /per-frame csv/i }).click();
	expect((await csv).suggestedFilename()).toMatch(/\.csv$/);

	const json = page.waitForEvent('download');
	await page.getByRole('button', { name: /summary json/i }).click();
	const summaryDownload = await json;
	expect(summaryDownload.suggestedFilename()).toMatch(/\.json$/);
	const summaryPath = await summaryDownload.path();
	expect(summaryPath).not.toBeNull();
	if (!summaryPath) throw new Error('summary download has no local path');
	const summary = JSON.parse(await readFile(summaryPath, 'utf8')) as {
		runs: Array<{ timing?: { totalMs: number } }>;
	};
	expect(summary.runs[0]?.timing?.totalMs).toBeGreaterThan(0);

	await page.screenshot({ path: 'test-results/smoke.png', fullPage: true });
});

test('scores luma XPSNR when enabled and reports the pooled average', async ({ page }) => {
	test.setTimeout(300_000);

	await analyse(page, 'encoded.mp4', 'source.mp4', 1, true);

	await expect(page.locator('.alert')).toHaveCount(0);

	const means = await metricMeans(page);
	expect(means).toHaveLength(4);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}
	// Native FFmpeg xpsnr on these clips: per-frame luma arithmetic mean
	// 26.6734 dB, sqrt-mean-root pooled average 26.6394 dB.
	expect(means[3]).toBeCloseTo(26.67, 2);

	const diagnostics = page.locator('details.diagnostics');
	await diagnostics.locator('summary').click();
	await expect(diagnostics).toContainText('pooled XPSNR 26.64 dB');
	await expect(diagnostics).toContainText('Compute XPSNR');

	const csv = page.waitForEvent('download');
	await page.getByRole('button', { name: /per-frame csv/i }).click();
	const csvPath = await (await csv).path();
	expect(csvPath).not.toBeNull();
	if (!csvPath) throw new Error('CSV download has no local path');
	const lines = (await readFile(csvPath, 'utf8')).split('\n');
	expect(lines[0]).toContain('xpsnr');
	expect(lines[1]).toContain('33.5556');
});

test('scores luma MS-SSIM when enabled', async ({ page }) => {
	test.setTimeout(300_000);

	await analyse(page, 'encoded.mp4', 'source.mp4', 1, false, true);

	await expect(page.locator('.alert')).toHaveCount(0);

	const means = await metricMeans(page);
	expect(means).toHaveLength(4);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}
	// Native libvmaf float_ms_ssim on these clips: mean 0.961214,
	// min 0.950268, max 0.968995; frame 0 is 0.968995.
	expect(means[3]).toBeCloseTo(0.9612, 4);

	const csv = page.waitForEvent('download');
	await page.getByRole('button', { name: /per-frame csv/i }).click();
	const csvPath = await (await csv).path();
	expect(csvPath).not.toBeNull();
	if (!csvPath) throw new Error('CSV download has no local path');
	const lines = (await readFile(csvPath, 'utf8')).split('\n');
	expect(lines[0]).toContain('msssim');
	expect(lines[1]).toContain('0.968995');
});

test('scores SSIMULACRA2 (fast) when enabled and labels the backend', async ({ page }) => {
	test.setTimeout(300_000);

	await analyse(page, 'encoded.mp4', 'source.mp4', 1, false, false, true);

	await expect(page.locator('.alert')).toHaveCount(0);

	// Picker and summary columns follow the canonical order: VMAF, then
	// SSIMULACRA2, Butteraugli, PSNR, SSIM, MS-SSIM and XPSNR.
	const pickerOrder = await page
		.locator('.picker .option')
		.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-metric')));
	expect(pickerOrder).toEqual([
		'vmaf',
		'ssimulacra2',
		'butteraugli',
		'psnr',
		'ssim',
		'msssim',
		'xpsnr'
	]);

	const means = await metricMeans(page);
	expect(means).toHaveLength(4);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}
	// SSIMULACRA2 is not a 0-100 percentage: scores may be negative on heavy
	// compression, and 100 is only reached by identical frames.
	expect(means[1]).toBeLessThan(100);

	await expect(page.locator('.warnings')).toContainText('not numerically identical');
	await expect(page.locator('details.diagnostics')).toContainText('Compute SSIMULACRA2');
	await expect(page.locator('.scores')).toContainText('SSIMULACRA2');

	const csv = page.waitForEvent('download');
	await page.getByRole('button', { name: /per-frame csv/i }).click();
	const csvPath = await (await csv).path();
	expect(csvPath).not.toBeNull();
	if (!csvPath) throw new Error('CSV download has no local path');
	const lines = (await readFile(csvPath, 'utf8')).split('\n');
	expect(lines[0]).toContain(
		'time_seconds,vmaf,ssimulacra2_fast,butteraugli,psnr,ssim,msssim,xpsnr'
	);

	const json = page.waitForEvent('download');
	await page.getByRole('button', { name: /summary json/i }).click();
	const summaryPath = await (await json).path();
	expect(summaryPath).not.toBeNull();
	if (!summaryPath) throw new Error('summary download has no local path');
	const summary = JSON.parse(await readFile(summaryPath, 'utf8')) as {
		settings: { ssimulacra2Backend?: string };
		runs: Array<{ ssimulacra2Backend?: string }>;
	};
	expect(summary.settings.ssimulacra2Backend).toContain('fssimu2');
	expect(summary.runs[0]?.ssimulacra2Backend).toContain('fssimu2');
});

test('scores Butteraugli alongside SSIMULACRA2 and exports it', async ({ page }) => {
	test.setTimeout(300_000);

	await analyse(page, 'encoded.mp4', 'source.mp4', 1, false, false, true, true);

	await expect(page.locator('.alert')).toHaveCount(0);

	const pickerOrder = await page
		.locator('.picker .option')
		.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-metric')));
	expect(pickerOrder).toEqual([
		'vmaf',
		'ssimulacra2',
		'butteraugli',
		'psnr',
		'ssim',
		'msssim',
		'xpsnr'
	]);

	// VMAF (default), SSIMULACRA2, Butteraugli, PSNR (default), SSIM (default).
	const means = await metricMeans(page);
	expect(means).toHaveLength(5);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}
	// Butteraugli is a non-negative distance, not a percentage.
	expect(means[2]).toBeGreaterThanOrEqual(0);
	expect(means[2]).toBeLessThan(100);

	await expect(page.locator('details.diagnostics')).toContainText('Compute Butteraugli');
	await expect(page.locator('.scores')).toContainText('Butteraugli');

	const csv = page.waitForEvent('download');
	await page.getByRole('button', { name: /per-frame csv/i }).click();
	const csvPath = await (await csv).path();
	expect(csvPath).not.toBeNull();
	if (!csvPath) throw new Error('CSV download has no local path');
	const lines = (await readFile(csvPath, 'utf8')).split('\n');
	expect(lines[0]).toContain(
		'time_seconds,vmaf,ssimulacra2_fast,butteraugli,psnr,ssim,msssim,xpsnr'
	);
	// Every reported frame has a finite Butteraugli value in the new column.
	const frameRows = lines.slice(1).filter(Boolean);
	expect(frameRows.length).toBeGreaterThan(0);
	for (const row of frameRows) {
		const columns = row.split(',');
		expect(Number.isFinite(Number.parseFloat(columns[5]))).toBe(true);
	}

	const json = page.waitForEvent('download');
	await page.getByRole('button', { name: /summary json/i }).click();
	const summaryPath = await (await json).path();
	expect(summaryPath).not.toBeNull();
	if (!summaryPath) throw new Error('summary download has no local path');
	const summary = JSON.parse(await readFile(summaryPath, 'utf8')) as {
		settings: { butteraugliBackend?: string };
		runs: Array<{ butteraugliBackend?: string }>;
	};
	expect(summary.settings.butteraugliBackend).toContain('butteraugli');
	expect(summary.runs[0]?.butteraugliBackend).toContain('libjxl');
});

test('skips MS-SSIM with a notice below 176x176', async ({ page }) => {
	test.setTimeout(300_000);

	await analyse(page, 'encoded-tiny.mp4', 'source-tiny.mp4', 1, false, true);

	await expect(page.locator('.warnings')).toContainText(
		'MS-SSIM requires a resolution of at least 176x176 (reference is 160x120); skipped.'
	);
	await expect(page.locator('thead')).toContainText('MS-SSIM');
	await expect(page.locator('tbody td.metric.dim').filter({ hasText: /^—$/ })).toHaveCount(3);

	// The other metrics are still reported when MS-SSIM is skipped.
	const means = await metricMeans(page);
	expect(means).toHaveLength(3);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}
});

test('samples every Nth frame and reports the interval', async ({ page }) => {
	test.setTimeout(300_000);

	// source.mp4 has 75 frames; indices 0, 3, … 72 are scored at step 3.
	await analyse(page, 'encoded.mp4', 'source.mp4', 3);

	await expect(page.locator('.alert')).toHaveCount(0);

	const means = await metricMeans(page);
	expect(means).toHaveLength(3);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}

	await expect(page.locator('tbody td.frames-col')).toHaveText('25');
	await expect(page.locator('.results .head p')).toContainText('every 3rd frame');
});

test('VMAF only preset disables SSIMULACRA2, Butteraugli, PSNR, SSIM, MS-SSIM and XPSNR', async ({ page }) => {
	await page.goto('/');

	await expect(page.locator('[data-metric="vmaf"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-metric="ssimulacra2"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="butteraugli"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="msssim"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="xpsnr"]')).toHaveAttribute('aria-pressed', 'false');
	await page.locator('[data-metric="ssimulacra2"]').click();
	await page.locator('[data-metric="butteraugli"]').click();
	await page.locator('[data-metric="msssim"]').click();
	await page.locator('[data-metric="xpsnr"]').click();

	const preset = page.getByRole('button', { name: 'VMAF only' });
	await preset.click();

	await expect(page.locator('[data-metric="vmaf"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-metric="ssimulacra2"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="butteraugli"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="psnr"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="ssim"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="msssim"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-metric="xpsnr"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(preset).toBeDisabled();
});

test('decodes an AV1 encode with the bundled software decoder', async ({ page }) => {
	test.setTimeout(300_000);

	// FFmpeg 9.x only ships a hardware AV1 decoder, so the core links dav1d.
	// Without it this run fails with "Could not send packet: Function not
	// implemented" (AVERROR(ENOSYS) from the hw-only decoder).
	await analyse(page, 'encoded-av1.mp4');

	await expect(page.locator('.alert')).toHaveCount(0);

	const means = await metricMeans(page);
	expect(means).toHaveLength(3);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}

	// Native FFmpeg baseline for these clips, matching this orientation
	// (ffmpeg's libvmaf filter takes [distorted][reference]):
	// VMAF 93.92, PSNR 36.22, SSIM 0.9735.
	expect(means[0]).toBeGreaterThan(40);
	expect(means[1]).toBeGreaterThan(20);
	expect(means[2]).toBeGreaterThan(0.5);
});

test('scores a 1080p AV1 encode without exhausting the core heap', async ({ page }) => {
	test.setTimeout(300_000);

	// libvmaf allocates feature buffers per thread at the source resolution.
	// At 1080p the old "min(8, cores-1)" thread count exceeded the fixed
	// 512 MB heap and aborted with "Aborted(OOM)"; the core now grows its
	// heap and caps threads by resolution.
	await analyse(page, 'encoded-1080-av1.mp4', 'source-1080.mp4');

	await expect(page.locator('.alert')).toHaveCount(0);

	const means = await metricMeans(page);
	expect(means).toHaveLength(3);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}
});

test('scores Butteraugli with SSIMULACRA2 at 1080p without exhausting the heap', async ({ page }) => {
	test.setTimeout(300_000);

	// Both whole-frame metrics plus libvmaf and its thread pool must fit in the
	// 2 GB WASM heap at 1080p (the combined admission limit is 3 MP).
	await analyse(page, 'encoded-1080-av1.mp4', 'source-1080.mp4', 1, false, false, true, true);

	await expect(page.locator('.alert')).toHaveCount(0);
	await expect(page.locator('.warnings')).not.toContainText('Butteraugli is skipped');
	await expect(page.locator('details.diagnostics')).toContainText('Compute Butteraugli');

	const means = await metricMeans(page);
	expect(means).toHaveLength(5);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}
	const heap = await lastHeapMb(page);
	expect(heap).toBeLessThan(2048);
});

test('keeps the 1080p heap flat over a long encode', async ({ page }) => {
	test.setTimeout(300_000);

	// libvmaf's thread pool queue is unbounded: vmaf_read_pictures() only
	// enqueues. Without the picture-pool backpressure in fw_core.cpp every
	// decoded frame parks two full-size YUV pictures (~6 MB at 1080p) in that
	// queue, so a long encode grows the heap until allocation fails with
	// "Could not allocate encoded VMAF picture"; 200 frames would exceed
	// 1.7 GB. With backpressure only the fixed per-thread footprint remains.
	// At 1080p the core runs 8 VMAF threads, so with all three metrics the
	// fixed footprint reaches the 1024 MiB growth step, independent of clip
	// length and still well under the 2 GB cap.
	await analyse(page, 'encoded-1080-long.mp4', 'source-1080-long.mp4');

	await expect(page.locator('.alert')).toHaveCount(0);

	const means = await metricMeans(page);
	expect(means).toHaveLength(3);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}

	expect(await lastHeapMb(page)).toBeLessThanOrEqual(1024);
	// Sanity-check the capture itself: the core starts with a 512 MB heap.
	expect(await lastHeapMb(page)).toBeGreaterThanOrEqual(512);
});

test('warns immediately when an encode differs in length from the source', async ({ page }) => {
	test.setTimeout(180_000);

	await page.goto('/');
	await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'source.mp4'));
	await expect(page.locator('.status')).toHaveAttribute('data-status', 'ready', {
		timeout: 180_000
	});
	await expect
		.poll(async () => Number(await page.locator('#trim-end').inputValue()), { timeout: 60_000 })
		.toBeGreaterThan(0);

	// source.mp4 is 3s; this encode is 8s. The warning comes from probe
	// metadata, so it must be visible before any comparison is run.
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles(path.join(media, 'encoded-1080-long.mp4'));

	await expect(page.locator('.media-list .warning')).toBeVisible({ timeout: 60_000 });
	await expect(page.locator('.media-list .warning')).toContainText('more frames than the source');
	await expect(page.locator('.media-list .warning')).toContainText('200 vs 75');
	await expect(page.locator('.alert.warn')).toContainText('length from the source');
	await expect(page.getByRole('button', { name: /run comparison/i })).toBeEnabled();
});

