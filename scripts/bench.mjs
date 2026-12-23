/**
 * Per-stage benchmark for FFWetrics.
 *
 * Runs a source/encoded pair through the UI against a preview build, captures
 * the Summary JSON (which includes the core's stage timings), and prints
 * medians. Requires the timing-aware core artifact (see core/src/fw_core.cpp).
 *
 * Usage (after `pnpm build && pnpm preview`):
 *   node scripts/bench.mjs
 *   node scripts/bench.mjs --pair test-media/source-1080-long.mp4 test-media/encoded-1080-long.mp4
 *   node scripts/bench.mjs --metrics all --duration 8 --repeat 3
 *
 * Options:
 *   --pair <source> <encoded>   default: test-media/source.mp4 + encoded.mp4
 *   --metrics vmaf|all          default: vmaf
 *   --duration <seconds>        default: 5 (0 = full clip)
 *   --step <n>                  frame sampling interval, default 1
 *   --repeat <count>            timed repeats, default 3 (plus one warm-up)
 *   --json <path>               write raw results as JSON
 *   --url <base>                default: http://localhost:4173
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);

function option(name, fallback) {
	const index = args.indexOf(`--${name}`);
	return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
}

function resolvePath(value) {
	return path.resolve(value);
}

const media = path.resolve('test-media');
const pairIndex = args.indexOf('--pair');
const pair =
	pairIndex >= 0 && args[pairIndex + 1] && args[pairIndex + 2]
		? [resolvePath(args[pairIndex + 1]), resolvePath(args[pairIndex + 2])]
		: [path.join(media, 'source.mp4'), path.join(media, 'encoded.mp4')];
const metricsMode = option('metrics', 'vmaf') === 'all' ? 'all' : 'vmaf';
const duration = Number(option('duration', '5'));
const frameStep = Math.max(1, Number(option('step', '1')) || 1);
const repeat = Math.max(1, Number(option('repeat', '3')) || 3);
const jsonPath = option('json', '');
const base = option('url', process.env.BASE_URL ?? 'http://localhost:4173');

const rows = [];

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function fmtMs(ms) {
	if (!Number.isFinite(ms)) return '—';
	if (ms < 1000) return `${Math.round(ms)}ms`;
	return `${(ms / 1000).toFixed(2)}s`;
}

async function waitForReady(page) {
	await page.waitForFunction(
		() => document.querySelector('.status')?.getAttribute('data-status') === 'ready',
		null,
		{ timeout: 180_000 }
	);
	await page.waitForFunction(
		() => {
			const input = document.querySelector('#trim-end');
			return input && Number(input.value) > 0;
		},
		null,
		{ timeout: 60_000 }
	);
}

async function readDownloadText(download) {
	const stream = await download.createReadStream();
	const chunks = [];
	for await (const chunk of stream) chunks.push(chunk);
	return Buffer.concat(chunks).toString('utf8');
}

async function runOnce(page) {
	const before = await page.evaluate(() => window.__ffwResults ?? 0);
	await page.getByRole('button', { name: /run comparison/i }).click();
	await page.waitForFunction(
		(count) => (window.__ffwResults ?? 0) > count,
		before,
		{ timeout: 900_000 }
	);

	// The worker posts the result before Svelte re-enables the export buttons.
	await page.waitForFunction(
		() => {
			const button = Array.from(document.querySelectorAll('button')).find((candidate) =>
				/summary json/i.test(candidate.textContent ?? '')
			);
			return !!button && !button.disabled;
		},
		null,
		{ timeout: 60_000 }
	);

	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: /summary json/i }).click();
	const download = await downloadPromise;
	const summary = JSON.parse(await readDownloadText(download));
	const run = summary.runs?.[0];
	if (!run) throw new Error('Summary export contained no runs');
	if (!run.timing) {
		throw new Error(
			'No timing data in the result. Rebuild the core (pnpm core:build) so fw_analyze emits stage timings.'
		);
	}
	return run;
}

const browser = await chromium.launch();

try {
	const context = await browser.newContext();
	const page = await context.newPage();

	page.on('console', (message) => {
		if (message.type() === 'error') console.error(`[console] ${message.text()}`);
	});
	page.on('pageerror', (error) => console.error(`[pageerror] ${error.message}`));

	// Count worker results so repeated runs are detectable without reloading.
	await page.addInitScript(() => {
		window.__ffwResults = 0;
		const OriginalWorker = window.Worker;
		window.Worker = class extends OriginalWorker {
			constructor(url, options) {
				super(url, options);
				this.addEventListener('message', (event) => {
					if (event.data?.type === 'result') {
						window.__ffwResults = (window.__ffwResults ?? 0) + 1;
					}
				});
			}
		};
	});

	await page.goto(base, { waitUntil: 'domcontentloaded' });
	await page.locator('input[type=file]').first().setInputFiles(pair[0]);
	await waitForReady(page);
	await page.locator('input[type=file]').first().setInputFiles(pair[1]);

	if (Number.isFinite(duration) && duration > 0) {
		await page.locator('#trim-end').fill(duration.toFixed(2));
	}

	if (frameStep !== 1) {
		await page.locator('#frame-step').selectOption(String(frameStep));
	}

	for (const key of ['vmaf', 'ssimulacra2', 'psnr', 'ssim', 'msssim', 'xpsnr']) {
		const button = page.locator(`[data-metric="${key}"]`);
		const pressed = (await button.getAttribute('aria-pressed')) === 'true';
		const wanted =
			metricsMode === 'all'
				? key !== 'xpsnr' && key !== 'msssim' && key !== 'ssimulacra2'
				: key === 'vmaf';
		if (pressed !== wanted) await button.click();
	}

	const hardwareConcurrency = await page.evaluate(() => navigator.hardwareConcurrency);
	const userAgent = await page.evaluate(() => navigator.userAgent);

	console.log('FFWetrics bench');
	console.log(`  pair:    ${pair[0]} -> ${pair[1]}`);
	console.log(
		`  metrics: ${metricsMode}, duration: ${duration > 0 ? `${duration}s` : 'full'}, ` +
			`sampling: ${frameStep === 1 ? 'every frame' : `1/${frameStep}`}`
	);
	console.log(`  repeats: ${repeat} (+1 warm-up)`);
	console.log(`  browser: ${userAgent}`);
	console.log(`  cores:   ${hardwareConcurrency}`);

	// Warm-up run: the first analysis pays JIT/cache costs and is discarded.
	await runOnce(page);
	console.log('  warm-up complete');

	for (let index = 0; index < repeat; index++) {
		const run = await runOnce(page);
		const timing = run.timing;
		const decodedFrames = run.decodedFrames ?? run.frames ?? 0;
		const scoredFrames = run.frames ?? decodedFrames;
		const row = {
			run: index + 1,
			frames: decodedFrames,
			scoredFrames,
			threads: run.threads,
			ref: run.ref,
			dist: run.dist,
			frameStep: run.frameStep,
			model: run.model,
			totalMs: timing.totalMs,
			decodeMs: timing.decodeRefMs + timing.decodeDistMs,
			scaleMs: timing.scaleMs,
			ssimulacra2Ms: timing.ssimulacra2Ms,
			waitMs: timing.fetchWaitMs,
			flushMs: timing.flushMs,
			scoreMs: timing.scoreMs + timing.jsonMs,
			heapPeakBytes: timing.heapPeakBytes,
			fps: timing.totalMs > 0 ? (decodedFrames / timing.totalMs) * 1000 : 0,
			timing
		};
		rows.push(row);
		const sampled = row.frameStep > 1 ? ` / ${row.scoredFrames} scored` : '';
		console.log(
			`  run ${row.run}: ${row.frames} decoded${sampled} · ${fmtMs(row.totalMs)} · ` +
				`decode ${fmtMs(row.decodeMs)} · wait ${fmtMs(row.waitMs)} · ` +
				`flush ${fmtMs(row.flushMs)} · ${row.fps.toFixed(1)} fps`
		);
	}

	const timed = rows.map((row) => row.timing);
	const summaryRow = {
		frames: median(rows.map((row) => row.frames)),
		scoredFrames: median(rows.map((row) => row.scoredFrames)),
		threads: rows[0]?.threads,
		totalMs: median(timed.map((timing) => timing.totalMs)),
		decodeMs: median(timed.map((timing) => timing.decodeRefMs + timing.decodeDistMs)),
		scaleMs: median(timed.map((timing) => timing.scaleMs)),
		ssimulacra2Ms: median(timed.map((timing) => timing.ssimulacra2Ms)),
		waitMs: median(timed.map((timing) => timing.fetchWaitMs)),
		flushMs: median(timed.map((timing) => timing.flushMs)),
		scoreMs: median(timed.map((timing) => timing.scoreMs + timing.jsonMs)),
		heapPeakBytes: median(timed.map((timing) => timing.heapPeakBytes))
	};
	const summaryFps =
		summaryRow.totalMs > 0 ? (summaryRow.frames / summaryRow.totalMs) * 1000 : 0;

	console.log('\nMedian');
	console.log(`  total:  ${fmtMs(summaryRow.totalMs)}`);
	console.log(`  decode: ${fmtMs(summaryRow.decodeMs)}`);
	console.log(`  scale:  ${fmtMs(summaryRow.scaleMs)}`);
	if (summaryRow.ssimulacra2Ms > 0) {
		console.log(`  ssim2:  ${fmtMs(summaryRow.ssimulacra2Ms)}`);
	}
	console.log(`  wait:   ${fmtMs(summaryRow.waitMs)}`);
	console.log(`  flush:  ${fmtMs(summaryRow.flushMs)}`);
	console.log(`  score:  ${fmtMs(summaryRow.scoreMs)}`);
	const sampledText =
		(rows[0]?.frameStep ?? 1) > 1 ? `, ${summaryRow.scoredFrames} scored` : '';
	console.log(`  fps:    ${summaryFps.toFixed(1)} (${summaryRow.frames} decoded${sampledText})`);
	console.log(`  threads: ${summaryRow.threads}`);
	console.log(`  heap:   ${(summaryRow.heapPeakBytes / 1048576).toFixed(0)} MiB peak`);

	if (jsonPath) {
		await fs.writeFile(
			jsonPath,
			JSON.stringify(
				{
					pair,
					metrics: metricsMode,
					duration,
					frameStep,
					userAgent,
					hardwareConcurrency,
					runs: rows,
					median: summaryRow
				},
				null,
				2
			)
		);
		console.log(`\nWrote ${jsonPath}`);
	}
} catch (error) {
	console.error('BENCH FAILED:', error instanceof Error ? error.message : error);
	process.exitCode = 1;
} finally {
	await browser.close();
}
