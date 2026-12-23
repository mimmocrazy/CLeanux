/**
 * Phase 61E — one material for everything that floats over the app.
 *
 * `.surface` and `.surface--active` were the pre-card material; they are deleted. `.overlay` is
 * the card's own colours and edge, at the large radius, with the single overlay shadow. Dialogs,
 * menus, the listbox, the log drawer and the welcome all wear it, so they float the same way.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const LIB = join(SRC, 'lib');
const APP_CSS = readFileSync(join(SRC, 'app.css'), 'utf8');
const read = (file: string) => readFileSync(join(LIB, file), 'utf8');
const styleOf = (source: string) => source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((entry) => {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) return files(full);
		return ['.svelte', '.css', '.ts'].includes(extname(full)) ? [full] : [];
	});
}

/**
 * The 19A list of components allowed to float, minus the toast: its wording and placement are
 * 61F's, and it moves onto the material then.
 */
const WEARS_OVERLAY = [
	'ConfirmDialogShell.svelte',
	'InnerTabs.svelte',
	'LogDrawer.svelte',
	'ProcessList.svelte',
	'Select.svelte',
	'WelcomeModal.svelte'
];

describe('.surface is gone', () => {
	it('is defined nowhere and worn by nothing', () => {
		const offenders = files(SRC).filter((file) => {
			const source = readFileSync(file, 'utf8');
			return /\.surface(?:--active)?\b/.test(source) || /class="[^"]*\bsurface(?:--active)?\b/.test(source);
		});
		expect(offenders).toEqual([]);
	});
});

describe('.overlay', () => {
	const rule = APP_CSS.match(/^\.overlay \{([^}]*)\}/m)?.[1] ?? '';

	it('is the card’s colours and edge, at the large radius, with the one overlay shadow', () => {
		expect(rule).toMatch(/background:\s*var\(--color-card\)/);
		expect(rule).toMatch(/border:\s*1px solid var\(--color-card-edge\)/);
		expect(rule).toMatch(/border-radius:\s*var\(--radius-lg\)/);
		expect(rule).toMatch(/box-shadow:\s*var\(--shadow-overlay\)/);
	});

	it.each(WEARS_OVERLAY)('%s floats on it, and casts no shadow of its own', (file) => {
		const source = read(file);
		expect(source).toMatch(/class="[^"]*\boverlay\b[^"]*"/);
		expect(styleOf(source)).not.toMatch(/box-shadow/);
	});

	it('menus and the listbox take the smaller radius, and the same hover wash', () => {
		for (const [file, selector] of [
			['InnerTabs.svelte', '.more-list'],
			['ProcessList.svelte', '.menu'],
			['Select.svelte', '.listbox']
		]) {
			const style = styleOf(read(file));
			const block = style.match(new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
			expect(block, file).toMatch(/border-radius:\s*var\(--radius-md\)/);
			expect(style, file).toMatch(/color-mix\(in srgb, var\(--color-ink\) 8%, transparent\)/);
		}
	});

	it('the env panel is a dialog like the others, its values in a quiet well', () => {
		const source = read('EnvPanel.svelte');
		expect(source).toMatch(/<ConfirmDialogShell /);
		expect(source).toMatch(/<ul class="well">/);
		expect(source).not.toMatch(/\boverlay\b[^"]*"/);
	});
});

describe('the dialog tokens', () => {
	it('defines both widths once, at the root, for both themes', () => {
		expect(APP_CSS.match(/--dialog-narrow:\s*30rem;/g)).toHaveLength(1);
		expect(APP_CSS.match(/--dialog-wide:\s*36rem;/g)).toHaveLength(1);
		const root = APP_CSS.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
		expect(root).toContain('--dialog-narrow');
		expect(root).toContain('--dialog-wide');
	});

	it('defines the well both the list and its rules are drawn from, in ink', () => {
		expect(APP_CSS).toMatch(/--color-well:\s*color-mix\(in srgb, var\(--color-ink\) \d+%, transparent\)/);
		expect(APP_CSS).toMatch(/--color-well-rule:\s*color-mix\(in srgb, var\(--color-ink\) \d+%, transparent\)/);
		const list = APP_CSS.match(/^\.dialog-list \{([^}]*)\}/m)?.[1] ?? '';
		expect(list).toMatch(/background:\s*var\(--color-well\)/);
		expect(list).toMatch(/overflow-y:\s*auto/);
		expect(list).toMatch(/max-height:/);
	});

	it('keeps the warning in ink: red is only on the verb button', () => {
		const warning = APP_CSS.match(/^\.dialog-warning \{([^}]*)\}/m)?.[1] ?? '';
		expect(warning).toMatch(/color:\s*var\(--color-ink\)/);
		expect(warning).not.toMatch(/danger/);
	});
});

describe('the dialog shell', () => {
	const style = styleOf(read('ConfirmDialogShell.svelte'));
	const backdrop = style.match(/\.backdrop\s*\{([^}]*)\}/)?.[1] ?? '';

	it('keeps the Phase 39B scrim: the window’s own inset and radius', () => {
		expect(backdrop).toMatch(/inset:\s*var\(--window-inset\)/);
		expect(backdrop).toMatch(/border-radius:\s*var\(--window-radius\)/);
		expect(backdrop).toMatch(/background:\s*var\(--color-scrim\)/);
		expect(backdrop).not.toMatch(/backdrop-filter\s*:/);
	});

	it('scrolls the body, never the head or the foot', () => {
		const body = style.match(/\.body\s*\{([^}]*)\}/)?.[1] ?? '';
		const dialog = style.match(/\.dialog\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(body).toMatch(/overflow-y:\s*auto/);
		expect(body).toMatch(/min-height:\s*0/);
		expect(dialog).toMatch(/max-height:/);
		// Phase 64: the clip moved to the content layer, so the dialog's shadow is never cut.
		const content = style.match(/\.content\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(content).toMatch(/overflow:\s*hidden/);
		expect(dialog).not.toMatch(/overflow:\s*hidden/);
	});

	it('the welcome wears the same scrim', () => {
		const welcome = styleOf(read('WelcomeModal.svelte')).match(/\.backdrop\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(welcome).toMatch(/inset:\s*var\(--window-inset\)/);
		expect(welcome).toMatch(/border-radius:\s*var\(--window-radius\)/);
	});
});
