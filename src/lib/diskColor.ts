import { loadTier } from './load';

/**
 * Disk Usage's own ramp — Phase 24F.
 *
 * `FilesystemBars` (how full a mount *is*, against a ceiling) and `DiskTree` (an entry's share
 * of its own folder, a sibling comparison) used to share `loadColor()`'s green-to-red ramp with
 * everything else that reads a percentage. That ramp is right for Ports/Docker/the process
 * table, where "high" always means "getting dangerous" — but the Disk tab has its own visual
 * identity (pink toward purple, `--metric-disk-ramp-start`/`-end` in `app.css`) and the shared
 * green/amber/orange mid-tiers fought it rather than living inside it. `loadColor()`'s other
 * three callers are unaffected — this module exists only for the two Disk components.
 *
 * The 85% alarm boundary itself is not reopened: it is still `loadTier()`'s own "critical"
 * threshold, still resolves to `--load-critical`, and is still the one point where either
 * component departs from its own ramp. Below that boundary, the reading blends linearly between
 * the two ramp ends rather than stepping through named tiers, since a two-stop gradient has no
 * natural break points of its own to name.
 */
export function diskColor(percent: number | null | undefined): string {
	if (percent === null || percent === undefined || Number.isNaN(percent)) {
		return 'var(--color-ink-faint)';
	}

	if (loadTier(percent) === 'critical') return 'var(--load-critical)';

	// Clamped to the 0–84 range that precedes the alarm boundary, so 84% (the highest
	// non-critical reading) lands at the ramp's far end rather than stopping short of it.
	const clamped = Math.min(84, Math.max(0, percent));
	const weight = Math.round((clamped / 84) * 100);
	return `color-mix(in srgb, var(--metric-disk-ramp-end) ${weight}%, var(--metric-disk-ramp-start))`;
}
