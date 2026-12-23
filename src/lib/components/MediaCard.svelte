<script lang="ts">
	import { LoaderCircle, Film, TriangleAlert, Trash2 } from '@lucide/svelte';
	import { formatBytes, formatDuration, formatFps, formatInt, formatResolution } from '#lib/format';
	import type { MediaItem, RunState } from '#lib/types';

	interface Props {
		item: MediaItem;
		kind: 'source' | 'encoded';
		color?: string;
		run?: RunState;
		warning?: string;
		focused?: boolean;
		onremove?: () => void;
		onfocus?: () => void;
	}

	let { item, kind, color, run, warning, focused = false, onremove, onfocus }: Props = $props();

	const statusLabel = $derived.by(() => {
		if (kind === 'source') return 'Source';
		switch (run?.status) {
			case 'running':
				return 'Analyzing';
			case 'done':
				return 'Done';
			case 'error':
				return 'Failed';
			case 'cancelled':
				return 'Cancelled';
			default:
				return 'Ready';
		}
	});
</script>

<button
	type="button"
	class={[
		'card',
		{ focused, clickable: kind === 'encoded' && run?.status === 'done' }
	]}
	onclick={() => kind === 'encoded' && run?.status === 'done' && onfocus?.()}
	style={color ? `--card-accent: ${color}` : undefined}
>
	<div class="stripe"></div>
	<div class="thumb">
		{#if item.probeState === 'pending'}
			<LoaderCircle size={18} class="spin" />
		{:else if item.probeState === 'error'}
			<TriangleAlert size={18} />
		{:else}
			<Film size={18} />
		{/if}
	</div>

	<div class="body">
		<div class="topline">
			<span class="name" title={item.name}>{item.name}</span>
			<span class="badge" data-status={run?.status ?? 'idle'}>{statusLabel}</span>
		</div>

		{#if item.probeState === 'error'}
			<p class="error">{item.probeError ?? 'Could not read video'}</p>
		{:else}
			<div class="meta">
				<span>{formatResolution(item.width, item.height)}</span>
				<span class="dot">·</span>
				<span>{formatDuration(item.duration ?? 0, true)}</span>
				<span class="dot">·</span>
				<span>{formatBytes(item.size)}</span>
			</div>
			{#if item.exact}
				<div class="meta sub">
					<span>{item.exact.codec}</span>
					<span class="dot">·</span>
					<span>{formatFps(item.exact.fps)}</span>
					{#if item.exact.frames > 0}
						<span class="dot">·</span>
						<span>{formatInt(item.exact.frames)} frames</span>
					{/if}
					<span class="dot">·</span>
					<span>{item.exact.pixelFormat}</span>
				</div>
			{/if}
		{/if}

		{#if warning}
			<p class="warning">
				<TriangleAlert size={12} />
				<span>{warning}</span>
			</p>
		{/if}

		{#if run?.status === 'running'}
			<div class="progress">
				<div class="fill" style={`width: ${Math.max(2, run.progress * 100).toFixed(1)}%`}></div>
			</div>
		{/if}
		{#if run?.status === 'error' && run.error}
			<p class="error">{run.error}</p>
		{/if}
	</div>

	{#if onremove}
		<span
			class="remove"
			role="button"
			tabindex="0"
			aria-label={`Remove ${item.name}`}
			onclick={(event) => {
				event.stopPropagation();
				onremove();
			}}
			onkeydown={(event) => {
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					event.stopPropagation();
					onremove();
				}
			}}
		>
			<Trash2 size={15} />
		</span>
	{/if}
</button>

<style>
	.card {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 11px;
		width: 100%;
		padding: 12px 12px 12px 14px;
		overflow: hidden;
		text-align: left;
		color: var(--text);
		background: var(--panel-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		transition:
			border-color 140ms ease,
			background 140ms ease,
			transform 140ms ease;
	}

	.card.clickable {
		cursor: pointer;
	}

	.card.clickable:hover {
		border-color: var(--border-strong);
		background: var(--panel-3);
	}

	.card.focused {
		border-color: color-mix(in srgb, var(--card-accent, var(--accent)) 55%, var(--border));
		background: color-mix(in srgb, var(--card-accent, var(--accent)) 5%, var(--panel-3));
	}

	.stripe {
		position: absolute;
		inset: 0 auto 0 0;
		width: 3px;
		background: var(--card-accent, var(--accent));
		opacity: 0.85;
	}

	.thumb {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		flex: none;
		border-radius: 9px;
		background: var(--panel);
		border: 1px solid var(--border);
		color: var(--card-accent, var(--accent));
	}

	.body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.topline {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: 0.83rem;
		font-weight: 560;
	}

	.badge {
		flex: none;
		font-size: 0.62rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		font-weight: 640;
		padding: 2px 6px;
		border-radius: 999px;
		color: var(--text-dim);
		background: var(--panel);
		border: 1px solid var(--border);
	}

	.badge[data-status='running'] {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 35%, transparent);
		background: var(--accent-soft);
	}

	.badge[data-status='done'] {
		color: var(--green);
		border-color: color-mix(in srgb, var(--green) 35%, transparent);
		background: var(--green-soft);
	}

	.badge[data-status='error'] {
		color: var(--rose);
		border-color: color-mix(in srgb, var(--rose) 35%, transparent);
		background: var(--rose-soft);
	}

	.badge[data-status='cancelled'] {
		color: var(--amber);
		border-color: color-mix(in srgb, var(--amber) 35%, transparent);
		background: var(--amber-soft);
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		font-size: 0.72rem;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	.meta.sub {
		color: var(--text-dim);
		font-size: 0.68rem;
	}

	.dot {
		color: var(--text-dim);
	}

	.error {
		margin: 2px 0 0;
		font-size: 0.71rem;
		line-height: 1.35;
		color: var(--rose);
	}

	.warning {
		display: flex;
		align-items: flex-start;
		gap: 5px;
		margin: 2px 0 0;
		font-size: 0.71rem;
		line-height: 1.35;
		color: var(--amber);
	}

	.warning span {
		flex: 1;
		min-width: 0;
	}

	.warning :global(svg) {
		flex: none;
		margin-top: 1px;
	}

	.progress {
		position: relative;
		margin-top: 4px;
		height: 3px;
		border-radius: 999px;
		overflow: hidden;
		background: var(--panel);
	}

	.fill {
		height: 100%;
		border-radius: 999px;
		background: linear-gradient(90deg, var(--accent), var(--violet));
		transition: width 220ms ease;
	}

	.remove {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		flex: none;
		border-radius: 7px;
		color: var(--text-dim);
		transition:
			color 120ms ease,
			background 120ms ease;
	}

	.remove:hover {
		color: var(--rose);
		background: var(--rose-soft);
	}

	:global(.spin) {
		animation: fw-spin 0.9s linear infinite;
	}
</style>
