<script lang="ts">
	import { RotateCcw } from '@lucide/svelte';
	import { formatDuration } from '#lib/format';

	interface Props {
		duration: number;
		start: number;
		end: number;
		disabled?: boolean;
		onchange: (start: number, end: number) => void;
		onreset: () => void;
	}

	let { duration, start, end, disabled = false, onchange, onreset }: Props = $props();

	const max = $derived(Math.max(duration, 0.001));
	const startPct = $derived((start / max) * 100);
	const endPct = $derived((end / max) * 100);
	const hasRange = $derived(duration > 0);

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

	<div class="ranges">
		<input
			type="range"
			min="0"
			max={max}
			step="0.05"
			value={start}
			{disabled}
			aria-label="Start time"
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
