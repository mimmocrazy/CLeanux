/**
 * Phase 61D: a stand-in for `@tauri-apps/api/event` inside the design gallery.
 *
 * The Docker view subscribes to `docker://stats` when it mounts. Here `listen` only records the
 * handler, and a gallery page that wants live figures on screen calls `emit` itself.
 */
type Handler = (event: { payload: unknown }) => void;

const handlers = new Map<string, Handler[]>();

export type UnlistenFn = () => void;

export async function listen<T>(name: string, handler: (event: { payload: T }) => void): Promise<UnlistenFn> {
	const list = handlers.get(name) ?? [];
	list.push(handler as Handler);
	handlers.set(name, list);
	return () => handlers.set(name, (handlers.get(name) ?? []).filter((h) => h !== handler));
}

/** Deliver `payload` to every handler listening for `name`, as the Rust side would. */
export function emit(name: string, payload: unknown): void {
	for (const handler of handlers.get(name) ?? []) handler({ payload });
}
