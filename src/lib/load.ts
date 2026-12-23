/**
 * The one place the load ramp's thresholds live.
 *
 * Three components read a percentage and need to agree on what "high" means — the disk usage
 * bars, a directory's share of its own level in the Disk tree, and the process table's own
 * CPU%/MEM% columns. A boundary duplicated three times is three chances for one of them to
 * drift by a rounding error and disagree with the others about the same number.
 *
 * Phase 24B moved Home's own CPU/memory headlines and per-core equalizer off this ramp
 * entirely — their fixed identity hue never changes with load, and the per-core alarm now
 * checks the same 85% boundary directly rather than through `loadTier()`. This module and its
 * remaining callers are otherwise unaffected.
 *
 * Phase 24H adds a fourth: `ContainerRow`'s own CPU%/memory% columns, via the same local
 * one-line `alarmColor()` wrapper `ProcessList` already uses — the 85% boundary and nothing
 * below it, since Docker's rows carry no ramp of their own.
 */
export type LoadTier = 'idle' | 'moderate' | 'high' | 'critical';

/** `null`/`undefined` in, `null` out — a reading that was never taken is never coloured. */
export function loadTier(percent: number | null | undefined): LoadTier | null {
	if (percent === null || percent === undefined || Number.isNaN(percent)) return null;

	const clamped = Math.min(100, Math.max(0, percent));
	if (clamped < 40) return 'idle';
	if (clamped < 70) return 'moderate';
	if (clamped < 85) return 'high';
	return 'critical';
}
