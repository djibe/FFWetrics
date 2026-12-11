<script lang="ts">
	import { ChevronLeft, ChevronRight, Pause, Play } from '@lucide/svelte';
	import { formatMetricValue } from '#lib/format';
	import type { FrameMetric, MetricKey } from '#lib/types';
	import { METRICS } from '#lib/metrics';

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

	let {
		sourceUrl,
		sourceName,
		encodedUrl,
		encodedName,
		accent = '#22d3ee',
		frame,
		time,
		fps,
		metrics,
		onseek
	}: Props = $props();

	let sourceVideo: HTMLVideoElement | null = $state(null);
	let encodedVideo: HTMLVideoElement | null = $state(null);
	let playing = $state(false);
	let duration = $state(0);

	const frameDuration = $derived(fps > 0 ? 1 / fps : 1 / 30);
	const activeDefinitions = $derived(METRICS.filter((metric) => metrics.includes(metric.key)));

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
		const video = sourceVideo;
		if (!video) return;
		const onMeta = () => {
			duration = video.duration || 0;
		};
		video.addEventListener('loadedmetadata', onMeta);
		return () => video.removeEventListener('loadedmetadata', onMeta);
	});
</script>

<div class="preview">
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

		<div class="scores">
			{#each activeDefinitions as metric (metric.key)}
				<span class="score" style={`--score-color: ${metric.color}`}>
					<span class="score-label">{metric.shortLabel}</span>
					<span class="score-value mono">
						{formatMetricValue(frame ? frame[metric.key] : null, metric.digits)}
					</span>
				</span>
			{/each}
		</div>
	</div>

	<div class="stage">
		<figure class="pane">
			<video bind:this={sourceVideo} src={sourceUrl} muted playsinline preload="metadata"></video>
			<figcaption>
				<span class="tag source">SOURCE</span>
				<span class="file" title={sourceName}>{sourceName}</span>
			</figcaption>
		</figure>
		<figure class="pane">
			<video bind:this={encodedVideo} src={encodedUrl} muted playsinline preload="metadata"></video>
			<figcaption>
				<span class="tag encoded" style={`--tag-color: ${accent}`}>ENCODED</span>
				<span class="file" title={encodedName}>{encodedName}</span>
			</figcaption>
		</figure>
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

	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		flex-wrap: wrap;
	}

	.transport {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.transport button {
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

	.transport button:hover {
		color: var(--text);
		border-color: var(--border-strong);
		background: var(--panel-3);
	}

	.transport .play {
		color: var(--accent);
		border-color: rgba(34, 211, 238, 0.3);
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
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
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
	}

	figcaption {
		position: absolute;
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
		color: #06070b;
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
