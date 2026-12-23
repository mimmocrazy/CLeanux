import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, closeSync, constants, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSession, waitUntil } from './webdriver.mjs';

const application = fileURLToPath(new URL('../../../target/release/cleanux', import.meta.url));

// Ask the OS for two distinct unused ports before starting the proxy and its native driver.
async function driverPorts() {
	const servers = [createServer(), createServer()];
	try {
		for (const server of servers) {
			server.listen(0, '127.0.0.1');
			await once(server, 'listening');
		}
		return servers.map(server => {
			const address = server.address();
			if (!address || typeof address === 'string') throw new Error('No TCP port assigned');
			return address.port;
		});
	} finally {
		for (const server of servers) server.close();
	}
}

export async function launchDesktop() {
	accessSync(application, constants.X_OK);
	const [port, nativePort] = await driverPorts();
	const profile = mkdtempSync(join(tmpdir(), 'cleanux-e2e-'));
	/** @type {import('node:child_process').ChildProcess | undefined} */
	let driver;
	function cleanup() {
		if (driver?.pid && driver.exitCode === null && driver.signalCode === null) {
			// The driver, WebKitWebDriver and the test app are in their own process group.
			try { process.kill(-driver.pid, 'SIGTERM'); } catch (error) {
				if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
			}
		}
		rmSync(profile, { recursive: true, force: true });
	}
	process.once('exit', cleanup);
	try {
		mkdirSync(join(profile, 'cleanux'));
		writeFileSync(join(profile, 'cleanux/preferences.json'), JSON.stringify({ onboarding_completed: true }));
		mkdirSync('logs', { recursive: true });
		const log = openSync('logs/driver.log', 'w');
		try {
			driver = spawn(process.env.TAURI_DRIVER ?? 'tauri-driver', [
				'--port', String(port), '--native-port', String(nativePort),
			], {
				detached: true, stdio: ['ignore', log, log],
				env: { ...process.env, XDG_CONFIG_HOME: profile },
			});
		} finally {
			closeSync(log);
		}
		await once(driver, 'spawn');
		await waitUntil(async () => {
			if (!driver || driver.exitCode !== null || driver.signalCode !== null) throw new Error('Driver exited. See logs/driver.log');
			try {
				const response = await fetch(`http://127.0.0.1:${port}/status`, {
					signal: AbortSignal.timeout(1000), redirect: 'error',
				});
				return response.ok && (await response.json()).value?.ready;
			} catch { return false; }
		}, { timeout: 30_000, description: 'tauri-driver readiness (see logs/driver.log)' });
		const browser = await startSession(port, { 'tauri:options': { application } });
		return {
			browser,
			async stop() {
				try { await browser.deleteSession(); }
				finally { process.off('exit', cleanup); cleanup(); }
			},
		};
	} catch (error) {
		process.off('exit', cleanup);
		cleanup();
		throw error;
	}
}
