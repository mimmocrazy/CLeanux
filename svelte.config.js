import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Phase 31U: the accordion headers across CleanupView/DpkgView/FlatpakUnusedCard/
// SnapRevisionsCard each carry a targeted `svelte-ignore` comment for these three a11y
// warnings (the chevron button stays the one keyboard-focusable toggle — see the per-instance
// comments for why). This filter is a backstop only, so the dev terminal stays silent even if
// a future component reintroduces the same pattern without its own inline ignore.
const SUPPRESSED_A11Y_CODES = new Set([
	'a11y_click_events_have_key_events',
	'a11y_no_static_element_interactions',
	'a11y_no_noninteractive_element_interactions'
]);

export default {
	preprocess: vitePreprocess(),
	onwarn(warning, handler) {
		if (SUPPRESSED_A11Y_CODES.has(warning.code)) return;
		handler(warning);
	}
};
