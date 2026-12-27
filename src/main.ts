import { mount } from 'svelte';
import App from './App.svelte';
import { locale } from './lib/i18n/index.svelte';
import { applyAppearance, readStoredAppearance } from './lib/stores/appearance.svelte';
import '@fontsource-variable/inter/opsz.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import './app.css';

// Phase 61D.1: the chosen theme goes on <html> before anything paints, so a light-mode user
// never sees a dark first frame.
applyAppearance(readStoredAppearance());
locale.apply();

const target = document.getElementById('app');
if (!target) {
	throw new Error('#app element not found in index.html');
}

const app = mount(App, { target });

// The loading screen in index.html stays up past this point: App.svelte takes it away once
// preferences are in and the shell behind it has been painted (src/lib/boot.ts).

// The second face is first needed when a list opens. Asked for now, it is there by then, and the
// list is not laid out twice.
for (const weight of [400, 500, 600]) void document.fonts?.load(`${weight} 13px "JetBrains Mono"`);

export default app;
