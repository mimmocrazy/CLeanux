import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it as test } from 'vitest';
import { it as italian } from '../../src/lib/i18n/it';
import { readSources, type Found } from './sources';

/**
 * The compiler already refuses a `t('…')` that has no Italian. What it cannot see is a sentence
 * written straight into a screen, a figure dropped by a translation, a sentence nobody uses any
 * more, or one looked up once and then kept in the wrong language.
 */

const sources = readSources();
const entries = Object.entries(italian) as [string, string][];
const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

/** Read by people, and the same in every language. */
const THE_SAME_EVERYWHERE = new Set([
	...['CLeanux', 'CPU', 'Fedora', 'Arch', 'OpenSuse', 'Rust', 'Node.js', 'Python', 'Wi-Fi', 'Ethernet', 'Cypress', 'BraveSoftware'],
	// A language is listed by its own name, so that whoever needs it can find it.
	...['English', 'Italiano'],
	...['Apt', 'Dnf', 'Pacman', 'Snap', 'Flatpak', 'Flatpaks', 'Homebrew', 'docker'],
	// Commands and file names, shown so that they can be copied or looked for.
	...['sudo apt full-upgrade', 'apt-get -s upgrade', 'snap remove --revision', 'systemctl stop docker.service', '--rm', 'postrm', '.rpmsave', '.pacsave',
		'brew upgrade --cask cleanux', 'brew uninstall --cask cleanux', 'brew unpin {}']
]);

/** Not for people: keys of the keyboard, CSS, canvas fonts, selectors, commands, Rust's own names. */
const NOT_WORDS = [
	/^(?:Escape|Enter|Tab|Home|End|Arrow(?:Up|Down|Left|Right)|(?:North|South)?(?:East|West)?|Unknown)$/,
	/^(?:px|rem|ms|%|\s)*$/,
	/var\(--|color-mix\(|cubic-bezier\(|(?:translate|scale)[XY]?\(|inset\(|^\(?(?:prefers-|max-width|min-width)/,
	/^(?:\d+|\{\})(?: [\d.]+| \{\})?px \{\}$|^\{\}px(?: \{\}px)?\)?$|^\{\}ms, \d+ms$/,
	/:not\(|:focus|\[data-|\[tabindex/,
	/^systemctl /,
	/^(?:\{\} ?— ?)?uid \{\}$/,
	/^\{\} (?:kB|ms|min|GHz)$/,
	/^px\)?$/,
	/^\.row-verbs button$|^\{\} 13px "JetBrains Mono"$|^#app element not found/,
	// Names with a figure after them.
	/^Flatpak · \{\}$|^Core \{\}: \{\}$|^## Swap$/
];

const known = (text: string) => text in italian || THE_SAME_EVERYWHERE.has(text) || NOT_WORDS.some((pattern) => pattern.test(text));
const list = (found: Found[]) => found.map(({ where, text }) => `${where}  ${text}`);

describe('The Italian catalogue', () => {
	test('reads the screens: an empty list would pass everything below', () => {
		expect(sources.literals.size).toBeGreaterThan(1000);
		expect(entries.length).toBeGreaterThan(900);
	});

	test('leaves no sentence written straight into a screen', () => {
		expect(list(sources.bare.filter(({ text }) => !known(text)))).toEqual([]);
	});

	test('puts no sentence together from pieces: a title is not a verb with a name after it', () => {
		// Never read by anyone: systemctl's own verbs, inside a command, and the name of a colour.
		const code = (text: string) => ['enable', 'disable', 'rest'].includes(text);
		expect(list(sources.pieced.filter(({ text }) => !code(text)))).toEqual([]);
	});

	test('looks nothing up while a module loads, where it would keep the language of that moment', () => {
		expect(list(sources.frozen)).toEqual([]);
	});

	test('keeps no sentence that no screen uses', () => {
		expect(Object.keys(italian).filter((key) => !sources.literals.has(key))).toEqual([]);
	});

	test('carries every figure across, and invents none', () => {
		// Used for one of something, and Italian says "one" in words: "un altro", "l'unico".
		const one = (english: string) => english.endsWith('|one') || english.startsWith('{n} other shows');
		const figures = (english: string, text: string) => names(text).filter((name) => !(name === 'n' && one(english))).join();
		expect(entries.filter(([english, text]) => figures(english, english) !== figures(english, text)).map(([english]) => english)).toEqual([]);
	});

	test('has something to say for each, with the same edges as the English', () => {
		const edges = (text: string) => [/^\s/.test(text), /\s$/.test(text)].join();
		expect(entries.filter(([english, text]) => text.trim() === '' || edges(english) !== edges(text)).map(([english]) => english)).toEqual([]);
	});

	test('ends a sentence the way the English does', () => {
		const end = (text: string) => /[.:?…]$/.exec(text.replace(/\|[a-z ]+$/, ''))?.[0] ?? '';
		expect(entries.filter(([english, text]) => end(english) !== end(text)).map(([english, text]) => `${english} => ${text}`)).toEqual([]);
	});

	test('writes each key once: the later of two would win without a word', () => {
		const file = readFileSync(resolve(__dirname, '../../src/lib/i18n/it.ts'), 'utf-8');
		const written = [...file.matchAll(/^\t(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|([A-Za-z_]\w*)):/gm)].map((match) => match[1] ?? match[2] ?? match[3]);
		expect(written.length).toBe(entries.length);
	});

	test('uses the typographic apostrophe, as the rest of the Italian does', () => {
		expect(entries.filter(([, text]) => /[a-zà-ù]'[a-zà-ù]/i.test(text)).map(([, text]) => text)).toEqual([]);
	});
});
