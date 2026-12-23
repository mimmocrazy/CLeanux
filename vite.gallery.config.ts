import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Phase 61A: the design gallery — a dev-only page that renders the token sheet, every primitive
// and every view state against a mocked `invoke`, so the redesign loop can screenshot states the
// real machine cannot produce on demand (an error, an empty scan, a partial measurement).
//
// It is a separate Vite root on a separate port and never part of `vite build`: the production
// bundle only knows `index.html` at the repository root.
// The Running mockup draws real application icons. They are read from this machine's own icon
// theme at serve time and inlined into `src/gallery/sysIcons.ts`; one that is missing is simply
// left out, and the row falls back to its monogram exactly as the app does.
const SYS_ICON_PATHS: Record<string, string> = {
	firefox: '/usr/share/icons/hicolor/128x128/apps/firefox.png',
	vscode: '/snap/code/current/meta/gui/vscode.png',
	discord: '/usr/share/pixmaps/discord.png',
	claude: '/usr/share/icons/hicolor/128x128/apps/claude-desktop.png',
	terminal: '/usr/share/icons/hicolor/scalable/apps/org.gnome.Ptyxis.svg',
	obsidian: '/usr/share/icons/hicolor/128x128/apps/obsidian.png',
	files: '/usr/share/icons/hicolor/scalable/apps/org.gnome.Nautilus.svg',
	signal: '/usr/share/icons/hicolor/128x128/apps/signal-desktop.png',
	blender: '/usr/share/icons/hicolor/scalable/apps/blender.svg',
	writer: '/usr/share/icons/hicolor/48x48/apps/libreoffice-writer.png',
	calc: '/usr/share/icons/hicolor/48x48/apps/libreoffice-calc.png',
	impress: '/usr/share/icons/hicolor/48x48/apps/libreoffice-impress.png',
	draw: '/usr/share/icons/hicolor/48x48/apps/libreoffice-draw.png',
	remmina: '/usr/share/icons/hicolor/48x48/apps/org.remmina.Remmina.png',
	wireshark: '/usr/share/icons/hicolor/48x48/apps/org.wireshark.Wireshark.png',
	virt: '/usr/share/icons/hicolor/48x48/apps/virt-manager.png',
	btop: '/usr/share/icons/hicolor/scalable/apps/btop.svg',
	settings: '/usr/share/icons/hicolor/scalable/apps/org.gnome.Settings.svg',
};

function systemIcons(): Plugin {
	return {
		name: 'gallery-system-icons',
		load(id) {
			if (!id.endsWith('/src/gallery/sysIcons.ts')) return null;
			const icons: Record<string, string> = {};
			for (const [key, path] of Object.entries(SYS_ICON_PATHS)) {
				if (!existsSync(path)) continue;
				const mime = extname(path) === '.svg' ? 'image/svg+xml' : 'image/png';
				icons[key] = `data:${mime};base64,${readFileSync(path).toString('base64')}`;
			}
			return `export const SYS_ICONS = ${JSON.stringify(icons)};`;
		},
	};
}

export default defineConfig({
	root: fileURLToPath(new URL('./src/gallery', import.meta.url)),
	plugins: [systemIcons(), svelte({ configFile: fileURLToPath(new URL('./svelte.config.js', import.meta.url)) })],
	server: {
		port: 1430,
		strictPort: true,
	},
	clearScreen: false,
	resolve: {
		alias: {
			// Views import `invoke` from Tauri; in a plain browser there is no IPC to answer it.
			'@tauri-apps/api/core': fileURLToPath(new URL('./src/gallery/mockCore.ts', import.meta.url)),
			// `Titlebar` asks for the current window when it mounts; there is none in a browser.
			'@tauri-apps/api/window': fileURLToPath(new URL('./src/gallery/mockWindow.ts', import.meta.url)),
			'@tauri-apps/api/webview': fileURLToPath(new URL('./src/gallery/mockWebview.ts', import.meta.url)),
			// The Docker view listens for live stats; a gallery page emits them itself.
			'@tauri-apps/api/event': fileURLToPath(new URL('./src/gallery/mockEvent.ts', import.meta.url)),
		},
	},
});
