<script lang="ts">
	import { formatFrameInterval } from '#lib/format';

	interface Props {
		step: number;
		disabled?: boolean;
		onchange: (step: number) => void;
	}

	let { step, disabled = false, onchange }: Props = $props();

	const OPTIONS = [1, 2, 3, 4, 5];
</script>

<div class="sampling">
	<div class="row">
		<label for="frame-step">Frame sampling</label>
		<select
			id="frame-step"
			aria-label="Frame sampling interval"
			value={step}
			{disabled}
			onchange={(event) => onchange(Number(event.currentTarget.value))}
		>
			{#each OPTIONS as value (value)}
				<option value={value}>{formatFrameInterval(value)}</option>
			{/each}
		</select>
	</div>
	{#if step > 1}
		<p class="note">
			Only {formatFrameInterval(step)} is scored. libvmaf notes that even intervals can be less
			accurate because VMAF's motion term relies on consecutive frames.
		</p>
	{/if}
</div>

<style>
	.sampling {
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding-top: 10px;
		border-top: 1px solid var(--border);
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	label {
		font-size: 0.68rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	select {
		min-width: 148px;
		padding: 5px 8px;
		font-size: 0.74rem;
		color: var(--text);
		background: var(--panel-2);
		border: 1px solid var(--border);
		border-radius: 8px;
	}

	select:disabled {
		opacity: 0.55;
	}

	.note {
		margin: 0;
		font-size: 0.66rem;
		line-height: 1.4;
		color: var(--text-dim);
	}
</style>
