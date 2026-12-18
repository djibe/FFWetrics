<script lang="ts">
	import { onMount } from 'svelte';
	import {
		CircleAlert,
		ChartColumn,
		Gauge,
		Play,
		ScanLine,
		Square,
		Trash2,
		TriangleAlert,
		X
	} from '@lucide/svelte';
	import { app } from '#lib/app.svelte';
	import { buildChartSeries, statsFor, toCsv, buildSummaryExport, runColor } from '#lib/metrics';
	import { downloadText, formatMetricValue, formatResolution } from '#lib/format';
	import Dropzone from '#lib/components/Dropzone.svelte';
	import MediaCard from '#lib/components/MediaCard.svelte';
	import MetricPicker from '#lib/components/MetricPicker.svelte';
	import TrimRange from '#lib/components/TrimRange.svelte';
	import Sampling from '#lib/components/Sampling.svelte';
	import { loadFramePreview, loadMetricChart, loadResultsPanel, prefetchResultChunks } from '#lib/lazy';
	import EngineStatus from '#lib/components/EngineStatus.svelte';
	import BrowserNotice from '#lib/components/BrowserNotice.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { isSupportedBrowser } from '#lib/browser';

	// Assume support during SSR/prerender and hydration; corrected after mount so
	// the server and client markup agree.
	let supportedBrowser = $state(true);

	// Boot the WASM core only after first paint (load + idle), or as soon as the
	// user interacts with the page, so its 7 MB download never competes with the
	// critical CSS/JS/font on initial load.
	onMount(() => {
		supportedBrowser = isSupportedBrowser();
		if (!supportedBrowser) return;

		let booted = false;
		const boot = () => {
			if (booted) return;
			booted = true;
			remove();
			app.preloadEngine();
		};
		const schedule = () => {
			if (typeof window.requestIdleCallback === 'function') {
				window.requestIdleCallback(boot, { timeout: 2000 });
			} else {
				setTimeout(boot, 200);
			}
		};
		const remove = () => {
			window.removeEventListener('pointerenter', boot, true);
			window.removeEventListener('dragover', boot, true);
			window.removeEventListener('keydown', boot, true);
			window.removeEventListener('focusin', boot, true);
			window.removeEventListener('load', schedule);
		};

		window.addEventListener('pointerenter', boot, true);
		window.addEventListener('dragover', boot, true);
		window.addEventListener('keydown', boot, true);
		window.addEventListener('focusin', boot, true);
		if (document.readyState === 'complete') {
			schedule();
		} else {
			window.addEventListener('load', schedule);
		}

		return remove;
	});

	const series = $derived(buildChartSeries(app.encoded, app.runs));

	const focused = $derived(app.focusedRun);
	const focusedFrames = $derived(focused?.run.result?.frames ?? []);
	const focusedFps = $derived(focused?.run.result?.ref.fps ?? 30);
	const vmafOnly = $derived(
		app.metrics.vmaf && !app.metrics.psnr && !app.metrics.ssim && !app.metrics.msssim && !app.metrics.xpsnr
	);
	const accent = $derived.by(() => {
		const index = app.encoded.findIndex((item) => item.id === focused?.item.id);
		return index >= 0 ? runColor(index) : 'var(--metric-vmaf)';
	});

	let cursorTime = $state(0);

	const currentFrame = $derived.by(() => {
		if (focusedFrames.length === 0) return null;
		const index = Math.min(Math.max(app.cursorIndex, 0), focusedFrames.length - 1);
		return focusedFrames[index] ?? null;
	});

	$effect(() => {
		const frame = currentFrame;
		if (frame) cursorTime = frame.t;
	});

	const completedRuns = $derived(
		app.encoded
			.map((item) => ({ item, run: app.runs[item.id] }))
			.filter((entry) => entry.run?.status === 'done' && entry.run.result)
	);

	const lengthSummary = $derived.by(() => {
		const count = app.lengthMismatchCount;
		if (count === 0) return '';
		const subject = count === 1 ? '1 encoded video differs' : `${count} encoded videos differ`;
		return `${subject} in length from the source. Both must have the same length.`;
	});

	const overallProgress = $derived.by(() => {
		if (app.encoded.length === 0) return 0;
		let total = 0;
		for (const item of app.encoded) {
			const run = app.runs[item.id];
			if (!run) continue;
			if (run.status === 'done') total += 1;
			else if (run.status === 'running') total += run.progress;
		}
		return total / app.encoded.length;
	});

	function seekTo(time: number) {
		if (focusedFrames.length === 0) {
			cursorTime = time;
			return;
		}
		let closest = 0;
		let distance = Number.POSITIVE_INFINITY;
		for (let i = 0; i < focusedFrames.length; i++) {
			const diff = Math.abs(focusedFrames[i].t - time);
			if (diff < distance) {
				distance = diff;
				closest = i;
			}
		}
		app.cursorIndex = closest;
		cursorTime = focusedFrames[closest].t;
	}

	function legendMean(id: string): string {
		const run = app.runs[id];
		if (!run?.result) return '—';
		const stats = statsFor(run.result, app.activeMetric);
		const definition = app.availableMetrics.find((metric) => metric.key === app.activeMetric);
		return formatMetricValue(stats.mean, definition?.digits ?? 2);
	}

	function stamp(): string {
		const now = new Date();
		const pad = (value: number) => String(value).padStart(2, '0');
		return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
	}

	function exportCsv() {
		const csv = toCsv(app.source, app.encoded, app.runs);
		downloadText(`ffwetrics-frames-${stamp()}.csv`, csv, 'text/csv');
	}

	function exportSummary() {
		const summary = buildSummaryExport(app.source, app.encoded, app.runs, {
			start: app.start,
			end: app.end,
			frameStep: app.frameStep,
			metrics: app.selectedMetricKeys
		});
		downloadText(
			`ffwetrics-summary-${stamp()}.json`,
			JSON.stringify(summary, null, 2),
			'application/json'
		);
	}

	function clearAll() {
		for (const item of app.encoded) app.removeEncoded(item.id);
		app.removeSource();
	}
