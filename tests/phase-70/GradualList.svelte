<script lang="ts">
	import { gradual } from '../../src/lib/gradual.svelte';

	const { total }: { total: number } = $props();
	const list = gradual(() => total);
</script>

<ul>
	{#each Array.from({ length: Math.min(total, list.room) }, (_, index) => index) as index (index)}<li>{index}</li>{/each}
</ul>
