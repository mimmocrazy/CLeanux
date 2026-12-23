/**
 * Phase 61B: a stand-in for `@tauri-apps/api/window` inside the design gallery.
 *
 * `Titlebar` calls `getCurrentWindow()` when it mounts, and the real module throws outside a Tauri
 * window. The gallery only needs the controls drawn, so every call here is a no-op.
 */
const noop = async () => {};

export function getCurrentWindow() {
	return {
		minimize: noop,
		close: noop,
		toggleMaximize: noop,
		isMaximized: async () => false,
		onResized: async () => () => {},
	};
}
