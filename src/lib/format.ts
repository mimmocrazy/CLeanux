import { t, tn, number, decimals, type Plain } from './i18n/index.svelte';

/** Formatting helpers for the process list. */

/**
 * Renders a kilobyte count the way a person reads it: "1.2 GB", not "1258291 kB".
 *
 * Uses binary units, matching what the kernel reports.
 */
export function formatMemory(kilobytes: number): string {
	if (!Number.isFinite(kilobytes) || kilobytes < 0) {
		return t('unknown');
	}
	if (kilobytes < 1024) {
		return `${Math.round(kilobytes)} kB`;
	}

	const megabytes = kilobytes / 1024;
	if (megabytes < 1024) {
		return `${short(megabytes)} MB`;
	}

	const gigabytes = megabytes / 1024;
	return `${decimals(gigabytes, 1)} GB`;
}

/** One decimal below ten, none from there up. */
const short = (value: number): string => (value < 10 ? decimals(value, 1) : String(Math.round(value)));

/**
 * Renders a byte count the way a person reads it: "1.2 GB", not "1258291000 bytes".
 *
 * Uses binary units, matching `formatMemory` — the cleanup scan reports bytes rather than
 * kilobytes, since its items are file sizes, not kernel memory pages.
 */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) {
		return t('unknown');
	}
	if (bytes < 1024) {
		return `${Math.round(bytes)} B`;
	}

	const kilobytes = bytes / 1024;
	if (kilobytes < 1024) {
		return `${short(kilobytes)} kB`;
	}

	const megabytes = kilobytes / 1024;
	if (megabytes < 1024) {
		return `${short(megabytes)} MB`;
	}

	const gigabytes = megabytes / 1024;
	return `${decimals(gigabytes, 1)} GB`;
}

/**
 * Turns the counts and sizes in a backend outcome into the way the rest of the app says them:
 * "Deleted 1 item(s), freeing 4096000 bytes" becomes "Deleted 1 item, freeing 3.9 MB".
 *
 * The backend and the helper report exact bytes, which is right for the audit trail. Nobody
 * reads ten digits in a message that stays for four seconds.
 */
export function readableOutcome(message: string): string {
	return String(message ?? '')
		.replace(/\b(\d+) (item|file)\(s\)( were)?/g, (_, count: string, noun: string, were?: string) =>
			count === '1' ? `1 ${noun}${were ? ' was' : ''}` : `${count} ${noun}s${were ?? ''}`
		)
		.replace(/\b(\d+) bytes\b/g, (_, bytes: string) => formatBytes(Number(bytes)));
}

/**
 * Renders a disk-tree entry's share of its folder — Phase 24C.
 *
 * A folder using a genuine sliver of its parent (a `.cache` subfolder at 0.04%, say) used to
 * round straight to "0%", the same text a folder with nothing in it gets. That collapsed two
 * different facts into one string. `0%` stays reserved for the real thing: an entry that
 * measured to exactly nothing. Anything above that but too small for a whole percent to read
 * gets `"< 0.1%"`, and anything from there up to a full percent gets one decimal place, so the
 * reader can tell "barely anything" from "actually empty" and "small but real" apart. From 1%
 * up, this reverts to the plain whole-number style used everywhere else in the app (Home's
 * `"{pct}% full"` badges, this same tree's larger entries) — precision that would not change
 * what anyone does with the number is not worth a decimal point.
 */
export function formatShare(percent: number): string {
	if (percent <= 0) {
		return '0%';
	}
	if (percent < 0.05) {
		return `< ${decimals(0.1, 1)}%`;
	}
	if (percent < 1) {
		return `${decimals(percent, 1)}%`;
	}
	return `${Math.round(percent)}%`;
}

/** "1 process" / "7 processes" — never "1 processes". */
export function formatProcessCount(count: number): string {
	return tn(count, '{n} process', '{n} processes');
}

/**
 * Renders CPU usage.
 *
 * `null` means "not measured yet", which is a different statement from "idle" and must not
 * be rendered as 0%: usage only exists as a difference between two readings, so the first
 * listing after start-up genuinely does not know.
 */
