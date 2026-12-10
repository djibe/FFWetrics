import { expect, test } from '@playwright/test';
import path from 'node:path';

const media = path.resolve('test-media');

test('analyses a sample encode end to end', async ({ page }) => {
	test.setTimeout(300_000);

	await page.goto('/');

	// Adding a source also boots the WASM core.
	await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'source.mp4'));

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

	// The only remaining file input is the encoded-video dropzone.
	await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'encoded.mp4'));

	const run = page.getByRole('button', { name: /run comparison/i });
	await expect(run).toBeEnabled();
	await run.click();

	// Results: chart legend and per-frame table.
	await expect(page.locator('.chart-wrap')).toBeVisible({ timeout: 180_000 });
	await expect(page.locator('.legend')).toContainText('encoded.mp4');

	const means = await page.evaluate(() =>
		Array.from(document.querySelectorAll('td.metric.mean')).map((cell) =>
			Number.parseFloat(cell.textContent ?? '')
		)
	);
	expect(means).toHaveLength(3);
	for (const value of means) {
		expect(Number.isFinite(value)).toBe(true);
	}

	// Sanity-check against a native FFmpeg + libvmaf run of the same clips
	// (VMAF 61.17, PSNR 30.46, SSIM 0.9119).
	expect(means[0]).toBeGreaterThan(40);
	expect(means[1]).toBeGreaterThan(20);
	expect(means[2]).toBeGreaterThan(0.5);

	// Exports download locally as CSV and JSON.
	const csv = page.waitForEvent('download');
	await page.getByRole('button', { name: /per-frame csv/i }).click();
	expect((await csv).suggestedFilename()).toMatch(/\.csv$/);

	const json = page.waitForEvent('download');
	await page.getByRole('button', { name: /summary json/i }).click();
	expect((await json).suggestedFilename()).toMatch(/\.json$/);

	await page.screenshot({ path: 'test-results/smoke.png', fullPage: true });
});
