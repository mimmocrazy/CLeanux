import { t, number } from './i18n/index.svelte';
import type { Plain } from './i18n/index.svelte';

/**
 * Phase 64 — the line under a page's title is a sentence made of measured figures. These are the
 * three pieces every one of them is built from, so "1 port" and "2 ports" are decided once.
 */

/** "1,284 packages", "1 package". */
export const plural = (count: number, one: Plain, many: Plain): string => `${number(count)} ${t(count === 1 ? one : many)}`;

/** "a", "a and b", "a, b and c". */
export function listed(parts: readonly string[]): string {
	if (parts.length < 2) return parts.join('');
	return t('{first} and {last}', { first: parts.slice(0, -1).join(', '), last: parts[parts.length - 1] });
}