export function formatCpu(percent: number | null): string {
	if (percent === null || !Number.isFinite(percent)) {
		return '\u2014';
	}
	// Below a twentieth of a percent, a number is noise; the point is "not busy".
	if (percent < 0.05) {
		return '0%';
	}
	return `${short(percent)}%`;
}

/**
 * Renders a load-average reading — "0.42", always to two decimal places, so three numbers
 * (1m/5m/15m) sitting side by side line up at the same width instead of one going ragged at
 * a whole number. `null` means `/proc/loadavg` was not readable, not "the machine is idle",
 * so it renders the same dash `formatCpu` uses for its own "not measured" case.
 */
export function formatLoad(value: number | null | undefined): string {
	if (value === null || value === undefined || !Number.isFinite(value)) {
		return '—';
	}
	return decimals(value, 2);
}

/**
 * Renders a whole count with thousands separators — "1,842" rather than "1842" — for the one
 * place on Home dense enough with digits (Tasks / Threads) that grouping actually helps the
 * eye. `null` is "the kernel did not report this count" (system thread count needs a 4th
 * `/proc/loadavg` field that is not guaranteed on every kernel), never fabricated as 0.
 */
export function formatCount(value: number | null | undefined): string {
	if (value === null || value === undefined || !Number.isFinite(value)) {
		return '—';
	}
	return number(Math.round(value));
}

/**
 * Renders a disk I/O rate.
 *
 * `null` is "no honest figure exists" — the kernel denied the read, the pid was recycled, or
 * this is the first sample. It renders as a dash, never as "0 B/s": on a typical machine
 * roughly three quarters of processes cannot be measured at all, and a column of confident
 * zeroes would describe a busy system as idle.
 */
export function formatRate(bytesPerSecond: number | null | undefined): string {
	if (bytesPerSecond === null || bytesPerSecond === undefined || !Number.isFinite(bytesPerSecond)) {
		return '—';
	}
	// Below a kilobyte a second there is nothing moving worth a number.
	if (bytesPerSecond < 1024) {
		return '0 B/s';
	}
	return `${formatBytes(bytesPerSecond)}/s`;
}

/**
 * Renders the network interface kind `classify_iface` read from sysfs, for the Network card's
 * header-aside. Only Wi-Fi and Ethernet get a word — `'other'` (loopback, a Docker bridge, a
 * VPN tunnel) is a real classification, not a missing one, but "Other" next to an interface
 * name reads as a guess this app is not making, so it renders as nothing rather than a vague
 * label. `null`/`undefined` (no interface identified at all) does the same.
 */
export function formatIfaceKind(kind: 'wifi' | 'ethernet' | 'other' | null | undefined): string | null {
	switch (kind) {
		case 'wifi':
			return 'Wi-Fi';
		case 'ethernet':
			return 'Ethernet';
		default:
			return null;
	}
}

/**
 * Renders the CPU's clock speed, as read from `cpufreq` sysfs or `/proc/cpuinfo`.
 *
 * `null` is "neither source was readable" — some virtualized environments expose neither. It
 * renders as a dash, never a fabricated speed.
 */
export function formatFrequency(ghz: number | null): string {
	if (ghz === null || !Number.isFinite(ghz)) {
		return '—';
	}
	return `${decimals(ghz, 1)} GHz`;
}

/** A file descriptor count, or a dash when the kernel would not say. */
export function formatFdCount(count: number | null | undefined): string {
	return count === null || count === undefined ? '—' : String(count);
}

/**
 * A thread count, or a dash when nothing in the application could be counted.
 *
 * Same rule as every other figure here: `null` means nobody measured it. A group where one
 * member's `stat` line could not be parsed reports the members that could — an undercount that
 * sits visibly next to the process count — and a group where none could reports nothing at all.
 */
export function formatThreadCount(count: number | null | undefined): string {
	return count === null || count === undefined ? '—' : String(count);
}

/**
 * How long something has been running, as a person would say it: "3h 12m", "just now".
 */
export function formatDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) {
		return t('unknown');
	}
	if (seconds < 60) {
		return t('just now');
	}

	// The day's letter is the only one that changes: "3d 4h" is "3g 4h" in Italian.
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) {
		return `${minutes}m`;
	}

	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		const remainder = minutes % 60;
		return remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
	}

	const days = Math.floor(hours / 24);
	const remainingHours = hours % 24;
	return remainingHours === 0 ? t('{n}d', { n: days }) : `${t('{n}d', { n: days })} ${remainingHours}h`;
}

