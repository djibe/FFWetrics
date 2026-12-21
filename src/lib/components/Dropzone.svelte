<script lang="ts">
	import { Upload } from '@lucide/svelte';
	import type { Snippet } from 'svelte';

	interface Props {
		label: string;
		hint?: string;
		multiple?: boolean;
		disabled?: boolean;
		compact?: boolean;
		accept?: string;
		onfiles: (files: File[]) => void;
		children?: Snippet;
	}

	let {
		label,
		hint,
		multiple = false,
		disabled = false,
		compact = false,
		accept = 'video/*,.mkv,.m4v,.mov,.ts,.m2ts,.avi,.webm,.mp4',
		onfiles,
		children
	}: Props = $props();

	let dragging = $state(false);
	let input: HTMLInputElement;

	function handleFiles(list: FileList | null) {
		if (!list || list.length === 0) return;
		const files = Array.from(list);
		onfiles(multiple ? files : files.slice(0, 1));
		if (input) input.value = '';
	}

	function onDrop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		if (disabled) return;
		handleFiles(event.dataTransfer?.files ?? null);
	}

	function onDragOver(event: DragEvent) {
		event.preventDefault();
		if (!disabled) dragging = true;
	}

	function onDragLeave(event: DragEvent) {
		const target = event.currentTarget as HTMLElement;
		if (event.relatedTarget && target.contains(event.relatedTarget as Node)) return;
		dragging = false;
	}
</script>

<label
	class="dropzone"
	class:dragging
	class:compact
	class:disabled
	ondrop={onDrop}
	ondragover={onDragOver}
	ondragleave={onDragLeave}
>
	<input
		bind:this={input}
		type="file"
		{accept}
		{multiple}
		{disabled}
		onchange={(event) => handleFiles(event.currentTarget.files)}
	/>
	<div class="icon">
		<Upload size={compact ? 16 : 20} strokeWidth={1.8} />
	</div>
	<div class="text">
		<span class="label">{label}</span>
		{#if hint}<span class="hint">{hint}</span>{/if}
	</div>
	{#if children}
		<div class="extra">{@render children()}</div>
	{/if}
</label>

<style>
	.dropzone {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		padding: 16px;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-sm);
		background: var(--input-bg);
		color: var(--text-muted);
		transition:
			border-color 140ms ease,
			background 140ms ease,
			color 140ms ease;
		cursor: pointer;
	}

	.dropzone.compact {
		padding: 11px 12px;
	}

	.dropzone:hover:not(.disabled) {
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
		background: var(--dropzone-hover-bg);
		color: var(--text);
	}

	.dropzone.dragging {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--text);
	}

	.dropzone.disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}

	.icon {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		flex: none;
		border-radius: 10px;
		border: 1px solid var(--border);
		background: var(--panel-3);
		color: var(--accent);
	}

	.compact .icon {
		width: 28px;
		height: 28px;
		border-radius: 8px;
	}

	.text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.label {
		color: var(--text);
		font-size: 0.86rem;
		font-weight: 560;
	}

	.hint {
		font-size: 0.74rem;
		color: var(--text-dim);
	}

	.extra {
		margin-left: auto;
	}
</style>
