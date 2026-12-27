import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');

export interface RustMessage {
	/** The sentence with its `{placeholders}` as Rust has them. */
	text: string;
	where: string;
}

function sources(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return ['tests', 'target', 'benches'].includes(entry.name) ? [] : sources(path);
		return entry.name.endsWith('.rs') ? [path] : [];
	});
}

interface Token {
	kind: 'text' | 'code';
	value: string;
	line: number;
}

/** Splits a source into its string literals and everything else, comments dropped. */
function tokens(source: string): Token[] {
	const found: Token[] = [];
	const pattern =
		/\/\/[^\n]*|\/\*[\s\S]*?\*\/|b?r(#*)"[\s\S]*?"\1|(b?)"((?:[^"\\]|\\[\s\S])*)"|'(?:[^'\\\n]|\\[^\n]{1,8}?)'|[^/"'br]+|[\s\S]/g;
	let line = 1;
	for (const match of source.matchAll(pattern)) {
		const whole = match[0];
		if (match[3] !== undefined) {
			const value = match[3]
				.replace(/\\\n\s*/g, '')
				.replace(/\\n/g, '\n')
				.replace(/\\(["\\'])/g, '$1');
			found.push({ kind: 'text', value, line });
		} else if (!whole.startsWith('//') && !whole.startsWith('/*')) {
			found.push({ kind: 'code', value: whole, line });
		}
		line += whole.split('\n').length - 1;
	}
	return found;
}

/** What precedes a literal says what it is for. These never reach a screen. */
const NOT_SHOWN = /(?:\b(?:e?println|print|eprint|panic|unreachable|assert|assert_eq|assert_ne|debug_assert|todo|write|writeln)!\s*\([^;]*|\b(?:expect|expect_err|arg|args|contains|starts_with|ends_with|strip_prefix|strip_suffix|split|split_once|find|trim_start_matches|trim_end_matches|Command::new|cfg|doc|audit|log_\w+)\s*\(\s*&?|#\[[^\]]*)$/;

/** Every sentence the Rust side can put together, outside its own tests. */
export function rustMessages(dirs: string[]): RustMessage[] {
	return dirs.flatMap((dir) => sources(join(ROOT, dir))).flatMap((file) => {
		const source = readFileSync(file, 'utf-8').split(/\n#\[cfg\(test\)\]\nmod \w+ \{/)[0];
		const out: RustMessage[] = [];
		let before = '';
		for (const token of tokens(source)) {
			if (token.kind === 'code') {
				before = (before + token.value).slice(-400);
				continue;
			}
			// Two words with a space between them: a path, a flag or a key is not a sentence.
			if (/[A-Za-z]{2,}[^\n]* [^\n]*[a-z]{2,}/.test(token.value) && !NOT_SHOWN.test(before)) {
				out.push({ text: token.value, where: `${relative(ROOT, file)}:${token.line}` });
			}
			before += '""';
		}
		return out;
	});
}