/**
 * Seconds since a group's oldest process started, from its start ticks.
 *
 * Needs the machine's boot time, because /proc reports start times in clock ticks since
 * boot rather than as a wall clock.
 */
export function secondsSinceStart(
	startedTicks: number,
	bootTimeEpoch: number,
	ticksPerSecond: number,
	nowEpoch: number = Date.now() / 1000
): number {
	if (bootTimeEpoch <= 0 || ticksPerSecond <= 0) {
		return Number.NaN;
	}
	const startedAt = bootTimeEpoch + startedTicks / ticksPerSecond;
	return Math.max(0, nowEpoch - startedAt);
}

/**
 * Describes where an application came from, for the row subtitle.
 */
export function formatOrigin(origin: { kind: string; name?: string; app_id?: string }): string {
	switch (origin.kind) {
		case 'deb':
			return t('System package');
		case 'snap':
			return 'Snap';
		case 'flatpak':
			return 'Flatpak';
		case 'user':
			return t('Installed|one');
		default:
			return t('Unknown');
	}
}

const STATE_NAMES = {
	running: 'running',
	paused: 'paused',
	restarting: 'restarting',
	exited: 'exited',
	created: 'created',
	dead: 'dead',
	removing: 'removing'
} as const satisfies Record<Extract<import('./types').ContainerState, string>, Plain>;

/**
 * Renders a container state as a word.
 *
 * A state this build has not heard of arrives as `{ unknown: "…" }` and is shown by its own
 * name: relabelling it "other" would hide what the daemon actually said.
 */
export function formatContainerState(state: import('./types').ContainerState): string {
	return typeof state === 'string' ? t(STATE_NAMES[state]) : state.unknown;
}

/**
 * Whether a bare `docker rm` would succeed on a container in this state: the same three
 * `crates/cleanux-docker`'s `ContainerState::is_deletable` recognises. `paused` is still running
 * underneath, `removing` is already mid-removal, and an unrecognised state is refused the same way
 * the backend refuses it: this build cannot reason about what it is.
 *
 * It asks the state and never its name, which is a translation.
 */
export function isDeletableState(state: import('./types').ContainerState): boolean {
	return state === 'created' || state === 'exited' || state === 'dead';
}

/**
 * Which `Badge` tone a socket state gets — Phase 22C.
 *
 * Three buckets, and the reason there are only three is that a table is scanned, not read: a
 * socket is up and waiting, it is carrying traffic, or it is somewhere in the middle of being
 * set up or torn down and will resolve on its own. None of these is a verdict, which is why
 * they use the `--state-*` family and never the classification fills.
 *
 * A state code this build has no name for gets no tone: colouring an unknown would be claiming
 * to have recognised it.
 */
export function socketTone(
	state: import('./types').SocketState
): 'open' | 'active' | 'transient' | undefined {
	if (typeof state !== 'string') return undefined;

	switch (state) {
		case 'listen':
			return 'open';
		case 'established':
			return 'active';
		default:
			// syn_sent, syn_recv, fin_wait1, fin_wait2, time_wait, close, close_wait, last_ack,
			// closing — every one of them a state the kernel leaves on its own.
			return 'transient';
	}
}

/**
 * Which `Badge` tone a socket's transport gets — Phase 23D.
 *
 * TCP holds a connection open; UDP never has one to hold. That is a categorical fact about the
 * kernel exactly like the socket states above, not a judgement — a stream is not "better than"
 * a datagram — so it reads from the same `--state-*` family rather than opening a new one.
 */
export function protocolTone(protocol: import('./types').Protocol): 'stream' | 'datagram' {
	return protocol === 'tcp' || protocol === 'tcp6' ? 'stream' : 'datagram';
}

/**
 * The exit code out of a stopped container's status line, or `null` when there is not one.
 *
 * Docker reports status as free text — `Exited (137) 3 hours ago`, `Up 2 hours`. The code in
 * the parentheses is the only part of it worth colouring, and it is read rather than requested
 * because the daemon does not send it as a field of its own.
 */
