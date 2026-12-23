<script lang="ts">
	import {
		ChevronLeft,
		ChevronRight,
		Maximize2,
		Minimize2,
		Pause,
		Play,
		ZoomIn,
		ZoomOut
	} from '@lucide/svelte';
	import { tick } from 'svelte';
	import { formatMetricValue } from '#lib/format';
	import type { FrameMetric, MetricKey } from '#lib/types';
	import { METRICS } from '#lib/metrics';
	import {
		MAX_ZOOM,
		MIN_ZOOM,
		clampFocus,
		clampZoom,
		panBy,
		transformFor,
		zoomAt,
		type Point,
		type Size,
		type ZoomState
	} from '#lib/zoom';

	interface Props {
		sourceUrl: string;
		sourceName: string;
		encodedUrl: string;
		encodedName: string;
		accent?: string;
		frame: FrameMetric | null;
		time: number;
		fps: number;
		metrics: MetricKey[];
		onseek: (time: number) => void;
	}

	interface PaneView {
		video: Size;
		pane: Size;
		point: Point;
	}

	let {
		sourceUrl,
		sourceName,
		encodedUrl,
		encodedName,
		accent = 'var(--metric-vmaf)',
		frame,
		time,
		fps,
		metrics,
		onseek
	}: Props = $props();

	let previewRoot: HTMLDivElement | null = $state(null);
	let expandButton: HTMLButtonElement | null = $state(null);
	let stage: HTMLDivElement | null = $state(null);
	let sourcePane: HTMLElement | null = $state(null);
	let encodedPane: HTMLElement | null = $state(null);
	let sourceVideo: HTMLVideoElement | null = $state(null);
	let encodedVideo: HTMLVideoElement | null = $state(null);
	let playing = $state(false);
	let duration = $state(0);
	let expanded = $state(false);

	let paneWidth = $state(0);
	let paneHeight = $state(0);
	let sourceSize = $state<Size>({ width: 0, height: 0 });
	let encodedSize = $state<Size>({ width: 0, height: 0 });
	let zoom = $state(1);
	let focus = $state<Point>({ x: 0.5, y: 0.5 });

	const pointers = new Map<number, Point>();
	let dragPoint: Point | null = null;
	let pinchDistance = 0;

	const frameDuration = $derived(fps > 0 ? 1 / fps : 1 / 30);
	const activeDefinitions = $derived(METRICS.filter((metric) => metrics.includes(metric.key)));
	const paneSize = $derived<Size>({ width: paneWidth, height: paneHeight });
	const zoomLabel = $derived(`${Math.round(zoom * 100)}%`);
	const sourceStyle = $derived(transformStyle(sourceSize));
	const encodedStyle = $derived(transformStyle(encodedSize));

	function clamp(value: number, min: number, max: number): number {
		return Math.min(max, Math.max(min, value));
	}

	function transformStyle(video: Size): string {
		if (paneWidth <= 0 || paneHeight <= 0) return '';
		const transform = transformFor({ scale: zoom, focus }, video, paneSize);
		return `transform: translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale});`;
	}

	function applyState(state: ZoomState) {
		zoom = state.scale;
		focus = state.focus;
	}

	function resetZoom() {
		zoom = MIN_ZOOM;
		focus = { x: 0.5, y: 0.5 };
	}

	function focusableElements(): HTMLElement[] {
		if (!previewRoot) return [];
		const selector =
			'button:not(:disabled), input:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';
		return [...previewRoot.querySelectorAll<HTMLElement>(selector)].filter(
			(element) => element.getClientRects().length > 0
		);
	}

	function openExpanded() {
		expanded = true;
	}

	async function closeExpanded() {
		if (!expanded) return;
		expanded = false;
		await tick();
		expandButton?.focus();
	}

	function toggleExpanded() {
		if (expanded) void closeExpanded();
		else openExpanded();
	}

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) void closeExpanded();
	}

	function handleExpandedKey(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			void closeExpanded();
			return;
		}
		if (event.key !== 'Tab') return;

		const items = focusableElements();
		if (items.length === 0) return;
		const first = items[0];
		const last = items[items.length - 1];
		const active = document.activeElement as HTMLElement | null;

		if (event.shiftKey && (active === first || !previewRoot?.contains(active))) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && active === last) {
			event.preventDefault();
			first.focus();
		}
	}

	function zoomTo(next: number, view: PaneView | null) {
		const bounded = clampZoom(next);
		if (view) {
			applyState(zoomAt({ scale: zoom, focus }, view.video, view.pane, view.point, bounded));
			return;
		}
		applyState(clampFocus({ scale: bounded, focus }, sourceSize, paneSize));
	}

	function zoomBy(factor: number) {
		const rect = sourcePane?.getBoundingClientRect();
		const view = rect
			? {
					video: sourceSize,
					pane: { width: rect.width, height: rect.height },
					point: { x: rect.width / 2, y: rect.height / 2 }
				}
			: null;
		zoomTo(zoom * factor, view);
	}

	function paneViewAt(clientX: number, clientY: number): PaneView | null {
		const sourceRect = sourcePane?.getBoundingClientRect();
		const encodedRect = encodedPane?.getBoundingClientRect();
		const inEncoded = encodedRect
			? clientX >= encodedRect.left &&
				clientX <= encodedRect.right &&
				clientY >= encodedRect.top &&
				clientY <= encodedRect.bottom
			: false;
		const rect = inEncoded ? encodedRect : sourceRect;
		if (!rect) return null;

		return {
			video: inEncoded ? encodedSize : sourceSize,
			pane: { width: rect.width, height: rect.height },
			point: {
				x: clamp(clientX - rect.left, 0, rect.width),
				y: clamp(clientY - rect.top, 0, rect.height)
			}
		};
	}

	function pointerDistance(): number {
		const [a, b] = [...pointers.values()];
		if (!a || !b) return 0;
		return Math.hypot(a.x - b.x, a.y - b.y);
	}

	function handlePointerDown(event: PointerEvent) {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		const point = { x: event.clientX, y: event.clientY };
		pointers.set(event.pointerId, point);
		stage?.setPointerCapture(event.pointerId);

		if (pointers.size === 1) {
			dragPoint = point;
		} else if (pointers.size === 2) {
			dragPoint = null;
			pinchDistance = pointerDistance();
		}
	}

	function handlePointerMove(event: PointerEvent) {
		if (!pointers.has(event.pointerId)) return;
		const point = { x: event.clientX, y: event.clientY };
		pointers.set(event.pointerId, point);

		if (pointers.size >= 2) {
			const distance = pointerDistance();
			const [a, b] = [...pointers.values()];
			const view = a && b ? paneViewAt((a.x + b.x) / 2, (a.y + b.y) / 2) : null;
			if (view && pinchDistance > 0) {
				zoomTo(zoom * (distance / pinchDistance), view);
			}
			pinchDistance = distance;
			return;
		}

		if (zoom <= MIN_ZOOM || !dragPoint) {
			dragPoint = point;
			return;
		}

		const view = paneViewAt(point.x, point.y);
		if (view) {
			applyState(
				panBy(
					{ scale: zoom, focus },
					view.video,
					view.pane,
					point.x - dragPoint.x,
					point.y - dragPoint.y
				)
			);
		}
		dragPoint = point;
	}

	function handlePointerUp(event: PointerEvent) {
		pointers.delete(event.pointerId);
		if (stage?.hasPointerCapture(event.pointerId)) {
			stage.releasePointerCapture(event.pointerId);
		}
		const [remaining] = [...pointers.values()];
		dragPoint = remaining ?? null;
		pinchDistance = 0;
	}

	function handleDoubleClick(event: MouseEvent) {
		event.preventDefault();
		resetZoom();
	}

	function panByKey(dx: number, dy: number) {
		const rect = sourcePane?.getBoundingClientRect();
		if (!rect || zoom <= MIN_ZOOM) return;
		applyState(
			panBy(
				{ scale: zoom, focus },
				sourceSize,
				{ width: rect.width, height: rect.height },
				dx,
				dy
			)
		);
	}

	function handleKeyDown(event: KeyboardEvent) {
		switch (event.key) {
			case '+':
			case '=':
				event.preventDefault();
				zoomBy(1.25);
				break;
			case '-':
			case '_':
				event.preventDefault();
				zoomBy(0.8);
				break;
			case '0':
				event.preventDefault();
				resetZoom();
				break;
			case 'ArrowLeft':
				event.preventDefault();
				panByKey(24, 0);
				break;
			case 'ArrowRight':
				event.preventDefault();
				panByKey(-24, 0);
				break;
			case 'ArrowUp':
				event.preventDefault();
				panByKey(0, 24);
				break;
			case 'ArrowDown':
				event.preventDefault();
				panByKey(0, -24);
				break;
		}
	}

	function handleSourceMetadata(event: Event & { currentTarget: HTMLVideoElement }) {
		const video = event.currentTarget;
		sourceSize = { width: video.videoWidth, height: video.videoHeight };
		duration = video.duration || 0;
	}

	function handleEncodedMetadata(event: Event & { currentTarget: HTMLVideoElement }) {
		const video = event.currentTarget;
		encodedSize = { width: video.videoWidth, height: video.videoHeight };
	}

	function seekAll(next: number, play = false) {
		const clamped = Math.max(0, Math.min(duration || next, next));
		for (const video of [sourceVideo, encodedVideo]) {
			if (!video) continue;
			try {
				video.currentTime = clamped;
			} catch {
				// ignore seek failures for non-seekable sources
			}
			if (play) {
				void video.play().catch(() => {
					playing = false;
				});
			}
		}
	}

	function togglePlay() {
		if (playing) {
			sourceVideo?.pause();
			encodedVideo?.pause();
			playing = false;
			return;
		}
		seekAll(time, true);
		playing = true;
	}

	function stepFrames(delta: number) {
		playing = false;
		sourceVideo?.pause();
		encodedVideo?.pause();
		onseek(Math.max(0, time + delta * frameDuration));
	}

	$effect(() => {
		const target = time;
		if (!Number.isFinite(target)) return;
		seekAll(target);
	});

	$effect(() => {
		// Fit the comparison view again whenever a different pair of files is shown.
		void sourceUrl;
		void encodedUrl;
		resetZoom();
	});

	$effect(() => {
		const element = stage;
		if (!element) return;

		const handleWheel = (event: WheelEvent) => {
			event.preventDefault();
			const view = paneViewAt(event.clientX, event.clientY);
			if (!view) return;
			const delta =
				event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
			zoomTo(zoom * Math.exp(-delta * 0.0015), view);
		};

		element.addEventListener('wheel', handleWheel, { passive: false });
		return () => element.removeEventListener('wheel', handleWheel);
	});

	$effect(() => {
		if (!expanded) return;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		window.addEventListener('keydown', handleExpandedKey);
		stage?.focus();
		return () => {
			document.body.style.overflow = previousOverflow;
			window.removeEventListener('keydown', handleExpandedKey);
		};
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class={['preview', { expanded }]}
	bind:this={previewRoot}
	role={expanded ? 'dialog' : undefined}
	aria-modal={expanded ? 'true' : undefined}
	aria-label={expanded ? 'Full-width frame comparison' : undefined}
	data-expanded={expanded}
	onclick={handleBackdropClick}
>
	<div class="toolbar">
		<div class="transport">
			<button type="button" onclick={() => stepFrames(-1)} title="Previous frame" aria-label="Previous frame">
				<ChevronLeft size={16} />
			</button>
			<button type="button" class="play" onclick={togglePlay} title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}>
				{#if playing}<Pause size={15} /><span>Pause</span>{:else}<Play size={15} /><span>Play</span>{/if}
			</button>
			<button type="button" onclick={() => stepFrames(1)} title="Next frame" aria-label="Next frame">
				<ChevronRight size={16} />
			</button>
			<span class="timestamp mono">{time.toFixed(2)}s</span>
			<span class="frame-no mono">frame {frame ? frame.i : 0}</span>
		</div>

		<div class="toolbar-right">
			<div class="scores">
				{#each activeDefinitions as metric (metric.key)}
					<span class="score" style={`--score-color: ${metric.color}`} title={metric.description}>
						<span class="score-label">{metric.shortLabel}</span>
						<span class="score-value mono">
							{formatMetricValue(frame ? frame[metric.key] : null, metric.digits)}
						</span>
					</span>
				{/each}
			</div>
			<button
				bind:this={expandButton}
				type="button"
				class="expand"
				onclick={toggleExpanded}
				title={expanded ? 'Close full-width comparison' : 'Open full-width comparison'}
				aria-label={expanded ? 'Close full-width comparison' : 'Open full-width comparison'}
				aria-pressed={expanded}
			>
				{#if expanded}<Minimize2 size={15} />{:else}<Maximize2 size={15} />{/if}
			</button>
		</div>
	</div>

	<!-- The stage is a custom pan/zoom surface: it owns pointer gestures and arrow keys. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class={['stage', { zoomed: zoom > MIN_ZOOM }]}
		bind:this={stage}
		role="application"
		aria-label="Frame comparison preview"
		aria-describedby="frame-zoom-hint"
		tabindex="0"
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={handlePointerUp}
		onpointercancel={handlePointerUp}
		ondblclick={handleDoubleClick}
		onkeydown={handleKeyDown}
		data-zoom={zoom.toFixed(2)}
		data-focus-x={focus.x.toFixed(4)}
		data-focus-y={focus.y.toFixed(4)}
	>
		<figure class="pane" bind:this={sourcePane} bind:clientWidth={paneWidth} bind:clientHeight={paneHeight}>
			<video
				bind:this={sourceVideo}
				src={sourceUrl}
				style={sourceStyle}
				muted
				playsinline
				preload="metadata"
				onloadedmetadata={handleSourceMetadata}
			></video>
			<figcaption>
				<span class="tag source">SOURCE</span>
				<span class="file" title={sourceName}>{sourceName}</span>
			</figcaption>
		</figure>
		<figure class="pane" bind:this={encodedPane}>
			<video
				bind:this={encodedVideo}
				src={encodedUrl}
				style={encodedStyle}
				muted
				playsinline
				preload="metadata"
				onloadedmetadata={handleEncodedMetadata}
			></video>
			<figcaption>
				<span class="tag encoded" style={`--tag-color: ${accent}`}>ENCODED</span>
				<span class="file" title={encodedName}>{encodedName}</span>
			</figcaption>
		</figure>
	</div>

	<div class="stage-foot">
		<p class="zoom-hint" id="frame-zoom-hint">
			Scroll to zoom · drag to pan · double-click to reset
		</p>
		<div class="zoom-controls">
			<button
				type="button"
				onclick={() => zoomBy(1 / 1.5)}
				disabled={zoom <= MIN_ZOOM}
				title="Zoom out"
				aria-label="Zoom out"
			>
				<ZoomOut size={15} />
			</button>
			<button
				type="button"
				class="zoom-level mono"
				onclick={resetZoom}
				disabled={zoom <= MIN_ZOOM}
				title="Reset zoom"
				aria-label={`Reset zoom (${zoomLabel})`}
			>
				{zoomLabel}
			</button>
			<button
				type="button"
				onclick={() => zoomBy(1.5)}
				disabled={zoom >= MAX_ZOOM}
				title="Zoom in"
				aria-label="Zoom in"
			>
				<ZoomIn size={15} />
			</button>
		</div>
	</div>

	<div class="scrub">
		<input
			type="range"
			min="0"
			max={duration || 1}
			step="0.01"
			value={time}
			aria-label="Seek frame preview"
			oninput={(event) => {
				playing = false;
				sourceVideo?.pause();
				encodedVideo?.pause();
				onseek(Number(event.currentTarget.value));
			}}
		/>
	</div>
</div>

<style>
	.preview {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.preview.expanded {
		position: fixed;
		inset: 0;
		z-index: 80;
		box-sizing: border-box;
		padding: clamp(12px, 2.5vw, 24px);
		overflow: auto;
		background: color-mix(in srgb, var(--bg) 88%, transparent);
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
	}

	.preview.expanded .stage {
		gap: 12px;
	}

	.preview.expanded .pane video {
		max-height: calc(100vh - 210px);
	}

	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		flex-wrap: wrap;
	}

	.toolbar-right {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.transport {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.transport button,
	.toolbar-right .expand,
	.zoom-controls button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 28px;
		min-width: 28px;
		padding: 0 7px;
		border-radius: 7px;
		border: 1px solid var(--border);
		background: var(--panel-2);
		color: var(--text-muted);
		transition:
			color 120ms ease,
			border-color 120ms ease,
			background 120ms ease;
	}

	.transport button:hover:not(:disabled),
	.toolbar-right .expand:hover:not(:disabled),
	.zoom-controls button:hover:not(:disabled) {
		color: var(--text);
		border-color: var(--border-strong);
		background: var(--panel-3);
	}

	.transport button:disabled,
	.toolbar-right .expand:disabled,
	.zoom-controls button:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.transport .play {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 30%, transparent);
		background: var(--accent-soft);
		padding: 0 10px;
		font-size: 0.72rem;
		font-weight: 560;
	}

	.timestamp {
		margin-left: 4px;
		font-size: 0.72rem;
		color: var(--text-muted);
	}

	.frame-no {
		font-size: 0.68rem;
		color: var(--text-dim);
	}

	.scores {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	.score {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		padding: 4px 9px;
		border-radius: 999px;
		background: var(--panel-2);
		border: 1px solid var(--border);
	}

	.score-label {
		font-size: 0.62rem;
		letter-spacing: 0.05em;
		color: var(--text-dim);
	}

	.score-value {
		font-size: 0.8rem;
		font-weight: 620;
		color: var(--score-color);
	}

	.stage {
		position: relative;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
		touch-action: none;
		user-select: none;
		outline: none;
	}

	.stage:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 3px;
		border-radius: var(--radius-sm);
	}

	.stage.zoomed {
		cursor: grab;
	}

	.stage.zoomed:active {
		cursor: grabbing;
	}

	.pane {
		position: relative;
		margin: 0;
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: #000;
		border: 1px solid var(--border);
	}

	video {
		display: block;
		width: 100%;
		aspect-ratio: 16 / 9;
		object-fit: contain;
		background: #000;
		transform-origin: 0 0;
		will-change: transform;
		pointer-events: none;
	}

	figcaption {
		position: absolute;
		z-index: 2;
		left: 8px;
		right: 8px;
		bottom: 8px;
		display: flex;
		align-items: center;
		gap: 6px;
		pointer-events: none;
	}

	.tag {
		flex: none;
		font-size: 0.56rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		padding: 2px 6px;
		border-radius: 4px;
		backdrop-filter: blur(6px);
	}

	.tag.source {
		color: #0a0b0f;
		background: rgba(232, 235, 244, 0.85);
	}

	.tag.encoded {
		color: var(--on-accent);
		background: var(--tag-color);
	}

	.file {
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: 0.65rem;
		padding: 2px 6px;
		border-radius: 4px;
		color: var(--text);
		background: rgba(6, 7, 11, 0.65);
		backdrop-filter: blur(6px);
	}

	.stage-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}

	.zoom-hint {
		margin: 0;
		font-size: 0.68rem;
		color: var(--text-dim);
	}

	.zoom-controls {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.zoom-controls .zoom-level {
		min-width: 52px;
		font-size: 0.7rem;
		color: var(--text);
	}

	.scrub input {
		width: 100%;
		-webkit-appearance: none;
		appearance: none;
		height: 4px;
		border-radius: 999px;
		background: var(--panel-3);
		outline: none;
	}

	.scrub input::-webkit-slider-thumb {
		-webkit-appearance: none;
		appearance: none;
		width: 13px;
		height: 13px;
		border-radius: 50%;
		background: var(--accent);
		border: 2px solid var(--panel);
		cursor: grab;
	}

	.scrub input::-moz-range-thumb {
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: var(--accent);
		border: 2px solid var(--panel);
		cursor: grab;
	}
</style>
