/**
 * Phase 61A: a stand-in for `@tauri-apps/api/core` inside the design gallery.
 *
 * `vite.gallery.config.ts` aliases the real module to this one, so a view rendered in the gallery
 * calls `invoke` exactly as it does in the app and gets whatever the current gallery page has
 * registered for that command. A command nobody registered rejects loudly, so a state page that
 * forgot a fixture shows an error state instead of hanging on a spinner.
 */

type Handler = (args?: Record<string, unknown>) => unknown;

const handlers = new Map<string, Handler>();

/** Answer `command` with `handler` for the rest of this page's life. */
export function register(command: string, handler: Handler): void {
	handlers.set(command, handler);
}

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const handler = handlers.get(command);
	if (!handler) throw new Error(`gallery: no fixture registered for "${command}"`);
	return (await handler(args)) as T;
}

export function isTauri(): boolean {
	return false;
}
