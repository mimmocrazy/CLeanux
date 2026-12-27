/**
 * Phase 75 — which language the interface speaks, and how it writes sentences and figures.
 *
 * Two places decide the language before anything is drawn: the inline script of `index.html`, which
 * runs first, and `src/lib/i18n/index.svelte.ts`. The script is executed here, not read, because
 * two rules that look alike are exactly what drifts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatBytes, formatDuration, formatRelativeAge } from '../../src/lib/format';
import {
	decimals,
	LANGUAGE_KEY,
	locale,
	number,
	readStoredLanguage,
	systemLanguage,
	t,
	tn
} from '../../src/lib/i18n/index.svelte';

const root = document.documentElement;
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

beforeEach(() => {
	localStorage.clear();
	locale.reload();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	localStorage.clear();
	locale.reload();
});

describe('the desktop language', () => {
	it.each([
		[['it-IT', 'en-US'], 'it'],
		[['it'], 'it'],
		[['IT-ch'], 'it'],
		[['en-GB', 'it'], 'en'],
		[['fr-FR'], 'en'],
		[['ita'], 'en'],
		[[], 'en']
	] as const)('%j is read as %s', (tags, language) => {
		expect(systemLanguage(tags)).toBe(language);
	});
});

describe('the choice', () => {
	it('starts from the system and is remembered only when it is a choice', () => {
		expect(locale.choice).toBe('system');
		locale.set('it');
		expect(localStorage.getItem(LANGUAGE_KEY)).toBe('it');
		expect(root.lang).toBe('it');
		locale.set('system');
		expect(localStorage.getItem(LANGUAGE_KEY)).toBeNull();
		expect(root.lang).toBe('en');
	});

	it('reads anything it does not know as System', () => {
		localStorage.setItem(LANGUAGE_KEY, 'klingon');
		expect(readStoredLanguage()).toBe('system');
	});

	it('still applies when storage throws', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		expect(readStoredLanguage()).toBe('system');
		locale.set('it');
		expect(t('Settings')).toBe('Impostazioni');
	});
});

describe('the script that runs before the app', () => {
	const script = /<script>([\s\S]*?)<\/script>/.exec(read('index.html'))![1];

	const cases = [null, 'system', 'en', 'it', 'klingon'].flatMap((stored) =>
		[['it-IT'], ['en-US'], ['fr-FR', 'it'], ['ita']].map((tags) => ({ stored, tags }))
	);

	it.each(cases)('agrees with the app for $stored on $tags', ({ stored, tags }) => {
		if (stored) localStorage.setItem(LANGUAGE_KEY, stored);
		vi.stubGlobal('navigator', { languages: tags, language: tags[0] });
		root.lang = 'en';
		new Function(script)();
		const early = root.lang;
		const choice = readStoredLanguage();
		expect(early).toBe(choice === 'system' ? systemLanguage() : choice);
	});

	it('is followed by the app applying the language before it mounts', () => {
		const main = read('src/main.ts');
		expect(main.indexOf('locale.apply()')).toBeGreaterThan(-1);
		expect(main.indexOf('locale.apply()')).toBeLessThan(main.indexOf('mount(App'));
	});
});

describe('sentences and figures', () => {
	it('is the English sentence itself in English, without its marker', () => {
		expect(t('Installed|one')).toBe('Installed');
		expect(t('Hide what purging removes ({n})', { n: 1284 })).toBe('Hide what purging removes (1,284)');
	});

	it('writes numbers the way the language does', () => {
		expect([number(1284), decimals(3, 1), formatBytes(3 * 1024 ** 3)]).toEqual(['1,284', '3.0', '3.0 GB']);
		locale.set('it');
		expect([number(1284), decimals(3, 1), formatBytes(3 * 1024 ** 3)]).toEqual(['1.284', '3,0', '3,0 GB']);
	});

	it('agrees with the count', () => {
		const say = (n: number) => tn(n, '{n} port not published', '{n} ports not published');
		expect([say(1), say(0), say(2)]).toEqual(['1 port not published', '0 ports not published', '2 ports not published']);
		locale.set('it');
		expect([say(1), say(0), say(2)]).toEqual([
			'1 porta non pubblicata',
			'0 porte non pubblicate',
			'2 porte non pubblicate'
		]);
	});

	it('leaves no English in a duration or an age', () => {
		locale.set('it');
		const said = [30, 90, 4000, 90_000, 400_000].map((seconds) => formatDuration(seconds));
		const now = Date.now() / 1000;
		said.push(...[5, 600, 9000, 90_000, 4e6, 9e7].map((ago) => formatRelativeAge(now - ago) ?? ''));
		expect(said.join(' | ')).not.toMatch(/\b(ago|day|days|hour|hours|minutes?|months?|years?|yesterday|just now|d|hr)\b/);
	});
});

describe('outside the window', () => {
	it('is Italian in the menu entry and in the store card', () => {
		const entry = read('packaging/linux/cleanux.desktop.hbs');
		expect(entry).toMatch(/^Comment\[it\]=.+/m);
		const card = new DOMParser().parseFromString(read('packaging/linux/org.cleanux.app.metainfo.xml'), 'text/xml');
		const count = (selector: string) => card.querySelectorAll(selector).length;
		for (const part of ['component > summary', 'component > description > p', 'li', 'caption']) {
			const italian = count(`${part}[*|lang="it"]`);
			expect(italian, part).toBeGreaterThan(0);
			if (part !== 'li') expect(count(part), part).toBe(italian * 2);
		}
		expect([...card.querySelectorAll('languages > lang')].map((lang) => lang.textContent)).toEqual(['en', 'it']);
	});
});
