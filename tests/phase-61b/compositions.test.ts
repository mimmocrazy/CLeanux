import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

vi.mock('@tauri-apps/api/window', () => import('../../src/gallery/mockWindow'));
vi.mock('@tauri-apps/api/webview', () => import('../../src/gallery/mockWebview'));
vi.mock('@tauri-apps/api/core', () => import('../../src/gallery/mockCore'));
vi.mock('@tauri-apps/api/event', () => import('../../src/gallery/mockEvent'));

import LiveApp from '../../src/gallery/compositions/LiveApp.svelte';

/* Phase 64: the gallery shows the shipped application itself on an invented machine, in place of
   the hand-made mockups Phase 61B started from. A throw here means the shell cannot stand up. */
describe('the gallery', () => {
	let app: ReturnType<typeof mount> | null = null;
	afterEach(() => {
		if (app) unmount(app);
		app = null;
		document.body.replaceChildren();
	});

	it('mounts the whole application with its shell', async () => {
		const target = document.createElement('div');
		document.body.append(target);
		app = mount(LiveApp, { target });
		flushSync();
		await vi.waitFor(() => expect(target.querySelector('nav[aria-label="Sections"]')).not.toBeNull());
		expect(target.querySelector('h1')).not.toBeNull();
	});
});
