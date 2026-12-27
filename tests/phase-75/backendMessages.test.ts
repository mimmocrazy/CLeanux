import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKEND, tb } from '../../src/lib/i18n/backend';
import { locale } from '../../src/lib/i18n/index.svelte';
import { rustMessages, type RustMessage } from './rustMessages';

/**
 * The Rust side answers in English and is recognised by the shape of its sentences, so nothing in
 * the type system notices a sentence added or reworded there. This reads the Rust sources and
 * asks for the Italian of every sentence they can produce.
 */

/** Sentences that are not for the screen, or that no click in the app can produce. */
const NOT_FOR_THE_SCREEN: { why: string; matches: (message: RustMessage) => boolean }[] = [
	{ why: 'the audit trail, written for the system log', matches: ({ text }) => /^(?:[A-Z]{4,}(?: |:)|IDENTIFY)/.test(text) },
	{
		why: 'the refusals of a request the app never writes: names it did not read from the system itself',
		matches: ({ where, text }) => where.startsWith('crates/cleanux-protocol/') && !text.startsWith('{unit} is a unit the system needs')
	},
	{ why: 'the same, for an autostart id', matches: ({ text }) => /autostart id|\{id:\?\}/.test(text) },
	{ why: 'the same, for the helper’s own input', matches: ({ where }) => where.startsWith('crates/cleanux-helper/src/main.rs') },
	{
		why: 'the bytes of a reply that is not HTTP or JSON: shown after "unreadable response", for a bug report',
		matches: ({ where, text }) =>
			/^crates\/cleanux-docker\/src\/(?:http|client|containers|environment|stats|usage)\.rs/.test(where) &&
			/^(?:build prune|container (?:list|inspection)|stats sample|system df|headers?|no (?:status|HTTP)|not an HTTP|chunk|bad (?:method|path)|path contains|\{path\}: |the connection closed|body stopped|\{method\} \{path\}|Host:|Accept:|Connection:|Content-Type:)/.test(text)
	},
	{ why: 'the same, for snapd', matches: ({ where, text }) => where.startsWith('crates/cleanux-snap/') && /snapd|^GET |status line/.test(text) },
	{
		why: 'what other programs write, looked for in their output',
		matches: ({ text }) =>
			[
				'install ok installed',
				'deinstall ok config-files',
				'Setting up ',
				'==> Keeping old config file as default.',
				'Obsoleting Packages',
				'[Desktop Entry]',
				"Failed to synchronize cache for repo '",
				'Could not resolve host',
				'Temporary failure resolving',
				'Could not connect to server',
				'Network is unreachable',
				'Updating and loading repositories:',
				'Repositories loaded.',
				'Total size of inbound packages',
				'After this operation,',
				' what to do: '
			].includes(text) || /^(?:installing|upgrading|removing|erasing) (?:weak |unused |dependent )?(?:dependencies|packages):$/.test(text)
	},
	{ why: 'written into a file', matches: ({ text }) => text.startsWith('# Written by CLeanux') },
	{ why: 'a command to copy', matches: ({ text }) => text.startsWith('sudo ') },
	{ why: 'read by nothing but a developer', matches: ({ text }) => /^(?:not a stack action|state \{code)/.test(text) },
	{ why: 'a part of a sentence, tried whole below', matches: ({ text }) => PARTS.includes(text) },
	{ why: 'joins a name to a reason translated on its own', matches: ({ text }) => /^\{\w+\}: \{\w+\}$/.test(text) }
];

/** Fragments Rust puts together: each is covered by the whole sentences in `WHOLE`. */
const PARTS = [
	'Container {} {past_tense}.',
	'Stack {project}',
	'Containers outside a stack',
	'{label}: nothing to do — all {skipped} container(s) were already {past}.',
	'{label}: {changed} container(s) {past}',
	'{name}: no longer exists — it was removed since the preview',
	'Removed {} item(s), freeing {} bytes',
	'deleted after that',
	'{verb} {unit}. {note}',
	'{verb} {unit}',
	'{verb} Docker. {note}',
	'{verb} Docker',
	"dnf's repository metadata was refreshed, but {} could not be reached: {}",
	' (truncated: hit a bound on the table read or the /proc walk)',
	'it would now also remove {added}',
	'it would no longer remove {gone}',
	'it would now also remove {added}, and no longer remove {gone}',
	'This uninstall is not the one you confirmed: {change}. Nothing was removed. Open the uninstall again to review the current list.',
	'{problem}: nothing was removed. {}'
];

const WHOLE: [english: string, italian: string][] = [
	['Container 1f2e3d started.', 'Container 1f2e3d avviato.'],
	['Container 1f2e3d stopped.', 'Container 1f2e3d fermato.'],
	['Container 1f2e3d restarted.', 'Container 1f2e3d riavviato.'],
	['Container 1f2e3d removed.', 'Container 1f2e3d rimosso.'],
	['Stack shop: nothing to do — all 3 container(s) were already started.', 'Stack shop: niente da fare — tutti i 3 container erano già avviati.'],
	['Containers outside a stack: 1 container(s) stopped.', 'Container fuori dagli stack: 1 container fermato.'],
	['Stack shop: 2 container(s) restarted, 1 already restarted.', 'Stack shop: 2 container riavviati, 1 già riavviati.'],
	[
		'Stack shop: 2 container(s) started. 1 failed: shop-db: no longer exists — it was removed since the preview',
		'Stack shop: 2 container avviati. 1 non riuscito: shop-db: non esiste più — è stato rimosso dopo l’anteprima'
	],
	['Removed 1 item(s), freeing 0 bytes.', '1 elemento rimosso, 0 B liberati.'],
	['Authentication was cancelled; nothing was deleted after that', 'Autenticazione annullata; da lì in poi non è stato eliminato nulla'],
	['Enabled cups.service', 'Attivato cups.service'],
	['Disabled cups.service. cups.service is already disabled.', 'Disattivato cups.service. cups.service è già disattivata.'],
	['Stopped Docker', 'Docker fermato'],
	["dnf's repository metadata was refreshed, but 1 repository could not be reached: updates", 'I metadati dei repository di dnf sono aggiornati, ma 1 repository non era raggiungibile: updates'],
	["dnf's repository metadata was refreshed, but 2 repositories could not be reached: a, b", 'I metadati dei repository di dnf sono aggiornati, ma 2 repository non erano raggiungibili: a, b'],
	[
		'This uninstall is not the one you confirmed: it would now also remove curl. Nothing was removed. Open the uninstall again to review the current list.',
		'Questa disinstallazione non è quella che hai confermato: ora rimuoverebbe anche curl. Non è stato rimosso nulla. Riapri la disinstallazione per vedere l’elenco attuale.'
	]
];

/** The sentence as it reaches the app, with something plausible in every gap. */
function filled(text: string): string {
	return text
		.replace(/\\u\{(\w+)\}/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
		.replace(/\{(\w*):\?\}/g, '"$1x"')
		.replace(/\{[^}]*\}/g, '7')
		.trim();
}

const messages = rustMessages(['src-tauri/src', 'crates']);

beforeEach(() => locale.set('it'));
afterEach(() => locale.set('system'));

describe('What the Rust side says, in Italian', () => {
	it('finds the sentences: an empty list would pass everything below', () => {
		expect(messages.length).toBeGreaterThan(400);
		expect(messages.some(({ text }) => text === 'The package index is up to date')).toBe(true);
	});

	it('has the Italian of every sentence that can reach a screen', () => {
		const missing = messages
			.filter((message) => !NOT_FOR_THE_SCREEN.some(({ matches }) => matches(message)))
			.filter(({ text }) => tb(filled(text)) === filled(text))
			.map(({ where, text }) => `${where}  ${text}`);
		expect(missing).toEqual([]);
	});

	it('keeps no exception for a sentence that is gone', () => {
		expect(NOT_FOR_THE_SCREEN.filter(({ matches }) => !messages.some(matches)).map(({ why }) => why)).toEqual([]);
		expect(PARTS.filter((part) => !messages.some(({ text }) => text === part))).toEqual([]);
	});

	it.each(WHOLE)('%s', (english, italian) => {
		expect(tb(english)).toBe(italian);
	});

	it('loses no name, path or figure on the way', () => {
		const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
		const lost = BACKEND.flatMap(([english, italian]) =>
			(typeof italian === 'string' ? [italian] : italian)
				.map((text) => [...new Set(names(english))].filter((name) => !names(text).includes(name)))
				.filter((missing) => missing.length > 0)
				.map((missing) => `${missing.join(', ')}: ${english}`)
		);
		// "Nothing was deleted", "one container was already stopped": the figure is in the words.
		expect(lost.filter((line) => !/^(?:done|n|wanted|more): /.test(line))).toEqual([]);
	});

	it('has each sentence once', () => {
		const keys = BACKEND.map(([english]) => english);
		expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([]);
	});

	it('shows a sentence it does not know as it arrived', () => {
		expect(tb('E: Unable to locate package nginx')).toBe('E: Unable to locate package nginx');
	});

	it('translates our line and leaves the tool’s own lines under it', () => {
		expect(tb('nothing was removed.\nE: held broken packages')).toBe('non è stato rimosso nulla.\nE: held broken packages');
	});

	it('changes nothing in English', () => {
		locale.set('en');
		for (const [english] of WHOLE) expect(tb(english)).toBe(english);
	});
});
