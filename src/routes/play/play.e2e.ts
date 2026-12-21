import { expect, test } from '@playwright/test';
import path from 'node:path';

const media = path.resolve('test-media');

test.describe('section navigation', () => {
	test('exposes four sections and lazy-loads each player independently', async ({ page }) => {
		const requests: string[] = [];
		page.on('request', (request) => requests.push(request.url()));

		await page.goto('/play');
		await expect(page.getByRole('link', { name: 'Play' })).toHaveAttribute('aria-current', 'page');
		await expect(page.getByRole('link', { name: 'Encoding Fidelity' })).not.toHaveAttribute(
			'aria-current',
			'page'
		);
		await expect(page.getByRole('button', { name: /Estimate/ })).toBeDisabled();
		await expect(page.getByRole('button', { name: /Encode/ })).toBeDisabled();

		// Play does not load the metrics core, nor its own core before a file is opened.
		await page.waitForTimeout(400);
		expect(requests.some((url) => url.includes('ffmpeg-9.0.3-read'))).toBe(false);
		expect(requests.some((url) => url.includes('ffmpeg-9.0.3-libvmaf-3.2.0'))).toBe(false);

		// The previous /read URL permanently redirects to /play.
		await page.goto('/read?from=legacy');
		await expect(page).toHaveURL(/\/play\?from=legacy$/);
		await expect(page.getByRole('link', { name: 'Play' })).toHaveAttribute('aria-current', 'page');
		await page.getByRole('link', { name: 'Play' }).click();
		await expect(page).toHaveURL(/\/play$/);

		await page.getByRole('link', { name: 'Encoding Fidelity' }).click();
		await expect(page).toHaveURL(/\/$/);
		await expect(page.getByRole('link', { name: 'Encoding Fidelity' })).toHaveAttribute(
			'aria-current',
			'page'
		);
		await expect(page.locator('.status')).toHaveAttribute('data-status', 'ready', {
			timeout: 180_000
		});
		expect(requests.some((url) => url.includes('ffmpeg-9.0.3-read'))).toBe(false);
	});
});

