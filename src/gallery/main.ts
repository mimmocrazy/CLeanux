import { mount } from 'svelte';
import '@fontsource-variable/inter/opsz.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '../app.css';
import { locale } from '../lib/i18n/index.svelte';
import Gallery from './Gallery.svelte';

// `?scheme=night|paper` forces a theme the same way the app's preference does; without it the
// page follows the system, which is what a screenshot run must not depend on.
const params = new URLSearchParams(window.location.search);
const scheme = params.get('scheme');
if (scheme === 'night' || scheme === 'paper') document.documentElement.dataset.scheme = scheme;

// `?lang=it` speaks a language the same way, without touching what is stored.
const lang = params.get('lang');
if (lang === 'it' || lang === 'en') {
	locale.choice = lang;
	locale.apply();
}

const target = document.getElementById('gallery');
if (!target) throw new Error('#gallery element not found');

export default mount(Gallery, { target, props: { page: params.get('page') ?? 'foundation' } });
