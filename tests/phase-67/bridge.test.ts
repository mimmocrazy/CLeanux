/**
 * The two halves of the app agree: every command the interface calls exists in the backend with
 * those arguments, every event it waits for is sent, and every field it reads is one the backend
 * writes. The other frontend tests answer `invoke` themselves, so a wrong name passes in them.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (dir: string, ends: RegExp): string[] =>
	readdirSync(dir, { recursive: true, encoding: 'utf8' })
		.filter((name) => ends.test(name))
		.map((name) => join(dir, name));
const read = (paths: string[]) => paths.map((path) => readFileSync(path, 'utf8')).join('\n');

const crates = readdirSync('crates').flatMap((crate) => files(`crates/${crate}/src`, /\.rs$/));
const backend = read(files('src-tauri/src', /\.rs$/));
const rust = `${backend}\n${read(crates)}`;
const types = readFileSync('src/lib/types.ts', 'utf8');
const frontend = read(files('src', /\.(ts|svelte)$/).filter((path) => !path.startsWith('src/gallery')));

const handlers = [...(/generate_handler!\[([\s\S]*?)\]/.exec(backend)?.[1] ?? '').matchAll(/::(\w+)/g)].map(
	(match) => match[1]
);

/** Commands the interface does not use today. The second left Home in phase 71. */
const UNUSED = ['started_at_epoch', 'drop_page_cache'];
/** Structs that carry another name in the backend. */
const RENAMED: Record<string, string> = { DiskEntry: 'EntryView', Filesystem: 'FilesystemView' };

/** The arguments of a command that come from the interface, not from Tauri itself. */
function parameters(command: string): { name: string; optional: boolean }[] {
	const signature = new RegExp(`fn ${command}\\(([^)]*(?:\\([^)]*\\)[^)]*)*)\\)`).exec(backend)?.[1];
	expect(signature, `${command} is not in the backend`).toBeDefined();
	return [...signature!.matchAll(/(\w+):\s*([^:,][^,]*)/g)]
		.filter(([, , type]) => !/\b(State|AppHandle|Window|WebviewWindow)\b/.test(type))
		.map(([, name, type]) => ({
			name: name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase()),
			optional: type.startsWith('Option<')
		}));
}

/** The body between the brace at `start` and the one that closes it. */
function braces(text: string, start: number): string {
	let depth = 0;
	for (let i = start; i < text.length; i++) {
		if (text[i] === '{') depth++;
		if (text[i] === '}' && --depth === 0) return text.slice(start + 1, i);
	}
	throw new Error('unbalanced braces');
}

/** The keys of an object literal, whatever its values contain. */
function keys(body: string): string[] {
	let depth = 0;
	let flat = '';
	for (const char of body) {
		if ('({['.includes(char)) depth++;
		if (depth === 0) flat += char;
		if (')}]'.includes(char)) depth--;
	}
	return flat
		.split(',')
		.map((part) => /^\s*(\w+)/.exec(part)?.[1])
		.filter((key) => key !== undefined);
}

describe('the interface and the backend agree', () => {
	it('on the commands', () => {
		const called = [...frontend.matchAll(/(?:invoke|ensureScanned|scan)(?:<[^(]*>)?\((?:\w+, )?\s*'(\w+)'/g)].map(
			(match) => match[1]
		);
		expect(called.length).toBeGreaterThan(50);
		expect(called.filter((name) => !handlers.includes(name))).toEqual([]);
		// Some names are chosen in a table and not written in the call: those must be there too.
		expect(handlers.filter((name) => !frontend.includes(`'${name}'`))).toEqual(UNUSED);
	});

	it('on their arguments', () => {
		const wrong: string[] = [];
		let checked = 0;
		for (const call of frontend.matchAll(/invoke(?:<[^(]*>)?\(\s*'(\w+)'\s*(\)|,\s*\{)/g)) {
			const sent = call[2] === ')' ? [] : keys(braces(frontend, call.index + call[0].length - 1));
			const wanted = parameters(call[1]);
			checked++;
			const unknown = sent.filter((key) => !wanted.some(({ name }) => name === key));
			const absent = wanted.filter(({ name, optional }) => !optional && !sent.includes(name));
			if (unknown.length + absent.length > 0) {
				wrong.push(`${call[1]}: unknown ${unknown}, absent ${absent.map(({ name }) => name)}`);
			}
		}
		expect(checked).toBeGreaterThan(50);
		expect(wrong).toEqual([]);
	});

	it('on the events', () => {
		const awaited = [...frontend.matchAll(/listen<\w+>\('([^']+)'/g)].map((match) => match[1]);
		expect(awaited.length).toBeGreaterThan(0);
		expect(awaited.filter((name) => !backend.includes(`"${name}"`))).toEqual([]);
	});

	it('on the fields', () => {
		// Several structs can share a name, one for each package manager.
		const structs = new Map<string, Set<string>[]>();
		const nested = new Map<Set<string>, string[]>();
		for (const match of rust.matchAll(/pub struct (\w+) \{/g)) {
			const body = braces(rust, match.index + match[0].length - 1);
			const fields = new Set([...body.matchAll(/^\s*(?:pub(?:\([^)]*\))? )?(\w+):/gm)].map((field) => field[1]));
			structs.set(match[1], [...(structs.get(match[1]) ?? []), fields]);
			nested.set(
				fields,
				[...body.matchAll(/serde\(flatten\)\]\s*pub \w+: (\w+)/g)].map((field) => field[1])
			);
		}
		const has = (fields: Set<string>, field: string): boolean =>
			fields.has(field) ||
			nested.get(fields)!.some((name) => structs.get(name)?.some((inner) => has(inner, field)));

		const missing: string[] = [];
		let compared = 0;
		for (const match of types.matchAll(/export interface (\w+)(?: extends \w+)? \{/g)) {
			const candidates = structs.get(RENAMED[match[1]] ?? match[1]);
			if (!candidates) continue;
			compared++;
			const body = braces(types, match.index + match[0].length - 1).replace(/\/\*[\s\S]*?\*\//g, '');
			const fields = [...body.matchAll(/^\t(\w+)\??:/gm)].map((field) => field[1]);
			if (!candidates.some((struct) => fields.every((field) => has(struct, field)))) {
				missing.push(`${match[1]}: ${fields.filter((field) => !candidates.some((s) => has(s, field)))}`);
			}
		}
		expect(compared).toBeGreaterThan(40);
		expect(missing).toEqual([]);
	});
});
