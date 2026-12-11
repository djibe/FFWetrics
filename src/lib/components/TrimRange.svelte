<script lang="ts">
	import { Film, RotateCcw } from '@lucide/svelte';
	import { formatDuration, formatSeconds } from '#lib/format';

	type Handle = 'start' | 'end';

	interface Props {
		duration: number;
		start: number;
		end: number;
		sourceUrl?: string;
		disabled?: boolean;
		onchange: (start: number, end: number) => void;
		onreset: () => void;
	}

	let {
		duration,
		start,
		end,
		sourceUrl = '',
		disabled = false,
		onchange,
		onreset
	}: Props = $props();

	/** Must match the .frame-pop width in the styles below. */
	const PREVIEW_WIDTH = 132;
	const THUMB_SIZE = 14;
	/** Seeking exactly to the last frame can leave the decoder without a picture. */
	const END_EPSILON = 0.05;

	const max = $derived(Math.max(duration, 0.001));
	const startPct = $derived((start / max) * 100);
	const endPct = $derived((end / max) * 100);
	const hasRange = $derived(duration > 0);

	let previewVideo = $state<HTMLVideoElement | null>(null);
	let active = $state<Handle>('start');
	let visible = $state(false);
	let pointerDragging = $state(false);
	let previewError = $state(false);
	let previewReady = $state(false);
	let rangeWidth = $state(0);

	let previewTarget = 0;
	let seekFrame = 0;

	const activeTime = $derived(active === 'start' ? start : end);
	const activePct = $derived(active === 'start' ? startPct : endPct);

	const previewCenter = $derived.by(() => {
		const width = Math.max(rangeWidth, PREVIEW_WIDTH + THUMB_SIZE);
		const ratio = Math.min(1, Math.max(0, activePct / 100));
		return THUMB_SIZE / 2 + ratio * (width - THUMB_SIZE);
	});

	const previewLeft = $derived.by(() => {
		const width = Math.max(rangeWidth, PREVIEW_WIDTH + THUMB_SIZE);
		const half = PREVIEW_WIDTH / 2;
		return Math.min(width - half, Math.max(half, previewCenter));
	});

	const previewCaret = $derived.by(() => {
		const offset = previewCenter - (previewLeft - PREVIEW_WIDTH / 2);
		return Math.min(PREVIEW_WIDTH - 10, Math.max(10, offset));
	});

	function clamp(value: number, low: number, high: number): number {
		return Math.min(high, Math.max(low, value));
	}

	function setStart(value: number) {
		const next = clamp(value, 0, Math.max(0, end - 0.1));
		onchange(next, end);
	}

	function setEnd(value: number) {
		const next = clamp(value, Math.min(start + 0.1, max), max);
		onchange(start, next);
	}

	function parseInput(value: string, fallback: number): number {
		const num = Number.parseFloat(value);
		return Number.isFinite(num) ? num : fallback;
	}

	function previewTime(handle: Handle): number {
		return handle === 'start' ? start : end;
	}

	function seekPreview(): void {
		const video = previewVideo;
		if (!video || previewError || video.readyState < 1) return;

		const limit =
			Number.isFinite(video.duration) && video.duration > 0
				? Math.max(0, video.duration - END_EPSILON)
				: Math.max(0, duration - END_EPSILON);
		const target = clamp(previewTarget, 0, limit);
		if (Math.abs(video.currentTime - target) < 0.004) return;

		try {
			video.currentTime = target;
		} catch {
			// Non-seekable or undecodable sources fall back to the placeholder.
		}
	}

	function queueSeek(time: number): void {
		previewTarget = time;
		if (seekFrame) return;
		seekFrame = requestAnimationFrame(() => {
			seekFrame = 0;
			seekPreview();
		});
	}

	function showPreview(handle: Handle): void {
		if (disabled || !sourceUrl || !hasRange) return;
		active = handle;
		visible = true;
		queueSeek(previewTime(handle));
	}

	function hidePreview(): void {
		visible = false;
	}

	function handlePointerDown(handle: Handle): void {
		pointerDragging = true;
		showPreview(handle);
	}

	function handleBlur(): void {
		if (!pointerDragging) hidePreview();
	}

	function handleKeyDown(event: KeyboardEvent, handle: Handle): void {
		if (event.key === 'Tab') return;
		showPreview(handle);
	}

	function handlePreviewMetadata(event: Event & { currentTarget: HTMLVideoElement }): void {
		previewError = false;
		previewReady = event.currentTarget.readyState >= 2;
		queueSeek(previewTime(active));
	}

	function handlePreviewFrame(): void {
		if (!previewError) previewReady = true;
	}

	function handlePreviewError(): void {
		previewError = true;
		previewReady = false;
	}

	// Releasing the pointer anywhere ends the drag, even outside the slider.
	$effect(() => {
		if (!pointerDragging) return;
		const stop = () => {
			pointerDragging = false;
			hidePreview();
		};
		window.addEventListener('pointerup', stop);
		window.addEventListener('pointercancel', stop);
		return () => {
			window.removeEventListener('pointerup', stop);
			window.removeEventListener('pointercancel', stop);
		};
	});

	// Follow the handle while it moves.
	$effect(() => {
		if (!visible) return;
		queueSeek(activeTime);
	});

	// A new source invalidates the current frame.
	$effect(() => {
		void sourceUrl;
		previewError = false;
		previewReady = false;
		visible = false;
		pointerDragging = false;
	});

	// Running an analysis disables the sliders; keep the popover out of the way.
	$effect(() => {
		if (disabled) {
			visible = false;
			pointerDragging = false;
		}
	});

	$effect(() => {
		return () => {
			if (seekFrame) cancelAnimationFrame(seekFrame);
		};
	});
