<script lang="ts">
	import { Braces, Download, TableProperties, Timer, TriangleAlert } from '@lucide/svelte';
	import { computeStats, statsFor } from '#lib/metrics';
	import {
		formatBytes,
		formatFps,
		formatFrameInterval,
		formatInt,
		formatMetricValue,
		formatMilliseconds,
		pct
	} from '#lib/format';
	import type { AnalysisTiming, MediaItem, MetricKey, RunState } from '#lib/types';
	import type { MetricDefinition } from '#lib/metrics';

	interface Props {
		runs: Array<{ item: MediaItem; run: RunState }>;
		metrics: MetricDefinition[];
		focusedId: string | null;
		onfocus: (id: string) => void;
		onexportcsv: () => void;
		onexportsummary: () => void;
	}

	let { runs, metrics, focusedId, onfocus, onexportcsv, onexportsummary }: Props = $props();

	const STAGE_ROWS: Array<{ key: keyof AnalysisTiming; label: string }> = [
		{ key: 'probeMs', label: 'Probe streams' },
		{ key: 'openMs', label: 'Open decoders' },
		{ key: 'setupMs', label: 'Init libvmaf' },
		{ key: 'decodeRefMs', label: 'Decode reference' },
		{ key: 'decodeDistMs', label: 'Decode encoded' },
		{ key: 'scaleMs', label: 'Convert to YUV 4:2:0' },
		{ key: 'ssimulacra2Ms', label: 'Compute SSIMULACRA2' },
		{ key: 'butteraugliMs', label: 'Compute Butteraugli' },
		{ key: 'xpsnrMs', label: 'Compute XPSNR' },
		{ key: 'fetchWaitMs', label: 'Wait for VMAF pool' },
		{ key: 'enqueueMs', label: 'Queue VMAF frames' },
		{ key: 'flushMs', label: 'VMAF flush' },
		{ key: 'scoreMs', label: 'Read scores' },
		{ key: 'jsonMs', label: 'Build frame JSON' }
	];

	const completed = $derived(
		runs.filter((entry) => entry.run.status === 'done' && entry.run.result)
	);

	const allWarnings = $derived(
		Array.from(
			new Set(completed.flatMap((entry) => entry.run.result?.warnings ?? []))
		)
	);

	const focusedEntry = $derived(
		completed.find((entry) => entry.item.id === focusedId) ?? completed[0] ?? null
	);
	const focusedResult = $derived(focusedEntry?.run.result ?? null);
	const timing = $derived(focusedResult?.timing ?? null);

	const timingFps = $derived.by(() => {
		if (!focusedResult || !timing || timing.totalMs <= 0) return null;
		return (focusedResult.decodedFrames / timing.totalMs) * 1000;
	});

	const stageRows = $derived.by(() => {
		const value = timing;
		if (!value) return [];
		const total = value.totalMs > 0 ? value.totalMs : 0;
		return STAGE_ROWS.map((row) => ({
			...row,
			ms: value[row.key],
			share: pct(value[row.key], total)
		}));
	});

	const otherMs = $derived.by(() => {
		if (!timing) return 0;
		const accounted = stageRows.reduce((sum, row) => sum + row.ms, 0);
		return Math.max(0, timing.totalMs - accounted);
	});

	const diagnostics = $derived.by(() => {
		const entry = focusedEntry;
		const result = entry?.run.result;
		if (!entry || !result?.timing) return null;
		return { entry, result, timing: result.timing };
	});

	function metricStats(run: RunState, key: MetricKey) {
		if (!run.result) return null;
		return statsFor(run.result, key);
	}

	function runMean(run: RunState): number {
		if (!run.result) return Number.NaN;
		const scores = run.result.frames.map((frame) => frame.vmaf).filter((v): v is number => v !== null);
		if (scores.length === 0) return Number.NaN;
		return computeStats(scores).mean;
	}

	function fileName(item: MediaItem): string {
		return item.name.replace(/\.[^.]+$/, '');
	}
</script>

