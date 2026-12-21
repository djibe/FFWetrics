<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		CircleAlert,
		CirclePlay,
		FileAudio,
		FileVideo,
		FolderOpen,
		Info,
		LoaderCircle,
		TriangleAlert
	} from '@lucide/svelte';
	import Dropzone from '#lib/components/Dropzone.svelte';
	import NativePlayer from '#lib/components/NativePlayer.svelte';
	import CompatPlayer from '#lib/components/CompatPlayer.svelte';
	import { readEngine } from '#lib/read/readEngine';
	import { planPlayback } from '#lib/read/plan';
	import type { PlaybackPlan, ReadAudioStream, ReadProbe, ReadVideoStream } from '#lib/read/types';
	import {
		formatBitrate,
		formatBytes,
		formatDuration,
		formatFps,
		formatResolution
	} from '#lib/format';

	const MEDIA_ACCEPT =
		'video/*,audio/*,.mp4,.m4v,.mov,.mkv,.webm,.avi,.ts,.m2ts,.mts,.mpg,.mpeg,.vob,.flv,.wmv,.asf,.ogv,.ogg,.ogm,.3gp,.3g2,.mp3,.m4a,.m4b,.aac,.flac,.alac,.wav,.wma,.ape,.opus,.oga,.aiff,.amr,.wv';

	type Phase = 'idle' | 'probing' | 'playing' | 'unplayable' | 'error';

	let phase = $state<Phase>('idle');
	let file = $state<File | null>(null);
	let objectUrl = $state('');
	let probe = $state<ReadProbe | null>(null);
	let plan = $state<PlaybackPlan | null>(null);
	let engine = $state<'native' | 'compat' | null>(null);
	let warnings = $state<string[]>([]);
	let error = $state('');
	let switchNote = $state('');
	let initialTime = $state(0);
	let playerKey = $state(0);
	let probingFileName = $state('');
	let token = 0;
	let destroyed = false;

	const isAudioOnly = $derived(plan !== null && plan.video === null && plan.audio !== null);
	const containerLabel = $derived(probe ? probe.format.longName || probe.format.name : '');
	const durationLabel = $derived(
		probe && probe.format.duration > 0 ? formatDuration(probe.format.duration, true) : 'Unknown length'
	);

	function releaseUrl(): void {
		if (objectUrl) {
			URL.revokeObjectURL(objectUrl);
			objectUrl = '';
		}
	}

	function applyPlan(next: PlaybackPlan, time: number): void {
		plan = next;
		warnings = [...next.warnings];
		initialTime = time;
		if (next.engine === 'unplayable') {
			engine = null;
			phase = 'unplayable';
			error = next.reason || 'This file cannot be played.';
			playerKey += 1;
			return;
		}
		engine = next.engine;
		phase = 'playing';
		error = '';
		playerKey += 1;
	}

	async function openFile(files: File[]): Promise<void> {
		const next = files[0];
		if (!next) return;
		const myToken = ++token;
		releaseUrl();
		file = next;
		probe = null;
		plan = null;
		engine = null;
		phase = 'probing';
		error = '';
		warnings = [];
		switchNote = '';
		initialTime = 0;
		probingFileName = next.name;
		objectUrl = URL.createObjectURL(next);
		playerKey += 1;

		try {
			const result = await readEngine.probe(next);
			if (destroyed || myToken !== token) return;
			probe = result;
			applyPlan(planPlayback(result), 0);
		} catch (cause) {
			if (destroyed || myToken !== token) return;
			probingFileName = next.name;
			phase = 'error';
			error = cause instanceof Error ? cause.message : String(cause);
		}
	}

	function handleNativeFailure(info: { time: number; message: string }): void {
		if (!probe || engine !== 'native' || phase !== 'playing') return;
		const compat = planPlayback(probe, { forceCompat: true });
		if (compat.engine !== 'compat') {
			engine = null;
			phase = 'unplayable';
			error = `${info.message} ${compat.reason}`;
			warnings = [...compat.warnings];
			playerKey += 1;
			return;
		}
		switchNote = `${info.message} Switched to compatibility playback.`;
		applyPlan(compat, info.time);
	}

	function handleCompatFailure(message: string): void {
		if (phase !== 'playing' || engine !== 'compat') return;
		engine = null;
		phase = 'error';
		error = `Compatibility playback failed: ${message}`;
		playerKey += 1;
	}

	onDestroy(() => {
		destroyed = true;
		token += 1;
		readEngine.dispose();
		releaseUrl();
	});
