// Write the notices of everything CLeanux is built from and ships inside its own files.
// Most of these licences ask for their text to travel with the program, so a dependency
// without one stops the release instead of being left out of the list.
import { execFileSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [output] = process.argv.slice(2);
if (!output) throw new Error('Usage: third-party-notices.mjs OUTPUT');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const inRoot = (...parts) => join(root, ...parts);

// What the frontend bundle contains. svelte's runtime brings clsx and esm-env.
const FRONTEND = [
	'@fontsource-variable/inter',
	'@fontsource/jetbrains-mono',
	'@lucide/svelte',
	'@tauri-apps/api',
	'clsx',
	'esm-env',
	'svelte'
];

// Published without the text of the licence they declare: take it from the crate next to
// them in the same repository, or from the copy kept in packaging/licenses.
const ELSEWHERE = {
	'alloc-stdlib': { crate: 'alloc-no-stdlib' },
	dlopen2: { file: 'packaging/licenses/dlopen2' },
	dlopen2_derive: { file: 'packaging/licenses/dlopen2' },
	'libappindicator-sys': { crate: 'libappindicator' },
	selectors: { crate: 'cssparser' },
	siphasher: { crate: 'libappindicator' }
};

// A file that only names the licence is a pointer, and shorter than any licence in use here.
const complete = (found) => found.some((text) => text.length > 600);

const LICENCE = /^(licen[cs]e|copying|copyright|notice|unlicense)/i;

function texts(folder) {
	return readdirSync(folder, { withFileTypes: true })
		.sort((a, b) => (a.name < b.name ? -1 : 1))
		.filter((entry) => LICENCE.test(entry.name) && !/\.(rs|js|ts|toml)$/i.test(entry.name))
		.flatMap((entry) => {
			const path = join(folder, entry.name);
			if (entry.isDirectory()) return readdirSync(path).sort().map((f) => join(path, f));
			return [path];
		})
		.map((path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim())
		.filter(Boolean);
}

function crates() {
	const { packages, resolve, workspace_members } = JSON.parse(
		execFileSync(
			'cargo',
			// prettier-ignore
			['metadata', '--locked', '--format-version', '1', '--filter-platform', 'x86_64-unknown-linux-gnu'],
			{ cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }
		)
	);
	const byId = new Map(packages.map((p) => [p.id, p]));
	const nodes = new Map(resolve.nodes.map((n) => [n.id, n]));
	const reached = new Set();
	const queue = [...workspace_members];
	while (queue.length) {
		const id = queue.pop();
		if (reached.has(id)) continue;
		reached.add(id);
		for (const dep of nodes.get(id).deps) {
			// Tests and build scripts stay on the machine that builds.
			if (dep.dep_kinds.some((k) => k.kind === null)) queue.push(dep.pkg);
		}
	}
	const used = [...reached].map((id) => byId.get(id)).filter((p) => p.source);
	const folder = (p) => dirname(p.manifest_path);
	return used.map((p) => {
		const found = texts(folder(p));
		const other = ELSEWHERE[p.name];
		if (!complete(found) && other?.file) found.push(readFileSync(inRoot(other.file), 'utf8').trim());
		if (!complete(found) && other?.crate) {
			found.push(...texts(folder(used.find((q) => q.name === other.crate))));
		}
		return {
			name: p.name,
			version: p.version,
			licence: p.license ?? 'see its text',
			source: `https://crates.io/crates/${p.name}/${p.version}`,
			texts: found
		};
	});
}

function frontend() {
	for (const file of readdirSync(inRoot('src'), { recursive: true })) {
		if (!/\.(ts|svelte|css)$/.test(file)) continue;
		const code = readFileSync(inRoot('src', file), 'utf8');
		// Imports open or close a line; prose in a comment does neither.
		const imports = /(?:^\s*@?import|^(?:import|export|\})[^'"\n]*\bfrom)\s+['"]([^'"./$][^'"]*)['"]/gm;
		for (const [, target] of code.matchAll(imports)) {
			const name = target.split('/', target.startsWith('@') ? 2 : 1).join('/');
			if (!FRONTEND.includes(name)) throw new Error(`${file} imports ${name}: add it to FRONTEND`);
		}
	}
	return FRONTEND.map((name) => {
		const folder = inRoot('node_modules', name);
		const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
		return {
			name,
			version,
			licence: license,
			source: `https://www.npmjs.com/package/${name}/v/${version}`,
			texts: texts(folder)
		};
	});
}

const byName = (a, b) =>
	a.name === b.name ? (a.version < b.version ? -1 : 1) : a.name < b.name ? -1 : 1;
const rust = crates().sort(byName);
const web = frontend().sort(byName);
const own = { name: 'CLeanux', texts: [readFileSync(inRoot('LICENSE'), 'utf8')] };
const runtime = {
	name: 'AppImage runtime',
	texts: [readFileSync(inRoot('packaging/licenses/appimage-runtime'), 'utf8').trim()]
};

const without = [...rust, ...web].filter((item) => !complete(item.texts));
if (without.length) {
	throw new Error(`No licence text for: ${without.map((i) => `${i.name} ${i.version}`).join(', ')}`);
}

// The same text, wrapped differently, is one text.
const licences = new Map();
for (const item of [own, ...rust, ...web, runtime]) {
	for (const text of item.texts) {
		const key = text.replace(/\s+/g, ' ').trim();
		if (!licences.has(key)) licences.set(key, { text, names: new Set() });
		const label = item.version ? `${item.name} ${item.version}` : item.name;
		licences.get(key).names.add(label);
	}
}

const wrap = (words) => {
	const lines = [''];
	for (const word of words) {
		const last = lines.at(-1);
		if (last && last.length + word.length > 88) lines.push(word);
		else lines[lines.length - 1] = last ? `${last} ${word}` : word;
	}
	return lines.join('\n');
};
const list = (items) =>
	items.map((i) => `${i.name} ${i.version}\n    ${i.licence}\n    ${i.source}`).join('\n');
const rule = '='.repeat(88);

writeFileSync(
	output,
	`THIRD-PARTY NOTICES

CLeanux is distributed under the Apache License 2.0. It is built from the software listed
here, which belongs to its authors and comes under its own licences. All the texts follow
the lists, that of CLeanux first.

Every component in the first two lists is used as published, without changes, and its
source code is at the address beside it. That includes the ones under the Mozilla Public
License 2.0.

${rule}
Rust crates, in cleanux and cleanux-helper

${list(rust)}

The Rust standard library
    MIT OR Apache-2.0
    https://github.com/rust-lang/rust

${rule}
Interface: libraries, icons and fonts

${list(web)}

${rule}
Only in the AppImage

The AppImage also carries system libraries, taken from the Ubuntu release it was built on.
Their copyright notices are inside it, in usr/share/doc, with the licences they name in
usr/share/common-licenses. Their source code is in the Ubuntu archive:
https://launchpad.net/ubuntu

It starts through the runtime of the AppImage project:
https://github.com/AppImage/type2-runtime

${[...licences.values()]
	.map(({ text, names }) => `${rule}\n${wrap([...names].join(', ').split(' '))}\n\n${text.replace(/^\n+|\s+$/g, '')}\n`)
	.join('\n')}`
);
chmodSync(output, 0o644);
console.log(
	`${rust.length} crates, ${web.length} interface packages, ${licences.size} licence texts: ${output}`
);
