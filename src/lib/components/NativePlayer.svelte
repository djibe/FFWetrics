<script lang="ts">
	import { LoaderCircle, Music2 } from '@lucide/svelte';
	import { displaySize, formatClock } from '#lib/read/format';
	import { probeDuration } from '#lib/read/plan';
	import type { PlaybackPlan, ReadProbe } from '#lib/read/types';

	interface Props {
		url: string;
		plan: PlaybackPlan;
		probe: ReadProbe;
		initialTime?: number;
		onfail: (info: { time: number; message: string }) => void;
	}

	let { url, plan, probe, initialTime = 0, onfail }: Props = $props();

	const hasVideo = $derived(plan.video !== null);
	const duration = $derived(probeDuration(probe, plan.video, plan.audio));
	const aspect = $derived(
		plan.video
			? displaySize(
					plan.video.width,
					plan.video.height,
					plan.video.sampleAspectRatio,
					plan.video.rotation
				)
			: { width: 16, height: 9 }
	);

	let mediaEl: HTMLVideoElement | HTMLAudioElement | null = $state(null);
	let ready = $state(false);
	let failed = false;

	const viewportStyle = $derived(
		hasVideo
			? `aspect-ratio: ${Math.max(1, aspect.width)} / ${Math.max(1, aspect.height)};`
			: undefined
	);

	function handleMetadata(): void {
		ready = true;
		const element = mediaEl;
		if (!element) return;
		if (initialTime > 0 && Number.isFinite(initialTime)) {
			const target = duration > 0 ? Math.min(initialTime, Math.max(0, duration - 0.05)) : initialTime;
			try {
				element.currentTime = target;
			} catch {
				// Some streams are not seekable until they start playing.
			}
		}
	}

	function handleError(): void {
		if (failed) return;
		failed = true;
		const element = mediaEl;
		const code = element?.error?.code ?? 0;
		const detail = element?.error?.message ? `: ${element.error.message}` : '';
		onfail({
			time: element?.currentTime ?? initialTime,
			message: `The browser could not play this file natively (error ${code || 'unknown'}${detail}).`
		});
	}
</script>

{#if hasVideo}
	<div class="native-player" style={viewportStyle}>
		<video
			bind:this={mediaEl}
			src={url}
			controls
			playsinline
			preload="metadata"
			muted={plan.audioIndex === null}
			aria-label="Native video player"
			onloadedmetadata={handleMetadata}
			onerror={handleError}
		></video>
		{#if !ready}
			<div class="opening" role="status">
				<LoaderCircle class="spin" size={18} strokeWidth={2} />
				Opening native player…
			</div>
		{/if}
	</div>
{:else}
	<div class="native-audio">
		<div class="audio-art">
			<span class="audio-icon"><Music2 size={34} strokeWidth={1.6} /></span>
			<span class="audio-name">{plan.audio?.title || 'Audio file'}</span>
			<span class="audio-hint">
				{formatClock(duration)} · native audio playback
			</span>
		</div>
		<audio
			bind:this={mediaEl}
			src={url}
			controls
			preload="metadata"
			aria-label="Native audio player"
			onloadedmetadata={handleMetadata}
			onerror={handleError}
		></audio>
	</div>
{/if}

<style>
	.native-player {
		position: relative;
		width: 100%;
		max-height: 68vh;
		display: flex;
		align-items: center;
		justify-content: center;
		background: #000;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	.native-player video {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
		background: #000;
	}

	.opening {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 9px;
		font-size: 0.8rem;
		font-weight: 560;
		color: var(--text);
		background: color-mix(in srgb, #000 58%, transparent);
		pointer-events: none;
	}

	:global(.spin) {
		animation: spin 900ms linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.native-audio {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--panel);
		overflow: hidden;
	}

	.audio-art {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 7px;
		padding: 36px 24px 28px;
		text-align: center;
		background:
			radial-gradient(circle at 30% 25%, var(--accent-soft), transparent 55%),
			radial-gradient(circle at 72% 75%, var(--violet-soft), transparent 55%), var(--panel-2);
	}

	.audio-icon {
		display: grid;
		place-items: center;
		width: 78px;
		height: 78px;
		margin-bottom: 6px;
		border-radius: 24px;
		color: var(--accent);
		background: var(--accent-soft);
		border: 1px solid color-mix(in srgb, var(--accent) 28%, transparent);
	}

	.audio-name {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 1rem;
		font-weight: 640;
	}

	.audio-hint {
		font-size: 0.72rem;
		color: var(--text-dim);
	}

	.native-audio audio {
		display: block;
		width: 100%;
		padding: 8px 10px;
		background: var(--panel);
	}
</style>
