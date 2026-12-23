import { writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

// Shared by the release tests and the two WebKitGTK screenshot tools.
/** @template T @param {() => Promise<T>} check */
export async function waitUntil(check, { timeout = 10_000, description = 'condition' } = {}) {
	const deadline = performance.now() + timeout;
	do {
		const result = await check();
		if (result) return result;
		await pause(100);
	} while (performance.now() < deadline);
	throw new Error(`Timed out after ${timeout}ms waiting for ${description}`);
}

/** @param {number} port @param {Record<string, unknown>} capabilities */
export async function startSession(port, capabilities) {
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid WebDriver port');
	const origin = `http://127.0.0.1:${port}`;

	/** @param {string} path @param {string} method @param {unknown} [data] */
	async function request(path, method, data, timeout = 30_000) {
		const res = await fetch(origin + path, {
			method, redirect: 'error', signal: AbortSignal.timeout(timeout),
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(data),
		});
		const reply = await res.json();
		if (!res.ok || !Object.hasOwn(reply, 'value')) {
			throw new Error(`${method} ${path} (${res.status}): ${reply.value?.message ?? 'Invalid WebDriver reply'}`);
		}
		return reply.value;
	}

	const { sessionId } = await request('/session', 'POST', {
		capabilities: { alwaysMatch: capabilities, firstMatch: [{}] },
	}, 90_000);
	if (!sessionId) throw new Error('WebDriver did not return a session ID');
	const base = '/session/' + encodeURIComponent(sessionId);
	/** @param {string} path @param {unknown} data */
	const post = (path, data) => request(base + path, 'POST', data);

	return {
		/** @template T @param {(...args: any[]) => T} fn @param {...unknown} args @returns {Promise<T>} */
		execute(fn, ...args) {
			// Arguments travel as JSON, including W3C element references.
			return post('/execute/sync', { script: `return (${fn.toString()})(...arguments)`, args });
		},
		/** @param {string} selector */
		async find(selector) {
			const using = selector.startsWith('//') ? 'xpath' : 'css selector';
			const elements = await post('/elements', { using, value: selector });
			return elements[0] ?? null;
		},
		/** @param {number} width @param {number} height */
		setWindowSize: (width, height) => post('/window/rect', { width, height }),
		/** @param {string} url */
		url: url => post('/url', { url }),
		/** @param {number} x @param {number} y */
		movePointer: (x, y) => post('/actions', { actions: [{
			type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' },
			actions: [{ type: 'pointerMove', origin: 'viewport', duration: 0, x, y }],
		}] }),
		/** @param {string} file */
		async saveScreenshot(file) {
			const image = await request(base + '/screenshot', 'GET');
			await writeFile(file, Buffer.from(image, 'base64'));
		},
		deleteSession: () => request(base, 'DELETE', undefined, 5_000),
	};
}
