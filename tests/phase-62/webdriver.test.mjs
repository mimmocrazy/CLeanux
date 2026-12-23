import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startSession, waitUntil } from '../phase-12-e2e-qa/support/webdriver.mjs';
import { clickAndAssertResponsive } from '../phase-12-e2e-qa/support/responsiveness.mjs';

function mockDriver(t, replies) {
	const commands = [];
	t.mock.method(globalThis, 'fetch', async (url, options) => {
		const { origin, pathname } = new URL(url);
		assert.equal(origin, 'http://127.0.0.1:4444');
		assert.equal(options.redirect, 'error');
		assert.ok(replies.length, 'unexpected extra command');
		commands.push([options.method, pathname, options.body && JSON.parse(options.body)]);
		const value = replies.shift();
		return Response.json({ value }, { status: value?.error ? 500 : 200 });
	});
	return commands;
}

test('the session uses W3C capabilities and retains WebKit element references', async t => {
	const el = { 'element-6066-11e4-a52e-4f735466cecf': 'refresh' };
	const sent = mockDriver(t, [{ sessionId: 'demo' }, [], [el], null, 'true', 'false', null]);
	const options = { 'tauri:options': { application: '/tmp/test-app' } };
	const browser = await startSession(4444, options);
	assert.equal(await browser.find('//p'), null);
	const button = await browser.find('button');
	assert.deepEqual(button, el);
	const measurement = await clickAndAssertResponsive(browser, button);
	assert.equal(measurement.roundTrips.length, 2);
	await browser.deleteSession();
	assert.deepEqual(sent[0], ['POST', '/session', { capabilities: { alwaysMatch: options, firstMatch: [{}] } }]);
	assert.deepEqual(sent[1][2], { using: 'xpath', value: '//p' });
	assert.deepEqual(sent[2][2], { using: 'css selector', value: 'button' });
	assert.deepEqual(sent[3][2].args, [el]);
	assert.match(sent[3][2].script, /click\(/);
	assert.match(sent[4][2].script, /aria-busy/);
	assert.deepEqual(sent.at(-1), ['DELETE', '/session/demo', undefined]);
});

test('driver errors fail the test and cannot look like an absent optional component', async t => {
	mockDriver(t, [{ sessionId: 'demo' }, { error: 'invalid session id', message: 'lost session' }]);
	const browser = await startSession(4444, {});
	await assert.rejects(browser.find('button'), /lost session/);
});

test('a missing busy state fails the refresh assertion', async t => {
	mockDriver(t, [{ sessionId: 'demo' }, null, null]);
	const browser = await startSession(4444, {});
	await assert.rejects(clickAndAssertResponsive(browser, {}), /lost its aria-busy/);
});

test('a slow renderer fails even if the command eventually completes', async t => {
	mockDriver(t, [{ sessionId: 'demo' }, null, 'false']);
	const browser = await startSession(4444, {});
	const now = t.mock.method(performance, 'now');
	let ms = 0;
	now.mock.mockImplementation(() => ms += 900);
	await assert.rejects(clickAndAssertResponsive(browser, {}), /renderer stalled/);
});

test('missing session IDs and expired waits fail explicitly', async t => {
	mockDriver(t, [{}]);
	await assert.rejects(startSession(4444, {}), /session ID/);
	await assert.rejects(waitUntil(() => false, { timeout: 1, description: 'header' }), /header/);
});

test('the visual tools use the same session for navigation, window size and pointer actions', async t => {
	const sent = mockDriver(t, [{ sessionId: 'mini' }, null, null, null, null]);
	const browser = await startSession(4444, { 'webkitgtk:browserOptions': { binary: 'MiniBrowser' } });
	await browser.setWindowSize(800, 560);
	await browser.url('http://127.0.0.1:1430/');
	await browser.movePointer(50, 20);
	await browser.deleteSession();
	assert.deepEqual(sent[1], ['POST', '/session/mini/window/rect', { width: 800, height: 560 }]);
	assert.equal(sent[2][1], '/session/mini/url');
	assert.equal(sent[3][1], '/session/mini/actions');
	assert.deepEqual(sent[3][2].actions[0].actions[0],
		{ type: 'pointerMove', origin: 'viewport', duration: 0, x: 50, y: 20 });
});
