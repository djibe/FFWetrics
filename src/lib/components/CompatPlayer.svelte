<script lang="ts">
	import { onMount } from 'svelte';
	import {
		LoaderCircle,
		Maximize2,
		Minimize2,
		Music2,
		Pause,
		Play,
		SkipBack,
		SkipForward,
		Volume2,
		VolumeX
	} from '@lucide/svelte';
	import { readEngine, type ReadPlaybackEvent } from '#lib/read/readEngine';
	import { clampTime, displaySize, formatClock } from '#lib/read/format';
	import { probeDuration } from '#lib/read/plan';
	import type { PlaybackPlan, ReadProbe } from '#lib/read/types';
	import { YuvRenderer } from '#lib/read/yuvRenderer';

	interface Props {
		file: File;
		plan: PlaybackPlan;
		probe: ReadProbe;
		initialTime?: number;
		onfail: (message: string) => void;
	}

	let { file, plan, probe, initialTime = 0, onfail }: Props = $props();

	const SAMPLE_RATE = 48000;
	const AUDIO_CHUNK_FRAMES = 4096;
	const CHUNK_SECONDS = AUDIO_CHUNK_FRAMES / SAMPLE_RATE;
	const AUDIO_TARGET_SECONDS = 1.4;
	const AUDIO_PREBUFFER_SECONDS = 0.25;
	const AUDIO_SCHEDULE_AHEAD_SECONDS = 1.1;
	const AUDIO_RECOVER_SECONDS = 0.18;
	const START_DELAY_SECONDS = 0.08;
	const VIDEO_TARGET = 4;
	const VIDEO_INFLIGHT_LIMIT = 3;
	const AUDIO_INFLIGHT_LIMIT = 4;

	const hasVideo = $derived(plan.videoIndex !== null && plan.video !== null);
	const audioEnabled = $derived(plan.audioIndex !== null && plan.audio !== null);
	const aspect = $derived(
		hasVideo && plan.video
			? displaySize(
					plan.video.width,
					plan.video.height,
					plan.video.sampleAspectRatio,
					plan.video.rotation
				)
			: { width: 16, height: 9 }
	);

	let stageEl: HTMLDivElement | undefined = $state();
	let canvasEl: HTMLCanvasElement | undefined = $state();

	let currentTime = $state(0);
	let duration = $state(0);
	let wantPlay = $state(false);
	let playing = $state(false);
	let buffering = $state(false);
	let preparing = $state(true);
	let ended = $state(false);
	let error = $state('');
	let muted = $state(false);
	let volume = $state(1);
	let rate = $state(1);
	let scrubbing = $state(false);
	let scrubTime = $state(0);
	let isFullscreen = $state(false);

	interface VideoFrame {
		buffer: ArrayBuffer;
		pts: number;
		duration: number;
		width: number;
		height: number;
		colorSpace: number;
	}

	interface AudioChunk {
		buffer: ArrayBuffer;
		pts: number;
		frames: number;
	}

	let videoQueue: VideoFrame[] = [];
	let audioQueue: AudioChunk[] = [];
	let inflightVideo = 0;
	let inflightAudio = 0;
	let generation = 0;
	let resetToken = 0;
	let timelineStarted = false;
	let videoEof = false;
	let audioEof = false;
	let videoPreviewShown = false;
	let pendingPosition = 0;
	let stallMedia = -1;
	let playbackRate = 1;
	let destroyed = false;
	let failed = false;
	let rafId = 0;

	let renderer: YuvRenderer | null = null;
	let audioCtx: AudioContext | null = null;
	let gain: GainNode | null = null;
	let sources: AudioBufferSourceNode[] = [];
	let audioAnchorCtx = 0;
	let audioAnchorMedia = 0;
	let audioScheduledUntilCtx = 0;
	let perfAnchorSec = 0;
	let perfAnchorMedia = 0;

	const viewportStyle = $derived(
		hasVideo
			? `aspect-ratio: ${Math.max(1, aspect.width)} / ${Math.max(1, aspect.height)};`
			: undefined
	);

	function nowSec(): number {
		return performance.now() / 1000;
	}

	function fail(message: string): void {
		if (failed || destroyed) return;
		failed = true;
		error = message;
		wantPlay = false;
		buffering = false;
		preparing = false;
		playing = false;
		stopSources();
		if (audioCtx && audioCtx.state === 'running') void audioCtx.suspend().catch(() => {});
		onfail(message);
	}

	function recycleVideoBuffer(buffer: ArrayBuffer): void {
		if (!destroyed) readEngine.recycleVideo(buffer);
	}

	function recycleAudioBuffer(buffer: ArrayBuffer): void {
		if (!destroyed) readEngine.recycleAudio(buffer);
	}

	function clearVideoQueue(): void {
		for (const frame of videoQueue) recycleVideoBuffer(frame.buffer);
		videoQueue = [];
	}

	function clearAudioQueue(): void {
		for (const chunk of audioQueue) recycleAudioBuffer(chunk.buffer);
		audioQueue = [];
	}

	function ensureAudio(): void {
		if (!audioEnabled || audioCtx) return;
		try {
			audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'playback' });
			gain = audioCtx.createGain();
			gain.gain.value = muted ? 0 : volume;
			gain.connect(audioCtx.destination);
		} catch (cause) {
			audioCtx = null;
			gain = null;
			throw cause;
		}
	}

	function applyGain(): void {
		if (!gain || !audioCtx) return;
		const value = muted ? 0 : volume;
		gain.gain.setTargetAtTime(value, audioCtx.currentTime, 0.015);
	}

	async function suspendAudio(): Promise<void> {
		if (!audioCtx) return;
		if (audioCtx.state === 'running') {
			try {
				await audioCtx.suspend();
			} catch {
				// A closed or interrupted context cannot be suspended.
			}
		}
	}

	async function resumeAudio(): Promise<void> {
		if (!audioCtx) return;
		if (audioCtx.state === 'suspended') {
			try {
				await audioCtx.resume();
			} catch {
				// Autoplay policy can still refuse until the next gesture.
			}
		}
	}

	function stopSources(): void {
		for (const source of sources) {
			source.onended = null;
			try {
				source.stop();
			} catch {
				// already stopped
			}
			try {
				source.disconnect();
			} catch {
				// already disconnected
			}
		}
		sources = [];
	}

	function queuedAudioSeconds(): number {
		let frames = 0;
		for (const chunk of audioQueue) frames += chunk.frames;
		return frames / SAMPLE_RATE;
	}

	function scheduledAheadSeconds(): number {
		if (!audioEnabled || !audioCtx || !timelineStarted) return 0;
		return Math.max(0, audioScheduledUntilCtx - audioCtx.currentTime);
	}

	function prebufferReady(): boolean {
		const videoReady = !hasVideo || videoEof || videoQueue.length >= 2;
		const audioReady =
			!audioEnabled || audioEof || queuedAudioSeconds() >= AUDIO_PREBUFFER_SECONDS;
		return videoReady && audioReady;
	}

	function pumpVideo(): void {
		if (!hasVideo || videoEof || destroyed) return;
		if (videoQueue.length + inflightVideo >= VIDEO_TARGET) return;
		if (inflightVideo >= VIDEO_INFLIGHT_LIMIT) return;
		inflightVideo += 1;
		readEngine.requestVideo(generation);
	}

	function pumpAudio(): void {
		if (!audioEnabled || audioEof || destroyed) return;
		const wallSeconds =
			(queuedAudioSeconds() + inflightAudio * CHUNK_SECONDS) / playbackRate +
			scheduledAheadSeconds();
		if (wallSeconds >= AUDIO_TARGET_SECONDS) return;
		if (inflightAudio >= AUDIO_INFLIGHT_LIMIT) return;
		inflightAudio += 1;
		readEngine.requestAudio(generation, AUDIO_CHUNK_FRAMES);
	}

	function pump(): void {
		pumpVideo();
		pumpAudio();
	}

	function renderFrame(frame: VideoFrame): void {
		if (!renderer) return;
		const data = new Uint8Array(frame.buffer);
		// FFmpeg's display-matrix rotation is counter-clockwise; the shader
		// uses clockwise quarter turns to orient the picture for display.
		const rotation = -(plan.video?.rotation ?? 0);
		try {
			renderer.render(data, frame.width, frame.height, frame.colorSpace, rotation);
		} catch (cause) {
			fail(cause instanceof Error ? cause.message : String(cause));
		}
	}

	function renderPreview(): void {
		if (!hasVideo || videoPreviewShown || videoQueue.length === 0) return;
		const frame = videoQueue.shift();
		if (!frame) return;
		renderFrame(frame);
		recycleVideoBuffer(frame.buffer);
		videoPreviewShown = true;
	}

	function renderForTime(mediaNow: number): void {
		if (!hasVideo || videoQueue.length === 0) return;
		let eligible = -1;
		for (let i = 0; i < videoQueue.length; i++) {
			if (videoQueue[i].pts <= mediaNow + 0.002) eligible = i;
			else break;
		}
		if (eligible < 0) return;
		for (let i = 0; i < eligible; i++) {
			const dropped = videoQueue.shift();
			if (dropped) recycleVideoBuffer(dropped.buffer);
		}
		const frame = videoQueue.shift();
		if (!frame) return;
		renderFrame(frame);
		recycleVideoBuffer(frame.buffer);
	}

	function scheduleChunk(chunk: AudioChunk): void {
		if (!audioCtx || !gain) {
			recycleAudioBuffer(chunk.buffer);
			return;
		}
		const frames = chunk.frames;
		const interleaved = new Float32Array(chunk.buffer);
		const left = new Float32Array(frames);
		const right = new Float32Array(frames);
		for (let i = 0; i < frames; i++) {
			left[i] = interleaved[i * 2] ?? 0;
			right[i] = interleaved[i * 2 + 1] ?? 0;
		}
		recycleAudioBuffer(chunk.buffer);

		const buffer = audioCtx.createBuffer(2, frames, SAMPLE_RATE);
		buffer.copyToChannel(left, 0);
		buffer.copyToChannel(right, 1);
		const source = audioCtx.createBufferSource();
		source.buffer = buffer;
		source.playbackRate.value = playbackRate;
		source.connect(gain);

		const desired = audioAnchorCtx + (chunk.pts - audioAnchorMedia) / playbackRate;
		let startAt = Math.max(desired, audioScheduledUntilCtx);
		if (audioCtx.state === 'running') {
			startAt = Math.max(startAt, audioCtx.currentTime + 0.005);
		}
		source.start(startAt);
		audioScheduledUntilCtx = startAt + frames / SAMPLE_RATE / playbackRate;

		sources.push(source);
		source.onended = () => {
			const index = sources.indexOf(source);
			if (index >= 0) sources.splice(index, 1);
			try {
				source.disconnect();
			} catch {
				// already disconnected
			}
		};
	}

	function scheduleAvailableAudio(): void {
		if (!audioEnabled || !audioCtx || !timelineStarted) return;
		while (
			audioQueue.length > 0 &&
			audioScheduledUntilCtx - audioCtx.currentTime < AUDIO_SCHEDULE_AHEAD_SECONDS
		) {
			const chunk = audioQueue.shift();
			if (!chunk) break;
			scheduleChunk(chunk);
		}
		pumpAudio();
	}

	function timelineMediaNow(now: number): number {
		if (!timelineStarted) return pendingPosition;
		if (wantPlay && buffering && stallMedia >= 0) return stallMedia;
		if (audioEnabled && audioCtx) {
			const elapsed = (audioCtx.currentTime - audioAnchorCtx) * playbackRate;
			return Math.max(audioAnchorMedia, audioAnchorMedia + elapsed);
		}
		return perfAnchorMedia + (now - perfAnchorSec) * playbackRate;
	}

	function startTimeline(): void {
		if (timelineStarted || destroyed) return;
		const startMedia = clampTime(pendingPosition, duration);
		pendingPosition = startMedia;
		currentTime = startMedia;
		timelineStarted = true;
		ended = false;
		stallMedia = -1;
		buffering = false;
		preparing = false;

		if (audioEnabled) {
			try {
				ensureAudio();
			} catch (cause) {
				fail(
					`Could not start audio output: ${cause instanceof Error ? cause.message : String(cause)}`
				);
				return;
			}
			if (!audioCtx) {
				fail('Could not start audio output.');
				return;
			}
			audioAnchorCtx = audioCtx.currentTime + START_DELAY_SECONDS;
			audioAnchorMedia = startMedia;
			audioScheduledUntilCtx = audioAnchorCtx;
			scheduleAvailableAudio();
			if (audioCtx.state === 'suspended') void resumeAudio();
		} else {
			perfAnchorSec = nowSec();
			perfAnchorMedia = startMedia;
		}
		playing = wantPlay && !buffering;
		videoPreviewShown = true;
	}

	function updateReadiness(): void {
		if (destroyed || failed) return;
		if (preparing && prebufferReady()) preparing = false;
		if (wantPlay && !timelineStarted && prebufferReady()) {
			startTimeline();
		}
	}

	function handleEvent(event: ReadPlaybackEvent): void {
		if (destroyed) return;
		if (event.generation !== generation) {
			if (event.type === 'video-frame') readEngine.recycleVideo(event.buffer);
			if (event.type === 'audio-chunk') readEngine.recycleAudio(event.buffer);
			return;
		}
		switch (event.type) {
			case 'video-frame':
				inflightVideo = Math.max(0, inflightVideo - 1);
				videoQueue.push({
					buffer: event.buffer,
					pts: event.pts,
					duration: event.duration,
					width: event.width,
					height: event.height,
					colorSpace: event.colorSpace
				});
				videoQueue.sort((a, b) => a.pts - b.pts);
				renderPreview();
				updateReadiness();
				pump();
				break;
			case 'audio-chunk':
				inflightAudio = Math.max(0, inflightAudio - 1);
				audioQueue.push({ buffer: event.buffer, pts: event.pts, frames: event.frames });
				audioQueue.sort((a, b) => a.pts - b.pts);
				scheduleAvailableAudio();
				updateReadiness();
				pump();
				break;
			case 'video-eof':
				videoEof = true;
				inflightVideo = 0;
				renderPreview();
				updateReadiness();
				break;
			case 'audio-eof':
				audioEof = true;
				inflightAudio = 0;
				updateReadiness();
				break;
			case 'playback-error':
				fail(event.error);
				break;
		}
	}

	function finishPlayback(): void {
		wantPlay = false;
		buffering = false;
		ended = true;
		playing = false;
		stallMedia = -1;
		stopSources();
		audioScheduledUntilCtx = 0;
		const finalTime = duration > 0 ? duration : currentTime;
		currentTime = finalTime;
		if (audioCtx && audioCtx.state === 'running') void audioCtx.suspend().catch(() => {});
	}

	function tick(): void {
		if (destroyed) return;
		rafId = requestAnimationFrame(tick);
		pump();
		if (failed) return;

		const now = nowSec();

		if (wantPlay && !timelineStarted) {
			if (prebufferReady()) {
				startTimeline();
			} else {
				buffering = true;
				preparing = false;
			}
		}

		if (timelineStarted) {
			scheduleAvailableAudio();

			if (wantPlay) {
				let mediaNow = timelineMediaNow(now);

				if (audioEnabled && audioCtx) {
					if (
						!buffering &&
						audioCtx.state === 'running' &&
						!audioEof &&
						audioCtx.currentTime >= audioScheduledUntilCtx - 0.05
					) {
						stallMedia = mediaNow;
						buffering = true;
						void suspendAudio();
					} else if (buffering) {
						const coverage = audioScheduledUntilCtx - audioCtx.currentTime;
						if (audioEof) {
							if (coverage <= 0.001) {
								buffering = false;
								stallMedia = -1;
								void resumeAudio();
							}
						} else if (coverage >= AUDIO_RECOVER_SECONDS) {
							buffering = false;
							stallMedia = -1;
							void resumeAudio();
						}
					}
				} else if (!audioEnabled && hasVideo) {
					if (!buffering && !videoEof && videoQueue.length === 0) {
						stallMedia = mediaNow;
						perfAnchorMedia = mediaNow;
						perfAnchorSec = now;
						buffering = true;
					} else if (buffering && (videoEof || videoQueue.length > 0)) {
						perfAnchorMedia = mediaNow;
						perfAnchorSec = now;
						stallMedia = -1;
						buffering = false;
					}
				}

				if (!buffering) {
					mediaNow = timelineMediaNow(now);
					const streamEnded =
						hasVideo &&
						videoEof &&
						(!audioEnabled || audioEof) &&
						videoQueue.length === 0 &&
						audioQueue.length === 0 &&
						(!audioEnabled ||
							!audioCtx ||
							audioCtx.currentTime >= audioScheduledUntilCtx - 0.001);
					if ((duration > 0 && mediaNow >= duration - 0.005) || (duration <= 0 && streamEnded)) {
						finishPlayback();
						return;
					}
					if (hasVideo) renderForTime(mediaNow);
					if (!scrubbing) currentTime = clampTime(mediaNow, duration);
				} else if (stallMedia >= 0) {
					if (!scrubbing) currentTime = clampTime(stallMedia, duration);
				}
			} else {
				updateReadiness();
			}
		} else {
			updateReadiness();
		}

		playing = wantPlay && !buffering && !ended && timelineStarted;
	}

	async function resetTo(target: number, resume: boolean): Promise<void> {
		if (destroyed || failed) return;
		const token = ++resetToken;
		generation += 1;
		timelineStarted = false;
		stallMedia = -1;
		ended = false;
		wantPlay = resume;
		buffering = resume;
		preparing = true;
		videoEof = false;
		audioEof = false;
		inflightVideo = 0;
		inflightAudio = 0;
		videoPreviewShown = false;
		pendingPosition = clampTime(target, duration);
		currentTime = pendingPosition;
		stopSources();
		clearVideoQueue();
		clearAudioQueue();
		audioScheduledUntilCtx = 0;
		audioAnchorCtx = 0;
		audioAnchorMedia = pendingPosition;
		await suspendAudio();
		if (destroyed || token !== resetToken) return;

		try {
			await readEngine.seek(pendingPosition);
		} catch (cause) {
			fail(cause instanceof Error ? cause.message : String(cause));
			return;
		}
		if (destroyed || token !== resetToken) return;
		pump();
	}

	async function play(): Promise<void> {
		if (destroyed || failed || wantPlay) return;
		if (audioEnabled) {
			try {
				ensureAudio();
			} catch (cause) {
				fail(
					`Could not start audio output: ${cause instanceof Error ? cause.message : String(cause)}`
				);
				return;
			}
			// Call resume inside the click gesture. The context may run briefly
			// without scheduled audio while the first buffer is prepared.
			await resumeAudio();
			if (destroyed || failed) return;
		}

		if (ended) {
			ended = false;
			await resetTo(0, true);
			return;
		}

		wantPlay = true;
		buffering = false;
		playing = true;

		if (!timelineStarted) {
			preparing = false;
			if (prebufferReady()) {
				startTimeline();
			} else {
				buffering = true;
				playing = false;
			}
			return;
		}

		if (!audioEnabled) {
			perfAnchorMedia = currentTime;
			perfAnchorSec = nowSec();
			stallMedia = -1;
			buffering = false;
			playing = true;
		}
	}

	async function pause(): Promise<void> {
		if (destroyed || !wantPlay) return;
		wantPlay = false;
		buffering = false;
		preparing = false;
		playing = false;
		if (stallMedia >= 0) {
			perfAnchorMedia = clampTime(stallMedia, duration);
			perfAnchorSec = nowSec();
			stallMedia = -1;
		}
		await suspendAudio();
	}

	async function seekTo(target: number): Promise<void> {
		if (destroyed || failed) return;
		const resume = wantPlay && !ended;
		const clamped = clampTime(target, duration);
		await resetTo(clamped, resume);
	}

	async function skip(delta: number): Promise<void> {
		const base = wantPlay && timelineStarted ? timelineMediaNow(nowSec()) : currentTime;
		await seekTo(base + delta);
	}

	async function togglePlay(): Promise<void> {
		if (wantPlay) await pause();
		else await play();
	}

	async function changeRate(value: string): Promise<void> {
		const next = Number(value);
		if (!Number.isFinite(next) || next <= 0 || next === playbackRate) return;
		const resume = wantPlay && !ended;
		const position =
			ended ? 0 : timelineStarted ? (wantPlay ? timelineMediaNow(nowSec()) : currentTime) : pendingPosition;
		playbackRate = next;
		rate = next;
		await resetTo(position, resume);
	}

	function changeVolume(value: string): void {
		const next = Number(value);
		volume = Math.min(1, Math.max(0, Number.isFinite(next) ? next : 1));
		if (volume > 0) muted = false;
		applyGain();
	}

	function toggleMute(): void {
		muted = !muted;
		applyGain();
	}

	function onSeekInput(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		scrubTime = Number(input.value);
		scrubbing = true;
	}

	function onSeekChange(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		scrubbing = false;
		void seekTo(Number(input.value));
	}

	function toggleFullscreen(): void {
		if (!stageEl) return;
		if (document.fullscreenElement === stageEl) {
			void document.exitFullscreen().catch(() => {});
		} else {
			void stageEl.requestFullscreen().catch(() => {});
		}
	}

	function handleFullscreenChange(): void {
		isFullscreen = document.fullscreenElement === stageEl;
	}

	function onKeydown(event: KeyboardEvent): void {
		const target = event.target as HTMLElement | null;
		if (target && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) return;
		switch (event.key) {
			case ' ':
			case 'k':
				event.preventDefault();
				void togglePlay();
				break;
			case 'ArrowLeft':
				event.preventDefault();
				void skip(-5);
				break;
			case 'ArrowRight':
				event.preventDefault();
				void skip(5);
				break;
			case 'm':
				event.preventDefault();
				toggleMute();
				break;
			case 'f':
				event.preventDefault();
				toggleFullscreen();
				break;
		}
	}

	onMount(() => {
		destroyed = false;
		failed = false;
		duration = probeDuration(probe, plan.video, plan.audio);
		readEngine.onEvent = handleEvent;
		readEngine.onFatal = fail;

		if (hasVideo) {
			if (!canvasEl) {
				fail('Could not initialise the video canvas.');
			} else {
				try {
					renderer = new YuvRenderer(canvasEl);
				} catch (cause) {
					fail(cause instanceof Error ? cause.message : String(cause));
				}
			}
		}
		if (audioEnabled) {
			try {
				ensureAudio();
			} catch (cause) {
				fail(
					`Could not start audio output: ${cause instanceof Error ? cause.message : String(cause)}`
				);
			}
		}

		void (async () => {
			try {
				generation = 1;
				await readEngine.openSession({
					file,
					videoIndex: plan.videoIndex ?? -1,
					audioIndex: plan.audioIndex ?? -1,
					sampleRate: SAMPLE_RATE
				});
				if (destroyed || failed) return;
				if (audioCtx && audioCtx.state === 'running') await suspendAudio();
				if (destroyed || failed) return;
				if (initialTime > 0.0001) {
					await resetTo(initialTime, false);
				} else {
					pendingPosition = 0;
					currentTime = 0;
					pump();
				}
			} catch (cause) {
				fail(cause instanceof Error ? cause.message : String(cause));
			}
		})();

		rafId = requestAnimationFrame(tick);

		document.addEventListener('fullscreenchange', handleFullscreenChange);
		return () => {
			destroyed = true;
			cancelAnimationFrame(rafId);
			document.removeEventListener('fullscreenchange', handleFullscreenChange);
			readEngine.onEvent = null;
			readEngine.onFatal = null;
			stopSources();
			clearVideoQueue();
			clearAudioQueue();
			readEngine.closeSession();
			if (audioCtx) {
				const context = audioCtx;
				audioCtx = null;
				gain = null;
				void context.close().catch(() => {});
			}
			renderer?.dispose();
			renderer = null;
		};
	});
