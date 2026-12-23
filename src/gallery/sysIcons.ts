/**
 * Phase 61B: application icons for the gallery's Running mockup.
 *
 * Empty here, so vitest and any machine without the icons get the monogram fallback — the same
 * thing `AppIcon` draws in the app when `Icon=` resolves to nothing. `vite.gallery.config.ts`
 * replaces this module with the icons it finds on the machine running the gallery, inlined as
 * data URLs, so nobody's icons are ever committed to this repository.
 */
export const SYS_ICONS: Record<string, string> = {};