</script>

<div class="read-section">
	<div class="section-head">
		<div>
			<span class="eyebrow">Local player</span>
			<h2>Play a media file</h2>
			<p>
				Drop any local video or audio file and play it here. Native browser playback is used
				when possible; a compatibility decoder takes over when it is not.
			</p>
		</div>
	</div>

	{#if !file}
		<section class="panel empty-read">
			<span class="empty-icon"><CirclePlay size={26} strokeWidth={1.7} /></span>
			<h3>Play a file from this device</h3>
			<p>
				MP4, MKV, MOV, WebM, AVI, MPEG, WMV and other video containers, plus MP3, AAC, Ogg,
				Vorbis, Opus, FLAC, ALAC, WMA, WAV and Monkey’s Audio. Nothing is uploaded.
			</p>
			<Dropzone
				label="Drop a media file, or browse"
				hint="Video or audio · stays on this device"
				accept={MEDIA_ACCEPT}
				onfiles={(files) => void openFile(files)}
			/>
			<p class="empty-note">
				The player inspects the file’s actual codecs before choosing between native playback and
				the WebAssembly fallback.
			</p>
		</section>
	{:else}
		<div class="read-layout">
			<div class="player-column">
				<div class="file-bar">
					<div class="file-title">
						<span class="file-icon">
							{#if isAudioOnly}
								<FileAudio size={17} strokeWidth={1.9} />
							{:else}
								<FileVideo size={17} strokeWidth={1.9} />
							{/if}
						</span>
						<div class="file-copy">
							<strong title={file.name}>{file.name}</strong>
							<span>{formatBytes(file.size)} · {probingFileName === file.name ? containerLabel || 'reading…' : containerLabel}</span>
						</div>
					</div>
					{#if phase === 'playing' && engine}
						<span class="mode-badge" data-mode={engine}>
							{#if engine === 'native'}
								Native playback
							{:else}
								Compatibility playback
							{/if}
						</span>
					{/if}
				</div>

				{#if phase === 'probing'}
					<div class="panel loading-panel" role="status">
						<LoaderCircle class="spin" size={20} strokeWidth={2} />
						<span>Preparing the reader and inspecting streams…</span>
					</div>
				{:else if phase === 'playing' && plan}
					<div class="player-frame" data-engine={engine} data-testid="read-player">
						{#key playerKey}
							{#if engine === 'native' && probe}
								<NativePlayer
									url={objectUrl}
									{plan}
									{probe}
									{initialTime}
									onfail={handleNativeFailure}
								/>
							{:else if engine === 'compat' && probe}
								<CompatPlayer
									{file}
									{plan}
									{probe}
									{initialTime}
									onfail={handleCompatFailure}
								/>
							{/if}
						{/key}
					</div>
				{:else if phase === 'unplayable' || phase === 'error'}
					<div class="alert error-alert" role="alert">
						<CircleAlert size={16} />
						<div>
							<strong>This file could not be played</strong>
							<p>{error}</p>
						</div>
					</div>
				{/if}

				<Dropzone
					compact
					label="Open another file"
					hint="Replaces the current player"
					accept={MEDIA_ACCEPT}
					onfiles={(files) => void openFile(files)}
				>
					<span class="open-hint"><FolderOpen size={14} /> Browse</span>
				</Dropzone>
			</div>

			<aside class="info-column">
				{#if switchNote}
					<div class="notice" role="status">
						<Info size={15} />
						<span>{switchNote}</span>
					</div>
				{/if}

				{#each warnings as warning (warning)}
					<div class="notice warn" role="status">
						<TriangleAlert size={15} />
						<span>{warning}</span>
					</div>
				{/each}

				{#if phase === 'probing'}
					<section class="panel info-panel muted-panel">
						<h3>Media info</h3>
						<p class="info-note">Reading container and stream metadata…</p>
					</section>
				{:else if probe}
					<section class="panel info-panel">
						<h3>Media info</h3>
						<dl class="facts">
							<div><dt>Container</dt><dd title={probe.format.name}>{containerLabel || '—'}</dd></div>
							<div><dt>Duration</dt><dd>{durationLabel}</dd></div>
							<div><dt>Overall bitrate</dt><dd>{formatBitrate(probe.format.bitRate)}</dd></div>
						</dl>
					</section>

					{#if probe.video.filter((stream) => !stream.attachedPic).length > 0}
						<section class="panel info-panel">
							<h3>Video</h3>
							{#each probe.video.filter((stream) => !stream.attachedPic) as video (video.index)}
								{@render videoInfo(video)}
							{/each}
						</section>
					{/if}

					{#if probe.audio.length > 0}
						<section class="panel info-panel">
							<h3>Audio</h3>
							{#each probe.audio as audio (audio.index)}
								{@render audioInfo(audio)}
							{/each}
						</section>
					{/if}
				{/if}
			</aside>
		</div>
	{/if}
</div>

{#snippet videoInfo(video: ReadVideoStream)}
	<div class="stream-card">
		<div class="stream-head">
			<strong>{video.codecLongName || video.codec}</strong>
			<span class="stream-tag">#{video.index}</span>
		</div>
		<dl class="facts">
			<div><dt>Resolution</dt><dd>{formatResolution(video.width, video.height)}</dd></div>
			<div><dt>Frame rate</dt><dd>{formatFps(video.fps)}</dd></div>
			<div><dt>Codec</dt><dd>{video.codec}{video.profile ? ` · ${video.profile}` : ''}</dd></div>
			<div><dt>Pixel format</dt><dd>{video.pixFmt || '—'}{video.bitDepth ? ` · ${video.bitDepth}-bit` : ''}</dd></div>
			{#if video.rotation}
				<div><dt>Rotation</dt><dd>{video.rotation}°</dd></div>
			{/if}
		</dl>
	</div>
{/snippet}

{#snippet audioInfo(audio: ReadAudioStream)}
	<div class="stream-card">
		<div class="stream-head">
			<strong>{audio.codecLongName || audio.codec}</strong>
			<span class="stream-tag">#{audio.index}</span>
		</div>
		<dl class="facts">
			<div><dt>Codec</dt><dd>{audio.codec}{audio.profile ? ` · ${audio.profile}` : ''}</dd></div>
			<div><dt>Channels</dt><dd>{audio.channels || '—'}{audio.channelLayout ? ` · ${audio.channelLayout}` : ''}</dd></div>
			<div><dt>Sample rate</dt><dd>{audio.sampleRate ? `${(audio.sampleRate / 1000).toFixed(audio.sampleRate % 1000 === 0 ? 0 : 1)} kHz` : '—'}</dd></div>
		</dl>
	</div>
{/snippet}

<style>
	.read-section {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.section-head {
		display: flex;
		justify-content: space-between;
		gap: 16px;
	}

	.section-head > div {
		max-width: 680px;
	}

	.eyebrow {
		font-size: 0.64rem;
		font-weight: 680;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--accent);
	}

	.section-head h2 {
		margin: 4px 0 5px;
		font-size: 1.32rem;
		font-weight: 660;
		letter-spacing: -0.02em;
	}

	.section-head p {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.55;
		color: var(--text-muted);
	}

	.panel {
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--panel);
		box-shadow: var(--shadow-panel);
	}

	.empty-read {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 13px;
		padding: 46px 30px 38px;
		text-align: center;
	}

	.empty-icon {
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		border-radius: 16px;
		color: var(--accent);
		background: var(--accent-soft);
		border: 1px solid color-mix(in srgb, var(--accent) 24%, transparent);
	}

	.empty-read h3 {
		margin: 2px 0 0;
		font-size: 1.1rem;
		font-weight: 640;
		letter-spacing: -0.015em;
	}

	.empty-read p {
		margin: 0;
		max-width: 600px;
		font-size: 0.81rem;
		line-height: 1.55;
		color: var(--text-muted);
	}

	.empty-read :global(.dropzone) {
		max-width: 560px;
		margin-top: 5px;
		text-align: left;
	}

	.empty-read .empty-note {
		font-size: 0.71rem;
		color: var(--text-dim);
	}

	.read-layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 318px;
		gap: 16px;
		align-items: start;
	}

	.player-column {
		display: flex;
		flex-direction: column;
		gap: 11px;
		min-width: 0;
	}

	.file-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-width: 0;
	}

	.file-title {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
	}

	.file-icon {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
		border-radius: 9px;
		color: var(--accent);
		background: var(--accent-soft);
		border: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
	}

	.file-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.file-copy strong {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: 0.86rem;
		font-weight: 620;
	}

	.file-copy span {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: 0.69rem;
		color: var(--text-dim);
	}

	.mode-badge {
		flex: none;
		padding: 5px 10px;
		font-size: 0.66rem;
		font-weight: 640;
		letter-spacing: 0.02em;
		color: var(--green);
		background: var(--green-soft);
		border: 1px solid color-mix(in srgb, var(--green) 28%, transparent);
		border-radius: 999px;
		white-space: nowrap;
	}

	.mode-badge[data-mode='compat'] {
		color: var(--amber);
		background: var(--amber-soft);
		border-color: color-mix(in srgb, var(--amber) 28%, transparent);
	}

	.loading-panel {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		min-height: 240px;
		padding: 24px;
		font-size: 0.82rem;
		color: var(--text-muted);
	}

	:global(.spin) {
		animation: spin 900ms linear infinite;
		color: var(--accent);
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.player-frame {
		min-width: 0;
	}

	.alert {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 14px;
		border-radius: var(--radius);
		font-size: 0.8rem;
		line-height: 1.45;
	}

	.alert > :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.alert strong {
		display: block;
		font-weight: 640;
		margin-bottom: 2px;
	}

	.alert p {
		margin: 0;
	}

	.error-alert {
		color: var(--rose);
		background: var(--rose-soft);
		border: 1px solid color-mix(in srgb, var(--rose) 28%, transparent);
	}

	.open-hint {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 0.7rem;
		font-weight: 600;
		color: var(--accent);
	}

	.info-column {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}

	.notice {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 10px 11px;
		font-size: 0.73rem;
		line-height: 1.42;
		color: var(--accent);
		background: var(--accent-soft);
		border: 1px solid color-mix(in srgb, var(--accent) 24%, transparent);
		border-radius: var(--radius-sm);
	}

	.notice > :global(svg) {
		flex: none;
		margin-top: 1px;
	}

	.notice.warn {
		color: var(--amber);
		background: var(--amber-soft);
		border-color: color-mix(in srgb, var(--amber) 28%, transparent);
	}

	.info-panel {
		padding: 13px 14px;
		display: flex;
		flex-direction: column;
		gap: 9px;
		box-shadow: none;
	}

	.info-panel h3 {
		margin: 0;
		font-size: 0.68rem;
		font-weight: 650;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-dim);
	}

	.muted-panel {
		min-height: 120px;
	}

	.info-note {
		margin: 0;
		font-size: 0.74rem;
		color: var(--text-dim);
	}

	.stream-card {
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding-top: 9px;
		border-top: 1px solid var(--border);
	}

	.stream-card:first-of-type {
		padding-top: 0;
		border-top: none;
	}

	.stream-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.stream-head strong {
		font-size: 0.78rem;
		font-weight: 620;
	}

	.stream-tag {
		flex: none;
		padding: 2px 6px;
		font-size: 0.61rem;
		color: var(--text-dim);
		border: 1px solid var(--border);
		border-radius: 999px;
	}

	.facts {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
	}

	.facts > div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.72rem;
		line-height: 1.35;
	}

	.facts dt {
		flex: none;
		color: var(--text-dim);
	}

	.facts dd {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
		text-align: right;
		color: var(--text-muted);
	}

	@media (max-width: 1040px) {
		.read-layout {
			grid-template-columns: minmax(0, 1fr);
		}

		.info-column {
			display: grid;
			grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
			align-items: start;
		}

		.notice {
			grid-column: 1 / -1;
		}
	}

	@media (max-width: 600px) {
		.empty-read {
			padding: 30px 16px 24px;
		}

		.file-bar {
			align-items: flex-start;
			flex-direction: column;
		}

		.mode-badge {
			align-self: flex-start;
		}
	}
</style>