<section class="results">
	<header class="head">
		<div>
			<h2>Results</h2>
			<p>
				{completed.length} of {runs.length} encoded videos scored
				{#if focusedResult && focusedResult.frameStep > 1}
					· {formatFrameInterval(focusedResult.frameStep)}
				{/if}
			</p>
		</div>
		<div class="actions">
			<button type="button" onclick={onexportcsv} disabled={completed.length === 0}>
				<TableProperties size={14} />
				Per-frame CSV
			</button>
			<button type="button" onclick={onexportsummary} disabled={completed.length === 0}>
				<Braces size={14} />
				Summary JSON
			</button>
		</div>
	</header>

	{#if completed.length === 0}
		<div class="empty">
			<Download size={18} />
			<p>No results yet. Add an encoded video and run the comparison.</p>
		</div>
	{:else}
		<div class="table-scroll">
			<table>
				<thead>
					<tr>
						<th class="run-col">Encoded</th>
						{#each metrics as metric (metric.key)}
							{#if completed.some((entry) => (entry.run.result?.frames.length ?? 0) > 0)}
								<th colspan="3" style={`--metric-color: ${metric.color}`}>
									{metric.label}{#if metric.unit}<span class="unit"> {metric.unit}</span>{/if}
								</th>
							{/if}
						{/each}
						<th class="frames-col">Frames</th>
					</tr>
					<tr class="subhead">
						<th></th>
						{#each metrics as metric (metric.key)}
							<th>mean</th>
							<th>min</th>
							<th>max</th>
						{/each}
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each completed as entry (entry.item.id)}
						{const stats = $derived(metrics.map((metric) => metricStats(entry.run, metric.key)))}
						<tr
							class={{ focused: focusedId === entry.item.id }}
							onclick={() => onfocus(entry.item.id)}
						>
							<td class="run-col">
								<span class="run-name" title={entry.item.name}>{fileName(entry.item)}</span>
								{#if entry.run.result?.model}
									<span class="model">{entry.run.result.model}</span>
								{/if}
							</td>
							{#each stats as stat, index (metrics[index].key)}
								{#if stat && stat.count > 0}
									<td class="metric mean" style={`--metric-color: ${metrics[index].color}`}>
										{formatMetricValue(stat.mean, metrics[index].digits)}
									</td>
									<td class="metric dim">{formatMetricValue(stat.min, metrics[index].digits)}</td>
									<td class="metric dim">{formatMetricValue(stat.max, metrics[index].digits)}</td>
								{:else}
									<td class="metric dim">—</td>
									<td class="metric dim">—</td>
									<td class="metric dim">—</td>
								{/if}
							{/each}
							<td class="frames-col mono">{formatInt(entry.run.result?.frames.length ?? 0)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		{#if allWarnings.length > 0}
			<div class="warnings">
				<div class="warn-title">
					<TriangleAlert size={13} />
					<span>Notices</span>
				</div>
				<ul>
					{#each allWarnings as warning, index (index)}
						<li>{warning}</li>
					{/each}
				</ul>
			</div>
		{/if}

		{#if diagnostics}
			{const diag = $derived(diagnostics)}
			<details class="diagnostics">
				<summary>
					<span class="diag-title"><Timer size={13} /><span>Run details</span></span>
					<span class="diag-summary mono">
						{formatMilliseconds(diag.timing.totalMs)}
						{#if timingFps !== null} · {formatFps(timingFps)}{/if}
					</span>
				</summary>
				<div class="diag-body">
					<div class="diag-meta">
						<span class="diag-file" title={diag.entry.item.name}>{fileName(diag.entry.item)}</span>
						<span class="mono">{diag.result.threads} threads</span>
						<span class="mono">{formatFrameInterval(diag.result.frameStep)}</span>
						<span class="mono">heap peak {formatBytes(diag.timing.heapPeakBytes)}</span>
						{#if diag.result.xpsnrAverage != null}
							<span class="mono" title="Pooled luma XPSNR over the reported frames (sqrt-mean-root)">
								pooled XPSNR {formatMetricValue(diag.result.xpsnrAverage, 2)} dB
							</span>
						{/if}
					</div>
					<ul class="diag-stages">
						{#each stageRows as row (row.key)}
							<li>
								<span class="diag-label">{row.label}</span>
								<span class="diag-value mono">
									{formatMilliseconds(row.ms)} · {row.share.toFixed(0)}%
								</span>
								<span class="diag-bar"><span style={`width: ${Math.max(0, row.share)}%`}></span></span>
							</li>
						{/each}
						{#if otherMs >= 1}
							{const otherShare = $derived(pct(otherMs, diag.timing.totalMs))}
							<li>
								<span class="diag-label">Other</span>
								<span class="diag-value mono">
									{formatMilliseconds(otherMs)} · {otherShare.toFixed(0)}%
								</span>
								<span class="diag-bar"><span style={`width: ${otherShare}%`}></span></span>
							</li>
						{/if}
					</ul>
					<p class="diag-note">
						"Wait for VMAF pool" is decoder backpressure: high means feature extraction is the
						bottleneck, while high decode time points at software decoding.
					</p>
				</div>
			</details>
		{/if}
	{/if}
</section>

<style>
	.results {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	h2 {
		margin: 0;
		font-size: 0.82rem;
		font-weight: 640;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.head p {
		margin: 3px 0 0;
		font-size: 0.72rem;
		color: var(--text-dim);
	}

	.actions {
		display: flex;
		gap: 7px;
	}

	.actions button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		font-size: 0.72rem;
		font-weight: 540;
		border-radius: 8px;
		border: 1px solid var(--border);
		background: var(--panel-2);
		color: var(--text-muted);
		transition:
			color 120ms ease,
			border-color 120ms ease,
			background 120ms ease;
	}

	.actions button:hover:not(:disabled) {
		color: var(--text);
		border-color: var(--border-strong);
		background: var(--panel-3);
	}

	.actions button:disabled {
		opacity: 0.4;
	}

	.empty {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 18px;
		border-radius: var(--radius-sm);
		border: 1px dashed var(--border);
		color: var(--text-dim);
		font-size: 0.78rem;
	}

	.empty p {
		margin: 0;
	}

	.table-scroll {
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.76rem;
	}

	thead th {
		padding: 5px 10px;
		text-align: right;
		font-weight: 600;
		font-size: 0.64rem;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--text-dim);
		white-space: nowrap;
		border-bottom: 1px solid var(--border);
	}

	thead th[colspan] {
		color: var(--metric-color);
		text-align: center;
		padding-bottom: 2px;
	}

	thead th .unit {
		font-weight: 500;
		opacity: 0.6;
	}

	.subhead th {
		border-bottom: 1px solid var(--border-strong);
		padding-top: 0;
		font-size: 0.6rem;
	}

	tbody tr {
		cursor: pointer;
		transition: background 110ms ease;
	}

	tbody tr:hover {
		background: var(--surface-hover);
	}

	tbody tr.focused {
		background: var(--row-focus);
	}

	tbody td {
		padding: 8px 10px;
		border-bottom: 1px solid var(--border);
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	tbody tr:last-child td {
		border-bottom: none;
	}

	.run-col {
		text-align: left !important;
		max-width: 240px;
	}

	.run-name {
		display: block;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-weight: 560;
		color: var(--text);
	}

	.model {
		display: block;
		margin-top: 2px;
		font-size: 0.62rem;
		color: var(--text-dim);
		font-family: var(--font-mono);
	}

	.metric.mean {
		color: var(--metric-color);
		font-weight: 640;
	}

	.metric.dim {
		color: var(--text-muted);
	}

	.frames-col {
		color: var(--text-dim);
	}

	.warnings {
		padding: 10px 12px;
		border-radius: var(--radius-sm);
		background: var(--amber-soft);
		border: 1px solid color-mix(in srgb, var(--amber) 25%, transparent);
	}

	.warn-title {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.66rem;
		font-weight: 640;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--amber);
	}

	.warnings ul {
		margin: 6px 0 0;
		padding-left: 16px;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.warnings li {
		font-size: 0.72rem;
		line-height: 1.4;
		color: color-mix(in srgb, var(--amber) 65%, var(--text));
	}

	.diagnostics {
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--panel-2);
	}

	.diagnostics summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 11px;
		cursor: pointer;
		list-style: none;
		color: var(--text-muted);
	}

	.diagnostics summary::-webkit-details-marker {
		display: none;
	}

	.diag-title {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.68rem;
		font-weight: 620;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.diag-summary {
		font-size: 0.68rem;
		color: var(--text-dim);
	}

	.diag-body {
		display: flex;
		flex-direction: column;
		gap: 9px;
		padding: 0 11px 11px;
	}

	.diag-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		font-size: 0.68rem;
		color: var(--text-dim);
	}

	.diag-file {
		max-width: 260px;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: var(--text-muted);
	}

	.diag-stages {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.diag-stages li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 3px 10px;
		align-items: baseline;
	}

	.diag-label {
		font-size: 0.7rem;
		color: var(--text-muted);
	}

	.diag-value {
		font-size: 0.68rem;
		color: var(--text-dim);
		white-space: nowrap;
	}

	.diag-bar {
		grid-column: 1 / -1;
		height: 3px;
		border-radius: 999px;
		background: var(--panel);
		overflow: hidden;
	}

	.diag-bar span {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: linear-gradient(90deg, var(--accent), var(--violet));
	}

	.diag-note {
		margin: 0;
		font-size: 0.66rem;
		line-height: 1.4;
		color: var(--text-dim);
	}
</style>