</script>

<div class="trim" class:disabled>
	<div class="head">
		<span class="title">Comparison range</span>
		<button type="button" class="reset" onclick={onreset} {disabled} title="Use the full video">
			<RotateCcw size={12} />
			Full video
		</button>
	</div>

	<div class="timeline" aria-hidden="true">
		<div class="track"></div>
		<div class="band" style={`left: ${startPct}%; right: ${100 - endPct}%`}></div>
		<div class="handle start" style={`left: ${startPct}%`}></div>
		<div class="handle end" style={`left: ${endPct}%`}></div>
	</div>

	<div class="sliders">
		<div class="field">
			<label for="trim-start">Start</label>
			<input
				id="trim-start"
				type="number"
				min="0"
				max={max}
				step="0.1"
				value={start.toFixed(2)}
				{disabled}
				oninput={(event) => setStart(parseInput(event.currentTarget.value, start))}
			/>
			<span class="unit">s</span>
		</div>
		<div class="field">
			<label for="trim-end">End</label>
			<input
				id="trim-end"
				type="number"
				min="0"
				max={max}
				step="0.1"
				value={end.toFixed(2)}
				{disabled}
				oninput={(event) => setEnd(parseInput(event.currentTarget.value, end))}
			/>
			<span class="unit">s</span>
		</div>
	</div>

	<div class="ranges" bind:clientWidth={rangeWidth}>
		{#if sourceUrl && hasRange}
			<div
				class="frame-pop"
				class:visible
				class:end={active === 'end'}
				style={`left: ${previewLeft}px`}
				aria-hidden="true"
			>
				<div class="frame-pop-media">
					<video
						bind:this={previewVideo}
						src={sourceUrl}
						muted
						playsinline
						preload="metadata"
						tabindex="-1"
						onloadedmetadata={handlePreviewMetadata}
						onloadeddata={handlePreviewFrame}
						onseeked={handlePreviewFrame}
						onerror={handlePreviewError}
					></video>
					{#if previewError}
						<span class="frame-pop-overlay"><Film size={14} /> No preview</span>
					{:else if !previewReady}
						<span class="frame-pop-overlay">Loading frame…</span>
					{/if}
				</div>
				<span class="frame-pop-caption">
					<span class="frame-pop-badge">{active === 'start' ? 'START' : 'END'}</span>
					<span class="mono">{formatSeconds(activeTime)}</span>
				</span>
				<span class="frame-pop-caret" style={`left: ${previewCaret}px`}></span>
			</div>
		{/if}
		<input
			type="range"
			min="0"
			max={max}
			step="0.05"
			value={start}
			{disabled}
			aria-label="Start time"
			onpointerdown={() => handlePointerDown('start')}
			onfocus={() => showPreview('start')}
			onblur={handleBlur}
			onkeydown={(event) => handleKeyDown(event, 'start')}
			oninput={(event) => setStart(Number(event.currentTarget.value))}
		/>
		<input
			type="range"
			min="0"
			max={max}
			step="0.05"
			value={end}
			{disabled}
			aria-label="End time"
			onpointerdown={() => handlePointerDown('end')}
			onfocus={() => showPreview('end')}
			onblur={handleBlur}
			onkeydown={(event) => handleKeyDown(event, 'end')}
			oninput={(event) => setEnd(Number(event.currentTarget.value))}
		/>
	</div>

	<div class="footer">
		<span class="mono"
			>{hasRange
				? `${formatDuration(Math.max(start, 1e-6), true)} → ${formatDuration(end, true)}`
				: '— → —'}</span
		>
		<span class="duration">{hasRange ? `${(end - start).toFixed(1)}s selected` : 'No source'}</span>
	</div>
</div>

<style>
	.trim {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.trim.disabled {
		opacity: 0.55;
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.title {
		font-size: 0.74rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		color: var(--text-muted);
		text-transform: uppercase;
	}

	.reset {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 8px;
		font-size: 0.68rem;
		color: var(--text-muted);
		background: transparent;
		border: 1px solid var(--border);
		border-radius: 999px;
		transition:
			color 120ms ease,
			border-color 120ms ease;
	}

	.reset:hover:not(:disabled) {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 40%, transparent);
	}

	.timeline {
		position: relative;
		height: 18px;
	}

	.track {
		position: absolute;
		inset: 7px 0;
		border-radius: 999px;
		background: repeating-linear-gradient(
			90deg,
			var(--panel-3) 0 10px,
			var(--panel) 10px 12px
		);
		border: 1px solid var(--border);
	}

	.band {
		position: absolute;
		top: 7px;
		height: 4px;
		background: linear-gradient(
			90deg,
			color-mix(in srgb, var(--accent) 85%, transparent),
			color-mix(in srgb, var(--violet) 85%, transparent)
		);
	}

	.handle {
		position: absolute;
		top: 50%;
		width: 12px;
		height: 12px;
		transform: translate(-50%, -50%) rotate(45deg);
		background: var(--panel-3);
		border: 2px solid var(--accent);
		border-radius: 2px;
		pointer-events: none;
	}

	.handle.end {
		border-color: var(--violet);
	}

	.sliders {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}

	.field {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 6px 8px;
		background: var(--panel-2);
		border: 1px solid var(--border);
		border-radius: 8px;
	}

	.field label {
		font-size: 0.66rem;
		color: var(--text-dim);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.field input {
		width: 100%;
		min-width: 0;
		padding: 0;
		background: transparent;
		border: none;
		outline: none;
		font-size: 0.78rem;
		font-variant-numeric: tabular-nums;
		color: var(--text);
		text-align: right;
	}

	.unit {
		font-size: 0.68rem;
		color: var(--text-dim);
	}

	.ranges {
		position: relative;
		height: 14px;
	}

	.frame-pop {
		position: absolute;
		z-index: 5;
		bottom: calc(100% + 10px);
		width: 132px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 4px;
		background: var(--panel);
		border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
		border-radius: var(--radius-sm);
		box-shadow: var(--shadow-panel);
		pointer-events: none;
		opacity: 0;
		transform: translate(-50%, 4px);
		transition:
			opacity 120ms ease,
			transform 120ms ease;
	}

	.frame-pop.visible {
		opacity: 1;
		transform: translate(-50%, 0);
	}

	.frame-pop.end {
		border-color: color-mix(in srgb, var(--violet) 45%, var(--border));
	}

	.frame-pop-media {
		position: relative;
		overflow: hidden;
		aspect-ratio: 16 / 9;
		border-radius: calc(var(--radius-sm) - 4px);
		background: var(--bg);
	}

	.frame-pop-media video {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.frame-pop-overlay {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
		padding: 4px;
		font-size: 0.6rem;
		color: var(--text-dim);
		text-align: center;
		background: var(--panel-2);
	}

	.frame-pop-caption {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		padding: 0 2px 1px;
		font-size: 0.62rem;
		color: var(--text-muted);
	}

	.frame-pop-badge {
		font-size: 0.52rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		padding: 1px 4px;
		border-radius: 3px;
		color: var(--on-accent);
		background: var(--accent);
	}

	.frame-pop.end .frame-pop-badge {
		background: var(--violet);
	}

	.frame-pop-caret {
		position: absolute;
		bottom: -5px;
		width: 8px;
		height: 8px;
		background: var(--panel);
		border-right: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
		border-bottom: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
		transform: translateX(-50%) rotate(45deg);
	}

	.frame-pop.end .frame-pop-caret {
		border-color: color-mix(in srgb, var(--violet) 45%, var(--border));
	}

	.ranges input {
		position: absolute;
		inset: 0;
		width: 100%;
		margin: 0;
		background: transparent;
		pointer-events: none;
		-webkit-appearance: none;
		appearance: none;
	}

	.ranges input::-webkit-slider-thumb {
		pointer-events: auto;
		-webkit-appearance: none;
		appearance: none;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: var(--panel-3);
		border: 2px solid var(--accent);
		cursor: grab;
		transition: transform 100ms ease;
	}

	.ranges input:last-of-type::-webkit-slider-thumb {
		border-color: var(--violet);
	}

	.ranges input::-webkit-slider-thumb:active {
		transform: scale(1.15);
		cursor: grabbing;
	}

	.ranges input::-moz-range-thumb {
		pointer-events: auto;
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--panel-3);
		border: 2px solid var(--accent);
		cursor: grab;
	}

	.ranges input:disabled::-webkit-slider-thumb {
		cursor: not-allowed;
	}

	.footer {
		display: flex;
		justify-content: space-between;
		font-size: 0.68rem;
		color: var(--text-muted);
	}

	.duration {
		color: var(--text-dim);
	}
</style>
