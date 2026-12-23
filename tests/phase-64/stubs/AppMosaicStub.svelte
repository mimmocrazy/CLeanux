<script lang="ts">
	/** Stands in for `AppMosaic`, whose tiles live on a canvas the test DOM does not draw. */
	interface Props {
		apps: readonly { id: string }[];
		hot?: string | null;
		onHot?: (id: string | null) => void;
		onPick?: (id: string) => void;
	}
	const { apps, hot = null, onHot = () => {}, onPick = () => {} }: Props = $props();
</script>

<div data-testid="mosaic" data-hot={hot}>
	{#each apps as { id } (id)}
		<button data-tile={id} onpointerenter={() => onHot(id)} onclick={() => onPick(id)}>tile {id}</button>
	{/each}
</div>
