/**
 * Phase 61E — the glossary lint. A confirmation is read once, under pressure, so its words have
 * to be the same words everywhere:
 *
 * - sentence case in every dialog heading and button; capitals only for proper nouns and for
 *   names that came from the system (an app, a unit, a process);
 * - one verb per kind of thing, from the glossary below;
 * - none of the dramatic synonyms that promise more than the app does.
 */
import { render, screen, within } from '@testing-library/svelte';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import WelcomeModal from '../../src/lib/WelcomeModal.svelte';
import { CATEGORY_TITLES } from '../../src/lib/cleanerItems';
import { dialogCases, verbOf } from './fixtures';

/** Proper nouns that keep their capitals mid-sentence. */
const PROPER_NOUNS = new Set(['Docker', 'Flatpak', 'Snap', 'RAM', 'MB', 'apt', 'CLeanux']);

/**
 * Names, not copy: what the fixtures feed in, and the Cleaner's category names, which a
 * single-category title quotes as the name of a place ("Delete this item from Application
 * cache?"). Rewording that title is outside 61E's approved copy list — see phase-61e.md.
 */
const FIXTURE_NAMES = new Set([
	'Firefox',
	'Calculator',
	'Syncthing',
	...Object.values(CATEGORY_TITLES).map((title) => title.split(' ')[0])
]);

/**
 * The verb for each kind of thing. Delete is for files, Remove for packages and Docker objects,
 * Uninstall for apps, Quit and Force quit for processes, Purge for leftover configuration,
 * Prune for the build cache, Clear for the page cache.
 */
const GLOSSARY = new Set([
	'delete',
	'remove',
	'uninstall',
	'quit',
	'force quit',
	'purge',
	'prune',
	'stop',
	'start',
	'restart',
	'enable',
	'disable',
	'upgrade',
	'refresh',
	'update',
	'clear'
]);

const BANNED = /\b(kill|erase|wipe|nuke|boost)\w*/i;

/** Words after the first that carry a capital they have not earned. */
function titleCased(text: string): string[] {
	const words = text
		.replace(/[?…:,.()]/g, ' ')
		.split(/\s+/)
		.filter(Boolean);
	return words
		.slice(1)
		.filter((word) => /^[A-Z]/.test(word))
		.filter((word) => !PROPER_NOUNS.has(word) && !FIXTURE_NAMES.has(word));
}

describe.each(dialogCases())('$name', ({ component, props }) => {
	it('is in sentence case, heading and buttons', () => {
		render(component, { props: props as never });
		const dialog = screen.getByRole('dialog');
		const heading = within(dialog).getByRole('heading', { level: 2 }).textContent ?? '';
		const buttons = within(dialog)
			.getAllByRole('button')
			.map((button) => button.textContent?.trim() ?? '');

		expect(titleCased(heading)).toEqual([]);
		for (const label of buttons) {
			expect(titleCased(label), label).toEqual([]);
		}
	});

	it('uses a glossary verb', () => {
		render(component, { props: props as never });
		const heading = within(screen.getByRole('dialog')).getByRole('heading', { level: 2 });

		expect(GLOSSARY).toContain(verbOf(heading.textContent ?? ''));
	});

	it('says nothing dramatic anywhere in it', () => {
		render(component, { props: props as never });

		expect(screen.getByRole('dialog').textContent).not.toMatch(BANNED);
	});
});

describe('the welcome', () => {
	it('is in sentence case on every page', async () => {
		const { fireEvent } = await import('@testing-library/svelte');
		render(WelcomeModal, { props: { onComplete: () => {} } });

		for (let page = 0; page < 7; page++) {
			const heading = screen.getByRole('heading', { level: 2 }).textContent ?? '';
			expect(titleCased(heading), heading).toEqual([]);
			for (const button of screen.getAllByRole('button')) {
				expect(titleCased(button.textContent?.trim() ?? '')).toEqual([]);
			}
			expect(screen.getByRole('dialog').textContent).not.toMatch(BANNED);
			if (page < 6) await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
		}
	});
});

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((entry) => {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) return svelteFiles(full);
		return extname(full) === '.svelte' ? [full] : [];
	});
}

describe('no control anywhere says a banned verb', () => {
	it('in button text, aria-labels or labels', () => {
		const offenders: string[] = [];
		for (const file of svelteFiles(join(process.cwd(), 'src'))) {
			const markup = readFileSync(file, 'utf8')
				.replace(/<script[\s\S]*?<\/script>/g, '')
				.replace(/<style[\s\S]*?<\/style>/g, '')
				.replace(/<!--[\s\S]*?-->/g, '');
			const strings = [
				...[...markup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1]),
				...[...markup.matchAll(/\b(?:aria-label|label)="([^"]*)"/g)].map((m) => m[1])
			];
			for (const text of strings) {
				if (BANNED.test(text)) offenders.push(`${file}: ${text.trim()}`);
			}
		}
		expect(offenders).toEqual([]);
	});
});