test.describe('Play section', () => {
	test('uses native browser playback for a WebM file', async ({ page }) => {
		await page.goto('/play');
		await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'read-native.webm'));
		await expect(page.locator('.mode-badge')).toHaveText('Native playback', { timeout: 90_000 });
		await expect(page.locator('.info-column')).toContainText('VP9');
		const video = page.locator('[data-testid=read-player] video');
		await expect(video).toBeVisible();
		expect(await video.evaluate((element) => (element as HTMLVideoElement).controls)).toBe(true);
		await video.evaluate((element) => (element as HTMLVideoElement).play());
		await expect
			.poll(async () => video.evaluate((element) => (element as HTMLVideoElement).currentTime))
			.toBeGreaterThan(0.25);
		expect(await video.evaluate((element) => (element as HTMLVideoElement).error)).toBeNull();
	});

	test('switches from native to compatibility playback at runtime', async ({ page }) => {
		test.setTimeout(150_000);
		await page.goto('/play');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(path.join(media, 'read-native-h264.mp4'));
		await expect(page.locator('.mode-badge')).toHaveText('Native playback', { timeout: 90_000 });

		// Simulate a codec failure the capability check could not predict. The
		// player must fall back to the WASM pipeline instead of stopping.
		await page.locator('[data-testid=read-player] video').evaluate((video) => {
			video.dispatchEvent(new Event('error'));
		});
		await expect(page.locator('.mode-badge')).toHaveText('Compatibility playback', {
			timeout: 90_000
		});
		await expect(page.locator('.notice').first()).toContainText('Switched to compatibility playback');
		const player = page.locator('.compat-player');
		await expect(player.locator('.stage')).toHaveAttribute('data-buffering', 'false', {
			timeout: 60_000
		});
		await player.getByRole('button', { name: 'Play', exact: true }).click();
		await expect
			.poll(async () => Number(await player.locator('.stage').getAttribute('data-current-time')))
			.toBeGreaterThan(0.25);
	});

	test('plays an AVI/MPEG-4 file through the compatibility engine with seeking', async ({ page }) => {
		test.setTimeout(150_000);
		await page.goto('/play');
		await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'read-compat.avi'));
		await expect(page.locator('.mode-badge')).toHaveText('Compatibility playback', {
			timeout: 90_000
		});
		await expect(page.locator('[data-testid=read-player]')).toHaveAttribute('data-engine', 'compat');
		await expect(page.locator('.info-column')).toContainText('MPEG-4 part 2');
		await expect(page.locator('.info-column')).toContainText('MP3');
		await expect(page.locator('.notice.warn')).toHaveCount(0);

		const player = page.locator('.compat-player');
		const stage = player.locator('.stage');
		await expect(stage).toHaveAttribute('data-buffering', 'false', { timeout: 60_000 });
		await expect(player.locator('canvas')).toHaveAttribute('width', '160');
		await expect(player.locator('canvas')).toHaveAttribute('height', '120');

		await player.getByRole('button', { name: 'Play', exact: true }).click();
		await expect(stage).toHaveAttribute('data-playing', 'true');
		await expect
			.poll(async () => Number(await stage.getAttribute('data-current-time')))
			.toBeGreaterThan(0.25);

		await player.getByRole('button', { name: 'Pause', exact: true }).click();
		await expect(stage).toHaveAttribute('data-playing', 'false');
		const pausedAt = Number(await stage.getAttribute('data-current-time'));
		await page.waitForTimeout(350);
		expect(Number(await stage.getAttribute('data-current-time'))).toBeCloseTo(pausedAt, 1);

		// Seek while paused, verify the requested position, then resume.
		await player.locator('input.seek').evaluate((input: HTMLInputElement) => {
			input.value = '1.2';
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await expect
			.poll(async () => Number(await stage.getAttribute('data-current-time')))
			.toBeGreaterThan(1.15);
		await expect(stage).toHaveAttribute('data-buffering', 'false', { timeout: 30_000 });
		await player.getByRole('button', { name: 'Play', exact: true }).click();
		await expect
			.poll(async () => Number(await stage.getAttribute('data-current-time')))
			.toBeGreaterThan(1.4);
	});

	test('decodes 10-bit H.264 through the compatibility decoder', async ({ page }) => {
		test.setTimeout(150_000);
		await page.goto('/play');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(path.join(media, 'read-h264-10bit.mp4'));
		await expect(page.locator('.mode-badge')).toHaveText('Compatibility playback', {
			timeout: 90_000
		});
		await expect(page.locator('.notice.warn')).toContainText('8-bit SDR');
		await expect(page.locator('.info-column')).toContainText('High 10');

		const player = page.locator('.compat-player');
		await expect(player.locator('.stage')).toHaveAttribute('data-buffering', 'false', {
			timeout: 60_000
		});
		await player.getByRole('button', { name: 'Play', exact: true }).click();
		await expect
			.poll(async () => Number(await player.locator('.stage').getAttribute('data-current-time')))
			.toBeGreaterThan(0.3);
	});

	test('plays WMA and ALAC audio files with the custom controls', async ({ page }) => {
		test.setTimeout(150_000);
		await page.goto('/play');
		await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'read-audio.wma'));
		await expect(page.locator('.mode-badge')).toHaveText('Compatibility playback', {
			timeout: 90_000
		});
		const player = page.locator('.compat-player');
		await expect(player.locator('.audio-art')).toBeVisible();
		await expect(player.locator('canvas')).toHaveCount(0);
		await player.getByRole('button', { name: 'Play', exact: true }).click();
		await expect
			.poll(async () => Number(await player.locator('.stage').getAttribute('data-current-time')))
			.toBeGreaterThan(0.35);
		await player.getByRole('button', { name: 'Pause', exact: true }).click();

		// Opening another file replaces the current player.
		await page.locator('input[type=file]').first().setInputFiles(path.join(media, 'read-audio.m4a'));
		await expect(page.locator('.file-copy strong')).toHaveText('read-audio.m4a');
		await expect(page.locator('.mode-badge')).toHaveText('Compatibility playback', {
			timeout: 90_000
		});
		await expect(page.locator('.info-column')).toContainText('ALAC');
		const alacPlayer = page.locator('.compat-player');
		await expect(alacPlayer.locator('.stage')).toHaveAttribute('data-buffering', 'false', {
			timeout: 60_000
		});
		await alacPlayer.getByRole('button', { name: 'Play', exact: true }).click();
		await expect
			.poll(async () => Number(await alacPlayer.locator('.stage').getAttribute('data-current-time')))
			.toBeGreaterThan(0.3);
	});

	test('keeps video with unsupported audio and warns about missing sound', async ({ page }) => {
		test.setTimeout(150_000);
		await page.goto('/play');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(path.join(media, 'read-silent-video.mkv'));
		await expect(page.locator('.mode-badge')).toHaveText('Compatibility playback', {
			timeout: 90_000
		});
		await expect(page.locator('.notice.warn')).toContainText('WavPack');
		await expect(page.locator('.notice.warn')).toContainText('without sound');
		const player = page.locator('.compat-player');
		await expect(player.locator('.volume')).toHaveCount(0);
		await expect(player.locator('canvas')).toBeVisible();
	});

	test('reports an audio-only file whose codec is not supported', async ({ page }) => {
		await page.goto('/play');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(path.join(media, 'read-unsupported.wv'));
		await expect(page.locator('.error-alert')).toContainText('WavPack', { timeout: 90_000 });
		await expect(page.locator('.notice.warn')).toHaveCount(1);
		await expect(page.locator('[data-testid=read-player]')).toHaveCount(0);
		await expect(page.locator('.info-column')).toContainText('WavPack');
	});
});
