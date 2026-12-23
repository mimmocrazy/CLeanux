<script lang="ts">
	import App from '../../App.svelte';
	import { vitalsRefresh } from '../../lib/stores/vitalsRefresh.svelte';
	import { registerApp, seedHistory, seedStream } from './appFixtures';

	/** Phase 64: the shipped application, whole, on an invented machine. */
	registerApp();
	seedHistory(vitalsRefresh);
	if (new URLSearchParams(location.search).get('history') === 'full') seedStream();
</script>

<App />
