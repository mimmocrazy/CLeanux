/**
 * Phase 61A — every class used in markup is styled somewhere.
 *
 * Eighteen buttons carried `btn-secondary`, a class `app.css` never defined, and three "Upgrade
 * all" buttons carried a bare `primary` that only one unrelated component styled — so the
 * intended hierarchy silently rendered as an unstyled default. A class in markup must be
 * defined in the component's own `<style>` or in `app.css`.
 *
 * Some classes are not styling at all — hooks that tests or script logic select by. Those are
 * listed below with the reason, and the list may only shrink: a new unstyled class has to be
 * either styled or argued for here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_CSS, ROOT, stripComments } from './tokenSheet';

/** `file: class` pairs that are hooks, not styling — each removed as its component is rebuilt. */
const HOOKS: Record<string, string> = {
	'src/App.svelte: tab-panel': 'the panel that holds a screen; phase-56 counts them, phase-64 keeps it out of its own layer',
	'src/lib/EnvPanel.svelte: revealed': 'unstyled hook — revisit when rebuilt in 61F',
	'src/lib/PurgeConfirmDialog.svelte: bookkeeping': 'unstyled hook — revisit when rebuilt in 61G',
	'src/lib/Select.svelte: option-label': 'unstyled hook — revisit in 61B',
	'src/lib/CleanupView.svelte: selected': 'says which row is ticked; the checkbox is what shows it',
	'src/lib/DpkgView.svelte: selected': 'says which row is ticked; the checkbox is what shows it',
	'src/lib/SnapRevisionsList.svelte: selected': 'says which row is ticked; the checkbox is what shows it',
	'src/lib/HomeView.svelte: updates': 'names the updates line for the tests',
	'src/lib/ProcessList.svelte: cpu': 'names the column for the tests',
	'src/lib/ProcessList.svelte: memory': 'names the column for the tests',
	'src/lib/SocketList.svelte: free-port': 'test hook for the row verb that opens FreePortDialog',
};

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) walk(path, out);
		else if (path.endsWith('.svelte')) out.push(path);
	}
	return out;
}

function selectorsIn(css: string): Set<string> {
	return new Set([...stripComments(css).matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]));
}

const GLOBAL = selectorsIn(APP_CSS);

const unstyled: string[] = [];
for (const file of walk(join(ROOT, 'src'))) {
	const source = readFileSync(file, 'utf8');
	const local = selectorsIn(source.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? '');
	const markup = source.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
	const used = new Set<string>();
	for (const m of markup.matchAll(/\bclass="([^"]*)"/g)) {
		for (const token of m[1].replace(/\{[^}]*\}/g, ' ').split(/\s+/)) if (token) used.add(token);
	}
	for (const m of markup.matchAll(/\bclass:([\w-]+)/g)) used.add(m[1]);
	for (const name of used) {
		if (!local.has(name) && !GLOBAL.has(name)) unstyled.push(`${relative(ROOT, file)}: ${name}`);
	}
}

describe('classes in markup are defined', () => {
	it('no unstyled class outside the hook list', () => {
		expect(unstyled.filter((entry) => !(entry in HOOKS))).toEqual([]);
	});

	it('the hook list names nothing that has since been styled or removed', () => {
		expect(Object.keys(HOOKS).filter((entry) => !unstyled.includes(entry))).toEqual([]);
	});

	it('the button system defines every intent existing markup asks for', () => {
		for (const name of ['btn', 'btn-primary', 'btn-secondary', 'btn-ghost', 'btn-danger', 'btn-danger-confirm', 'btn-destructive', 'btn-sm', 'btn-lg', 'btn-icon']) {
			expect(GLOBAL.has(name), name).toBe(true);
		}
	});
});