</script>

<div class="shell">
	{#if !supportedBrowser}
		<BrowserNotice />
	{/if}

	<header class="topbar">
		<div class="brand">
			<span class="mark"><ScanLine size={19} strokeWidth={2} /></span>
			<div class="brand-copy">
				<h1>FFWetrics</h1>
				<p>Perceptual video quality, measured locally</p>
			</div>
		</div>
		<div class="topbar-right">
			<ThemeToggle />
			<EngineStatus status={app.engineStatus} version={app.engineVersion} error={app.engineError} />
		</div>
	</header>

	<main class="layout">
		<aside class="sidebar">
			<section class="panel block">
				<div class="block-head">
					<span class="step">01</span>
					<h2>Source</h2>
				</div>
				{#if app.source}
					<MediaCard item={app.source} kind="source" />
					<p class="field-note">
						{formatResolution(app.source.width, app.source.height)} reference
					</p>
					<button type="button" class="ghost clear-project" onclick={clearAll} title="Clear all media">
						<Trash2 size={14} />
						Clear project
					</button>
				{:else}
					<Dropzone
						label="Drop the reference video"
						hint="MP4, MKV, MOV, WebM · stays on this device"
						onfiles={(files) => app.addSource(files)}
					/>
				{/if}
			</section>

			<section class="panel block">
				<div class="block-head">
					<span class="step">02</span>
					<h2>Encoded videos</h2>
					<span class="count">{app.encoded.length}</span>
				</div>

				{#if app.encoded.length > 0}
					<ul class="media-list">
						{#each app.encoded as item, index (item.id)}
							<li>
								<MediaCard
									{item}
									kind="encoded"
									color={runColor(index)}
									run={app.runs[item.id]}
									warning={app.lengthWarnings[item.id]}
									focused={focused?.item.id === item.id}
									onfocus={() => app.focusRun(item.id)}
									onremove={() => app.removeEncoded(item.id)}
								/>
							</li>
						{/each}
					</ul>
				{/if}

				<Dropzone
					compact
					multiple
					label={app.encoded.length > 0 ? 'Add more encodes' : 'Drop encoded videos'}
					hint={app.encoded.length > 0 ? undefined : 'One or many — compared one at a time'}
					onfiles={(files) => app.addEncoded(files)}
				/>
			</section>

			<section class="panel block">
				<div class="block-head">
					<span class="step">03</span>
					<h2>Metrics</h2>
					<button
						type="button"
						class="preset"
						disabled={app.running || vmafOnly}
						title="Compute VMAF only (faster)"
						onclick={() => app.setMetrics({ vmaf: true, psnr: false, ssim: false, msssim: false, xpsnr: false })}
					>
						VMAF only
					</button>
				</div>
				<MetricPicker
					metrics={app.metrics}
					disabled={app.running}
					ontoggle={(key) => app.toggleMetric(key)}
				/>
			</section>

			<section class="panel block">
				<div class="block-head">
					<span class="step">04</span>
					<h2>Range</h2>
				</div>
				<TrimRange
					duration={app.duration}
					start={app.start}
					end={app.end}
					sourceUrl={app.source?.url ?? ''}
					disabled={!app.source || app.running}
					onchange={(start, end) => app.setRange(start, end)}
					onreset={() => app.resetRange()}
				/>
				<Sampling
					step={app.frameStep}
					disabled={app.running}
					onchange={(step) => app.setFrameStep(step)}
				/>
			</section>

			<section class="panel run-panel">
				{#if app.running}
					<div class="run-progress">
						<div class="run-progress-head">
							<span>Analyzing {app.encoded.length} encode{app.encoded.length === 1 ? '' : 's'}</span>
							<span class="mono">{Math.round(overallProgress * 100)}%</span>
						</div>
						<div class="bar">
							<div class="bar-fill" style={`width: ${Math.max(2, overallProgress * 100)}%`}></div>
						</div>
					</div>
					<button type="button" class="primary cancel" onclick={() => app.cancel()}>
						<Square size={14} fill="currentColor" />
						Cancel
					</button>
				{:else}
					<button
						type="button"
						class="primary"
						disabled={!app.canRun}
						onclick={() => {
							prefetchResultChunks();
							app.runAll();
						}}
					>
						<Play size={15} fill="currentColor" />
						Run comparison
					</button>
				{/if}

				<p class="run-note">
					{#if app.source && app.encoded.length > 0}
						{app.rangeDuration.toFixed(1)}s selected · 8-bit YUV 4:2:0 pipeline
					{:else}
						Add a source and at least one encoded video
					{/if}
				</p>
			</section>

			{#if lengthSummary}
				<div class="alert warn">
					<TriangleAlert size={15} />
					<span>{lengthSummary}</span>
				</div>
			{/if}

			{#if app.error}
				<div class="alert">
					<CircleAlert size={15} />
					<span>{app.error}</span>
					<button type="button" onclick={() => (app.error = '')} aria-label="Dismiss">
						<X size={13} />
					</button>
				</div>
			{/if}

			{#if app.engineError}
				<div class="alert">
					<CircleAlert size={15} />
					<span>{app.engineError}</span>
				</div>
			{/if}
		</aside>

		<section class="content">
			{#if completedRuns.length > 0}
				<section class="panel chart-panel">
					<header class="chart-head">
						<div class="chart-title">
							<ChartColumn size={15} />
							<h2>Per-frame quality</h2>
						</div>
						<div class="metric-tabs">
							{#each app.availableMetrics as metric (metric.key)}
								<button
									type="button"
									class="tab"
									class:active={app.activeMetric === metric.key}
									style={`--tab-color: ${metric.color}`}
									onclick={() => (app.activeMetric = metric.key)}
								>
									{metric.label}
								</button>
							{/each}
						</div>
					</header>

					<div class="legend">
						{#each series as entry, index (entry.id)}
							<button
								type="button"
								class="legend-item"
								class:active={focused?.item.id === entry.id}
								onclick={() => app.focusRun(entry.id)}
							>
								<span class="dot" style={`background: ${entry.color}`}></span>
								<span class="legend-name" title={entry.label}>{entry.label}</span>
								<span class="legend-value mono">{legendMean(entry.id)}</span>
							</button>
						{/each}
					</div>

					{#await loadMetricChart()}
						<div class="chart-skeleton" aria-hidden="true"></div>
					{:then { default: MetricChart }}
						<MetricChart
							{series}
							metric={app.activeMetric}
							height={320}
							onhover={(index) => {
								if (index !== null) app.cursorIndex = index;
							}}
						/>
					{/await}

					<footer class="chart-foot">
						<span>Drag to zoom · double-click to reset</span>
						<span class="mono">
							frame {currentFrame ? currentFrame.i : 0} / {Math.max(0, focusedFrames.length - 1)}
						</span>
					</footer>
				</section>

				{#if focused && app.source}
					<section class="panel preview-panel">
						<header class="panel-head">
							<div class="panel-title">
								<Gauge size={15} />
								<h2>Frame inspector</h2>
							</div>
							<span class="panel-sub" title={focused.item.name}>{focused.item.name}</span>
						</header>
						{#await loadFramePreview() then { default: FramePreview }}
							<FramePreview
								sourceUrl={app.source.url}
								sourceName={app.source.name}
								encodedUrl={focused.item.url}
								encodedName={focused.item.name}
								{accent}
								frame={currentFrame}
								time={cursorTime}
								fps={focusedFps}
								metrics={app.selectedMetricKeys}
								onseek={seekTo}
							/>
						{/await}
					</section>
				{/if}

				<section class="panel results-panel">
					{#await loadResultsPanel() then { default: ResultsPanel }}
						<ResultsPanel
							runs={app.encoded.map((item) => ({ item, run: app.runs[item.id] }))}
							metrics={app.availableMetrics}
							focusedId={focused?.item.id ?? null}
							onfocus={(id) => app.focusRun(id)}
							onexportcsv={exportCsv}
							onexportsummary={exportSummary}
						/>
					{/await}
				</section>
			{:else}
				<section class="panel hero">
					<div class="hero-icon">
						<ScanLine size={26} strokeWidth={1.6} />
					</div>
					<h2>See exactly how much quality each encode lost</h2>
					<p>
						Drop a reference video and any number of encodes. FFWetrics decodes both locally, aligns
						them frame by frame and scores VMAF, PSNR, SSIM, MS-SSIM and XPSNR — no uploads, no server.
					</p>
					<ul class="hero-points">
						<li><span>01</span> Trim the intro/outro without re-encoding</li>
						<li><span>02</span> Auto-scales encodes to the source resolution</li>
						<li><span>03</span> Per-frame charts, frame inspector and CSV/JSON export</li>
					</ul>
					<div class="hero-badges">
						<span>Chromium</span>
						<span>WASM · FFmpeg 9.0.3</span>
						<span>libvmaf 3.2.0</span>
						<span>100% local</span>
					</div>
				</section>
			{/if}
		</section>
	</main>

	<footer class="footer">
		<span>FFWetrics · runs entirely in your browser · CC BY-SA 4.0</span>
		<a
			class="footer-link"
			href="https://github.com/djibe/FFWetrics"
			target="_blank"
			rel="noopener noreferrer"
		>
			<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="currentColor">
				<path
					d="M12 .5a11.5 11.5 0 0 0-3.64 22.42c.58.1.79-.25.79-.55v-2c-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.4-5.25 5.69.41.36.78 1.07.78 2.15v3.19c0 .3.21.66.8.55A11.5 11.5 0 0 0 12 .5Z"
				/>
			</svg>
			GitHub
		</a>
	</footer>
</div>

<style>
	.shell {
		max-width: 1480px;
		margin: 0 auto;
		padding: 18px 22px 48px;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 4px 2px;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 11px;
	}

	.mark {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		border-radius: 11px;
		color: var(--on-accent);
		background: linear-gradient(140deg, var(--accent), var(--violet));
		box-shadow: 0 10px 30px -12px var(--accent-glow);
	}

	.brand-copy h1 {
		margin: 0;
		font-size: 1.06rem;
		font-weight: 680;
		letter-spacing: -0.02em;
	}

	.brand-copy p {
		margin: 1px 0 0;
		font-size: 0.7rem;
		color: var(--text-dim);
	}

	.topbar-right {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.ghost {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 6px 10px;
		font-size: 0.7rem;
		color: var(--text-muted);
		background: transparent;
		border: 1px solid var(--border);
		border-radius: 999px;
		transition:
			color 120ms ease,
			border-color 120ms ease;
	}

	.ghost:hover {
		color: var(--rose);
		border-color: color-mix(in srgb, var(--rose) 35%, transparent);
	}

	.clear-project {
		justify-content: center;
		width: 100%;
		padding: 8px 10px;
	}

	.preset {
		margin-left: auto;
		padding: 3px 8px;
		font-size: 0.64rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		color: var(--text-muted);
		background: transparent;
		border: 1px solid var(--border);
		border-radius: 999px;
		transition:
			color 120ms ease,
			border-color 120ms ease;
	}

	.preset:hover:not(:disabled) {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 40%, transparent);
	}

	.preset:disabled {
		opacity: 0.45;
	}

	.layout {
		display: grid;
		grid-template-columns: 372px minmax(0, 1fr);
		gap: 18px;
		align-items: start;
	}

	.sidebar {
		position: sticky;
		top: 16px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		max-height: calc(100vh - 32px);
		overflow-y: auto;
		padding-right: 4px;
		padding-bottom: 8px;
	}

	.block {
		padding: 14px;
		display: flex;
		flex-direction: column;
		gap: 11px;
	}

	.block-head {
		display: flex;
		align-items: center;
		gap: 9px;
	}

	.block-head h2 {
		margin: 0;
		font-size: 0.73rem;
		font-weight: 640;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.step {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		font-size: 0.6rem;
		font-weight: 680;
		color: var(--accent);
		border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
		border-radius: 7px;
		background: var(--accent-soft);
	}

	.count {
		margin-left: auto;
		min-width: 20px;
		height: 20px;
		padding: 0 6px;
		display: grid;
		place-items: center;
		font-size: 0.64rem;
		font-weight: 620;
		color: var(--text-muted);
		border-radius: 999px;
		border: 1px solid var(--border);
		background: var(--panel);
	}

	.media-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 7px;
	}

	.field-note {
		margin: 0;
		font-size: 0.68rem;
		color: var(--text-dim);
	}

	.run-panel {
		padding: 14px;
		display: flex;
		flex-direction: column;
		gap: 9px;
	}

	.primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 100%;
		padding: 12px 16px;
		font-size: 0.84rem;
		font-weight: 620;
		letter-spacing: 0.01em;
		color: var(--on-accent);
		background: linear-gradient(135deg, var(--accent), var(--accent-bright));
		border: none;
		border-radius: 10px;
		box-shadow: var(--primary-glow);
		transition:
			transform 120ms ease,
			filter 120ms ease;
	}

	.primary:hover:not(:disabled) {
		filter: brightness(1.06);
	}

	.primary:active:not(:disabled) {
		transform: translateY(1px);
	}

	.primary:disabled {
		opacity: 0.45;
		box-shadow: none;
	}

	.primary.cancel {
		color: var(--rose);
		background: var(--rose-soft);
		border: 1px solid color-mix(in srgb, var(--rose) 40%, transparent);
		box-shadow: none;
	}

	.run-note {
		margin: 0;
		text-align: center;
		font-size: 0.67rem;
		color: var(--text-dim);
	}

	.run-progress {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.run-progress-head {
		display: flex;
		justify-content: space-between;
		font-size: 0.7rem;
		color: var(--text-muted);
	}

	.bar {
		height: 5px;
		border-radius: 999px;
		background: var(--panel);
		overflow: hidden;
	}

	.bar-fill {
		height: 100%;
		border-radius: 999px;
		background: linear-gradient(90deg, var(--accent), var(--violet));
		transition: width 240ms ease;
	}

	.alert {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 10px 11px;
		font-size: 0.73rem;
		line-height: 1.4;
		color: var(--rose);
		background: var(--rose-soft);
		border: 1px solid color-mix(in srgb, var(--rose) 28%, transparent);
		border-radius: var(--radius-sm);
	}

	.alert.warn {
		color: var(--amber);
		background: var(--amber-soft);
		border-color: color-mix(in srgb, var(--amber) 28%, transparent);
	}

	.alert span {
		flex: 1;
	}

	.alert button {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: none;
		background: transparent;
		color: inherit;
		border-radius: 5px;
	}

	.alert button:hover {
		background: color-mix(in srgb, var(--rose) 18%, transparent);
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
	}

	.chart-panel,
	.preview-panel,
	.results-panel {
		padding: 16px;
	}

	.chart-skeleton {
		height: 320px;
		border-radius: var(--radius-sm);
		background: linear-gradient(180deg, var(--panel-2), var(--panel));
	}

	.chart-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 12px;
	}

	.chart-title,
	.panel-title {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted);
	}

	.chart-title h2,
	.panel-title h2 {
		margin: 0;
		font-size: 0.78rem;
		font-weight: 640;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.metric-tabs {
		display: inline-flex;
		gap: 4px;
		padding: 3px;
		border-radius: 9px;
		background: var(--panel);
		border: 1px solid var(--border);
	}

	.tab {
		padding: 5px 11px;
		font-size: 0.7rem;
		font-weight: 580;
		color: var(--text-dim);
		background: transparent;
		border: none;
		border-radius: 6px;
		transition:
			color 120ms ease,
			background 120ms ease;
	}

	.tab:hover {
		color: var(--text-muted);
	}

	.tab.active {
		color: var(--tab-color);
		background: color-mix(in srgb, var(--tab-color) 14%, transparent);
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 6px;
	}

	.legend-item {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 4px 9px;
		font-size: 0.7rem;
		color: var(--text-muted);
		background: transparent;
		border: 1px solid transparent;
		border-radius: 7px;
		transition:
			background 120ms ease,
			border-color 120ms ease;
	}

	.legend-item:hover {
		background: var(--panel-2);
	}

	.legend-item.active {
		border-color: var(--border);
		background: var(--panel-2);
	}

	.dot {
		width: 8px;
		height: 8px;
		flex: none;
		border-radius: 50%;
	}

	.legend-name {
		max-width: 220px;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.legend-value {
		color: var(--text);
		font-weight: 600;
	}

	.chart-foot {
		display: flex;
		justify-content: space-between;
		margin-top: 8px;
		font-size: 0.66rem;
		color: var(--text-dim);
	}

	.panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 12px;
	}

	.panel-sub {
		max-width: 55%;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: 0.7rem;
		color: var(--text-dim);
	}

	.hero {
		padding: 42px 34px;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 14px;
		min-height: 460px;
		justify-content: center;
	}

	.hero-icon {
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		margin-bottom: 4px;
		border-radius: 16px;
		color: var(--accent);
		background: var(--accent-soft);
		border: 1px solid color-mix(in srgb, var(--accent) 24%, transparent);
	}

	.hero h2 {
		margin: 0;
		max-width: 560px;
		font-size: 1.6rem;
		font-weight: 660;
		line-height: 1.25;
		letter-spacing: -0.025em;
	}

	.hero p {
		margin: 0;
		max-width: 580px;
		font-size: 0.85rem;
		line-height: 1.6;
		color: var(--text-muted);
	}

	.hero-points {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.hero-points li {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 0.79rem;
		color: var(--text-muted);
	}

	.hero-points span {
		display: grid;
		place-items: center;
		width: 24px;
		height: 20px;
		font-size: 0.58rem;
		font-weight: 680;
		color: var(--violet);
		border-radius: 6px;
		background: var(--violet-soft);
	}

	.hero-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
		margin-top: 10px;
	}

	.hero-badges span {
		padding: 4px 9px;
		font-size: 0.66rem;
		color: var(--text-dim);
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--panel-2);
	}

	.footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 12px 4px 0;
		font-size: 0.68rem;
		color: var(--text-dim);
		border-top: 1px solid var(--border);
	}

	.footer-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-dim);
		text-decoration: none;
		transition: color 120ms ease;
	}

	.footer-link:hover {
		color: var(--text);
	}

	@media (max-width: 1080px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
		}

		.sidebar {
			position: static;
			max-height: none;
			overflow: visible;
			padding-right: 0;
		}
	}

	@media (max-width: 640px) {
		.shell {
			padding: 14px 12px 32px;
		}

		.topbar {
			flex-wrap: nowrap;
		}

		.brand {
			min-width: 0;
		}

		.topbar-right {
			margin-left: auto;
			min-width: 0;
		}

		/* Phones: surface the empty-state hero above the sidebar. */
		.content {
			display: contents;
		}

		.hero {
			padding: 28px 20px;
			order: -1;
		}

		.hero h2 {
			font-size: 1.3rem;
		}

		.brand-copy p {
			display: none;
		}
	}
</style>