export function containerExitCode(status: string): number | null {
	const match = /^Exited \((\d+)\)/.exec(status);
	return match ? Number(match[1]) : null;
}

/**
 * Since when a container is in its state: the status line without the state, which the badge
 * beside it already says. `Up 3 hours (unhealthy)` is `3 hours, unhealthy`, `Exited (0) 2 days
 * ago` is `2 days ago`, and `Created` is nothing at all.
 */
export function containerSince(status: string): string {
	const since = status.replace(/^(?:Up|(?:Exited|Restarting) \(\d+\)|Created|Dead|Removal In Progress)\s*/, '');
	const health = /\s*\(([^)]*)\)$/.exec(since);
	if (!health) return since;
	const rest = since.slice(0, health.index);
	// "(Paused)" is the state again; "(healthy)" is news.
	return /^paused$/i.test(health[1]) ? rest : [rest, health[1]].filter(Boolean).join(', ');
}

/**
 * How a stopped container's exit code should read.
 *
 * `0` is a container that finished its job, and colouring that would be this app inventing a
 * problem. `137` is `128 + SIGKILL` — the OOM killer, or a `docker stop` that ran out of
 * patience — which is worth a look but is not a thing anyone is about to do irreversibly, so it
 * is Check-First rather than danger. Anything else non-zero is a failure, said plainly.
 */
export function exitCodeVariant(code: number | null): 'neutral' | 'check-first' | 'danger' {
	if (code === null || code === 0) return 'neutral';
	return code === 137 ? 'check-first' : 'danger';
}

/**
 * Renders a container's CPU figure.
 *
 * `null` is a dash, never `0.0%`. On the first tick of a stats stream there is nothing to
 * subtract from, and a confident zero there would be a measurement nobody took — the same
 * invention this project refused in the process manager.
 */
export function formatContainerCpu(percent: number | null | undefined): string {
	if (percent === null || percent === undefined || !Number.isFinite(percent)) {
		return '—';
	}
	if (percent < 0.05) {
		return '0%';
	}
	// Above one core, the decimal is noise next to a three-digit percentage.
	return `${short(percent)}%`;
}

/**
 * Renders a file's modification time as a relative age a person would say: "today", "3 days
 * ago", "5 months ago", "2 years ago" — Phase 25C.
 *
 * `null` means the platform could not report an mtime at all, not that the file is new; it
 * renders as a plain statement of that fact rather than a fabricated age. Uses `modified_unix`
 * (mtime) only, deliberately never atime — most Linux installs mount with `relatime`, so atime
 * does not reliably mean "opened recently".
 *
 * This is informational, never a filter: every file in the "Large & Old Files" section appears
 * regardless of how this reads, so the user judges relevance for themselves rather than having
 * a recently-downloaded file silently hidden.
 */
export function formatRelativeAge(
	unixSeconds: number | null | undefined,
	nowEpochSeconds: number = Date.now() / 1000
): string {
	if (unixSeconds === null || unixSeconds === undefined || !Number.isFinite(unixSeconds)) {
		return t('modification time unknown');
	}

	const seconds = Math.max(0, nowEpochSeconds - unixSeconds);
	const days = Math.floor(seconds / 86_400);

	if (days < 1) {
		return t('today');
	}
	if (days === 1) {
		return t('yesterday');
	}
	if (days < 30) {
		return t('{n} days ago', { n: days });
	}

	const months = Math.floor(days / 30);
	if (months < 12) {
		return tn(months, '{n} month ago', '{n} months ago');
	}

	const years = Math.floor(days / 365);
	return tn(years, '{n} year ago', '{n} years ago');
}

/** Says *why* a CPU figure is missing, for the title attribute behind the dash. */
export function explainUnmeasured(reason: import('./types').Unmeasured | null | undefined): string {
	switch (reason) {
		case 'no_baseline':
			return t('Waiting for a second reading — CPU usage only exists as a difference between two.');
		case 'counter_stalled':
			return t('The host CPU counter did not move between readings, so there is nothing to divide by.');
		case 'not_running':
			return t('The container is not running.');
		case 'missing':
			return t('The daemon sent a sample without the fields this calculation needs.');
		default:
			return '';
	}
}
