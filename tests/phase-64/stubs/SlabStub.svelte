<script lang="ts">
	/** Stands in for `DiskSlab`, whose pieces live on a canvas the test DOM does not draw. */
	import type { DiskModel } from '../../../src/lib/viz/diskModel';

	interface Props {
		model: DiskModel | null;
		view?: string;
		selected?: ReadonlySet<string>;
		hot?: string | null;
		onHot?: (id: string | null) => void;
		onPick?: (pick: { band: string; ids: string[] }) => void;
	}
	const { model, view = 'disk', selected = new Set(), hot = null, onHot = () => {}, onPick = () => {} }: Props = $props();
</script>

<div data-testid="slab" data-view={view} data-total={model?.total} data-hot={hot}>
	{#each model?.bands ?? [] as band (band.id)}
		<button data-band={band.id} onclick={() => onPick({ band: band.id, ids: [] })}>band {band.id}</button>
		{#each band.pieces ?? [] as piece (piece.id)}
			<button
				data-piece={piece.id}
				data-lifted={selected.has(piece.id)}
				onpointerenter={() => onHot(piece.id)}
				onpointerleave={() => onHot(null)}
				onclick={() => onPick({ band: band.id, ids: [piece.id] })}>piece {piece.id}</button
			>
		{/each}
	{/each}
</div>
