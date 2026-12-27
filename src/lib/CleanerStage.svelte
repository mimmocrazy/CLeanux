<script lang="ts">
	import { onMount } from 'svelte';
	import DiskSlab from './DiskSlab.svelte';
	import { primaryFilesystemFor } from './homeMetrics';
	import { cleanerStage } from './stores/cleanerStage.svelte';
	import { diskShape } from './stores/diskShape.svelte';
	import {
		cleanupScan,
		devCacheScan,
		ensureScanned,
		filesystemsScan,
		largeFilesScan,
		leftoversScan
	} from './stores/scans.svelte';
	import type { TabId } from './types';
	import { FREED, cleanupGroupsFor, diskModelFor, toneOfGroup, type ItemGroup } from './viz/diskModel';

	/**
	 * Phase 64 — the slab at the head of the Cleaner: the same disk as on Home, moved in.
	 *
	 * On the four tabs that list files the camera is inside the slice those files make up, one
	 * piece per file, and pressing a piece ticks its row. On Packages and Configs, whose rows are
	 * packages and not files, it stands back and shows the whole disk; the slice is then the way
	 * into the first tab. Nothing is drawn until the disk's own size is known.
	 */
	interface Props {
		section: string;
		onNavigate?: (tab: TabId) => void;
	}

	const { section, onNavigate = () => {} }: Props = $props();

	const filesystems = $derived(Array.isArray(filesystemsScan.result) ? filesystemsScan.result : null);
	const listsFiles = $derived(['cache', 'dev', 'leftovers', 'bigfiles'].includes(section));

	const groups = $derived.by<ItemGroup[]>(() => {
		const group = (key: string, items: ItemGroup['items']) => ({ key, tone: toneOfGroup(key), items });
		if (section === 'dev') {
			const report = devCacheScan.result;
			return report ? [group('rust', report.rust), group('node', report.node), group('python', report.python)] : [];
		}
		if (section === 'leftovers') {
			const report = leftoversScan.result;
			return report ? [group('snap', report.snap), group('flatpak', report.flatpak)] : [];
		}
		if (section === 'bigfiles') return largeFilesScan.result ? [group('bigfiles', largeFilesScan.result)] : [];
		return cleanupGroupsFor(cleanupScan.result);
	});

	const model = $derived(
		filesystems === null
			? null
			: diskModelFor(primaryFilesystemFor(filesystems), filesystems, groups, diskShape.scan, !listsFiles, diskShape.inside, diskShape.removed)
	);
	const inside = $derived(listsFiles && (model?.bands.some((band) => band.id === FREED) ?? false));

	function pick({ band, ids }: { band: string; ids: string[] }) {
		if (inside) cleanerStage.toggle?.(ids);
		else if (band === FREED) onNavigate('cleaner');
		else onNavigate('disk');
	}

	onMount(() => {
		void ensureScanned(filesystemsScan, 'list_filesystems');
		if (diskShape.scan === null) void diskShape.read();
	});
</script>

{#if model}
	<div class="cleaner-stage" class:back={!inside} data-testid="cleaner-stage">
		<DiskSlab
			{model}
			view={inside ? 'slice' : 'disk'}
			selected={cleanerStage.selected}
			hot={cleanerStage.hot}
			onHot={(id) => (cleanerStage.hot = id)}
			onPick={pick}
		/>
	</div>
{/if}

<style>
	.cleaner-stage {
		height: 7rem;
		transition: margin-top var(--motion-slow) var(--ease-standard);
	}

	/* Standing back, the slice carries its caption above the slab: room for it under the headline. */
	.back {
		margin-top: var(--space-5);
	}

	@media (max-width: 52rem) {
		.cleaner-stage {
			height: 5.5rem;
			/* A ticked piece stands proud of the slab, and the headline is just above. */
			margin-top: var(--space-3);
		}

		.back {
			margin-top: calc(var(--space-5) + var(--space-4));
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.cleaner-stage {
			transition: none;
		}
	}
</style>
