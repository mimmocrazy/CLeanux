/** Phase 64: a stand-in for `@tauri-apps/api/webview`; a browser page has no Tauri zoom to set. */
export function getCurrentWebview() {
	return { setZoom: async () => {} };
}
