import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse } from 'svelte/compiler';
import ts from 'typescript';

const SRC = resolve(__dirname, '../../src');

/** The functions whose first arguments are looked up in the catalogue. */
const TRANSLATES = /^(?:t|tn|tb|plural)$/;
/** Attributes a person reads or hears. Those of a component are its props. */
const SPOKEN = /^(?:title|alt|placeholder|aria-(?:label|description|valuetext|roledescription)|.*(?:[Ll]abel|[Tt]itle|[Hh]int|[Dd]escription|[Mm]essage|[Cc]aption|[Tt]ext|[Nn]ote|[Hh]eading|[Pp]laceholder))$/;

export interface Found {
	where: string;
	text: string;
}

export interface Sources {
	/** Text a person can read, written as it is rather than looked up. */
	bare: Found[];
	/** Sentences put together from pieces, which only holds in the language they were written for. */
	pieced: Found[];
	/** Every string written in the code: what a key has to be among to be in use. */
	literals: Set<string>;
	/** Catalogue lookups made once, when the module loads: they would keep the first language. */
	frozen: Found[];
}

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return ['gallery', 'i18n'].includes(entry.name) ? [] : files(path);
		return /\.(?:svelte|ts)$/.test(entry.name) ? [path] : [];
	});
}

/** A sentence, or one capitalised word: an identifier, a class or an event name is neither. */
function reads(text: string): boolean {
	const said = text.trim();
	return /[A-Za-z]{2}/.test(said) && ((/\s/.test(said) && /[a-z]{2}/.test(said)) || /^[A-Z][a-z]/.test(said));
}

type Node = { type?: string; start: number; end: number; [key: string]: unknown };

export function readSources(): Sources {
	const out: Sources = { bare: [], pieced: [], literals: new Set(), frozen: [] };

	for (const file of files(SRC)) {
		const source = readFileSync(file, 'utf-8');
		const at = (position: number) => `${relative(SRC, file)}:${source.slice(0, position).split('\n').length}`;

		const script = (code: string, offset: number, loadedOnce: boolean) => {
			const tree = ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true);
			const visit = (node: ts.Node, inFunction: boolean): void => {
				if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return;
				const inside = inFunction || ts.isFunctionLike(node);
				if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && TRANSLATES.test(node.expression.text)) {
					if (loadedOnce && !inside) out.frozen.push({ where: at(offset + node.getStart(tree)), text: node.getText(tree) });
				}
				if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
					out.literals.add(node.text);
					if (reads(node.text)) out.bare.push({ where: at(offset + node.getStart(tree)), text: node.text });
					/* One word or another, chosen inside a longer text: "3 process" or "3 processes". */
					if (/^[a-z]{3,}$/.test(node.text) && ts.isConditionalExpression(node.parent)) {
						let up: ts.Node = node.parent;
						while (ts.isConditionalExpression(up) || ts.isParenthesizedExpression(up)) up = up.parent;
						if (ts.isTemplateSpan(up)) out.pieced.push({ where: at(offset + node.getStart(tree)), text: node.text });
					}
				} else if (ts.isTemplateExpression(node)) {
					const text = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('{}');
					if (reads(text)) out.bare.push({ where: at(offset + node.getStart(tree)), text });
					if (/\{\} \{\}[?.!]$/.test(text)) out.pieced.push({ where: at(offset + node.getStart(tree)), text });
				}
				ts.forEachChild(node, (child) => visit(child, inside));
			};
			visit(tree, false);
		};

		if (file.endsWith('.ts')) {
			script(source, 0, true);
			continue;
		}

		const ast = parse(source, { modern: true });
		for (const block of [ast.module, ast.instance]) {
			if (!block) continue;
			const { start, end } = block.content as unknown as Node;
			script(source.slice(start, end), start, block === ast.module);
		}
		const markup = (node: unknown): void => {
			if (Array.isArray(node)) return node.forEach(markup);
			if (node === null || typeof node !== 'object') return;
			const part = node as Node;
			if (typeof part.type !== 'string') return;
			if (part.type === 'Text') {
				if (/[A-Za-z]{2}/.test(part.data as string)) out.bare.push({ where: at(part.start), text: (part.data as string).trim().replace(/\s+/g, ' ') });
				return;
			}
			if (part.type === 'Attribute' || part.type === 'StyleDirective') {
				const { value } = part;
				if (!Array.isArray(value)) return markup(value);
				const whole = (value as Node[]).map((piece) => (piece.type === 'Text' ? piece.data : '{}')).join('');
				if (/\{\} \{\}[?.!]$/.test(whole)) out.pieced.push({ where: at(part.start), text: whole });
				for (const piece of value as Node[]) {
					if (piece.type !== 'Text') markup(piece);
					else if (SPOKEN.test(part.name as string) && /[A-Za-z]{2}/.test(piece.data as string)) out.bare.push({ where: at(part.start), text: piece.data as string });
				}
				return;
			}
			if (part.type === 'ExpressionTag') return markup(part.expression);
			if (/Expression$|^Literal$|^TemplateLiteral$|^Identifier$/.test(part.type)) return script(`(${source.slice(part.start, part.end)})`, part.start - 1, false);
			if (part.type === 'ConstTag') {
				const { start, end } = part.declaration as Node;
				return script(source.slice(start, end), start, false);
			}
			for (const key of ['fragment', 'nodes', 'attributes', 'expression', 'test', 'consequent', 'alternate', 'body', 'fallback', 'pending', 'then', 'catch', 'key', 'value']) markup(part[key]);
		};
		markup(ast.fragment);
		for (const written of source.matchAll(/^\s*content:.*["'][^"']*[A-Za-z]{2}[^"']*["']/gm)) out.bare.push({ where: at(written.index), text: written[0].trim() });
	}
	return out;
}