</script>

<svelte:window onkeydown={onKeydown} />

<div class="compat-player" role="region" aria-label="Compatibility player">
	<div
		class={['stage', { 'audio-only': !hasVideo }]}
		bind:this={stageEl}
		style={viewportStyle}
		data-playing={playing}
		data-buffering={buffering || preparing}
		data-current-time={currentTime.toFixed(3)}
	>
		{#if hasVideo}
			<canvas bind:this={canvasEl} aria-label="Decoded video"></canvas>
		{:else}
			<div class="audio-art">
				<span class="audio-icon"><Music2 size={34} strokeWidth={1.6} /></span>
				<span class="audio-name">{file.name}</span>
				<span class="audio-hint">Compatibility audio playback</span>
			</div>
		{/if}

		{#if preparing || (buffering && wantPlay && !error)}
			<div class="overlay" role="status" aria-live="polite">
				<LoaderCircle class="spin" size={20} strokeWidth={2} />
				<span>{preparing ? 'Preparing compatibility playback…' : 'Buffering…'}</span>
			</div>
		{/if}
	</div>

	<div class="controls">
		<div class="transport">
			<button
				type="button"
				class="control"
				aria-label="Back 10 seconds"
				title="Back 10 seconds"
				onclick={() => skip(-10)}
			>
				<SkipBack size={16} strokeWidth={2} />
			</button>
			<button
				type="button"
				class="control primary"
				aria-label={wantPlay ? 'Pause' : 'Play'}
				title={wantPlay ? 'Pause' : 'Play'}
				onclick={() => void togglePlay()}
			>
				{#if wantPlay}
					<Pause size={17} fill="currentColor" strokeWidth={2} />
				{:else}
					<Play size={17} fill="currentColor" strokeWidth={2} />
				{/if}
			</button>
			<button
				type="button"
				class="control"
				aria-label="Forward 10 seconds"
				title="Forward 10 seconds"
				onclick={() => skip(10)}
			>
				<SkipForward size={16} strokeWidth={2} />
			</button>
		</div>

		<input
			class="seek"
			type="range"
			min="0"
			max={duration > 0 ? duration : 0}
			step="0.01"
			value={scrubbing ? scrubTime : currentTime}
			disabled={!(duration > 0)}
			aria-label="Seek"
			oninput={onSeekInput}
			onchange={onSeekChange}
		/>

		<span class="time" aria-live="off">
			{formatClock(scrubbing ? scrubTime : currentTime)} / {formatClock(duration)}
		</span>

		{#if audioEnabled}
			<button
				type="button"
				class="control"
				aria-label={muted ? 'Unmute' : 'Mute'}
				title={muted ? 'Unmute' : 'Mute'}
				onclick={toggleMute}
			>
				{#if muted || volume === 0}
					<VolumeX size={16} strokeWidth={2} />
				{:else}
					<Volume2 size={16} strokeWidth={2} />
				{/if}
			</button>
			<input
				class="volume"
				type="range"
				min="0"
				max="1"
				step="0.05"
				value={muted ? 0 : volume}
				aria-label="Volume"
				oninput={(event) => changeVolume(event.currentTarget.value)}
			/>
		{/if}

		<select
			class="rate"
			aria-label="Playback speed"
			title="Playback speed"
			value={String(rate)}
			onchange={(event) => void changeRate(event.currentTarget.value)}
		>
			<option value="0.5">0.5×</option>
			<option value="0.75">0.75×</option>
			<option value="1">1×</option>
			<option value="1.25">1.25×</option>
			<option value="1.5">1.5×</option>
			<option value="2">2×</option>
		</select>

		<button
			type="button"
			class="control"
			aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
			title={isFullscreen ? 'Exit full screen' : 'Full screen'}
			onclick={toggleFullscreen}
		>
			{#if isFullscreen}
				<Minimize2 size={16} strokeWidth={2} />
			{:else}
				<Maximize2 size={16} strokeWidth={2} />
			{/if}
		</button>
	</div>

	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}
</div>

<style>
	.compat-player {
		width: 100%;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--panel);
		overflow: hidden;
		outline: none;
	}

	.compat-player:focus-visible {
		border-color: color-mix(in srgb, var(--accent) 55%, transparent);
		box-shadow: 0 0 0 3px var(--accent-soft);
	}

	.stage {
		position: relative;
		width: 100%;
		max-height: 68vh;
		display: flex;
		align-items: center;
		justify-content: center;
		background: #000;
		overflow: hidden;
	}

	.stage:fullscreen {
		max-height: none;
		width: 100vw;
		height: 100vh;
		aspect-ratio: auto !important;
		border-radius: 0;
	}

	.stage canvas {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.stage.audio-only {
		aspect-ratio: auto;
		min-height: 260px;
		background:
			radial-gradient(circle at 30% 25%, var(--accent-soft), transparent 55%),
			radial-gradient(circle at 72% 75%, var(--violet-soft), transparent 55%), var(--panel-2);
	}

	.audio-art {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 7px;
		max-width: 80%;
		padding: 28px;
		text-align: center;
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

	.overlay {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 9px;
		padding: 14px;
		font-size: 0.8rem;
		font-weight: 560;
		color: var(--text);
		background: color-mix(in srgb, #000 58%, transparent);
		backdrop-filter: blur(2px);
	}

	:global(.spin) {
		animation: spin 900ms linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 7px;
		padding: 9px 11px;
		border-top: 1px solid var(--border);
		background: var(--panel);
		flex-wrap: wrap;
	}

	.transport {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.control {
		display: grid;
		place-items: center;
		width: 31px;
		height: 31px;
		flex: none;
		padding: 0;
		color: var(--text-muted);
		background: transparent;
		border: 1px solid transparent;
		border-radius: 8px;
		transition:
			color 120ms ease,
			background 120ms ease;
	}

	.control:hover {
		color: var(--text);
		background: var(--panel-3);
	}

	.control.primary {
		color: var(--accent);
		background: var(--accent-soft);
		border-color: color-mix(in srgb, var(--accent) 28%, transparent);
	}

	.control.primary:hover {
		color: var(--accent-bright);
		background: color-mix(in srgb, var(--accent) 22%, transparent);
	}

	.seek {
		flex: 1 1 190px;
		min-width: 110px;
		accent-color: var(--accent);
	}

	.time {
		flex: none;
		min-width: 84px;
		text-align: center;
		font-family: var(--font-mono);
		font-size: 0.68rem;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	.volume {
		width: 68px;
		flex: none;
		accent-color: var(--accent);
	}

	.rate {
		height: 28px;
		padding: 0 6px;
		font-size: 0.7rem;
		color: var(--text-muted);
		background: var(--input-bg);
		border: 1px solid var(--border);
		border-radius: 7px;
	}

	.error {
		margin: 0;
		padding: 10px 12px;
		font-size: 0.76rem;
		color: var(--rose);
		background: var(--rose-soft);
		border-top: 1px solid color-mix(in srgb, var(--rose) 28%, transparent);
	}

	@media (max-width: 560px) {
		.volume {
			display: none;
		}

		.time {
			min-width: 72px;
		}
	}
</style>
