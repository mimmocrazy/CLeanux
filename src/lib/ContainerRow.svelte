<script lang="ts">
	import { t, tn, decimals } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import Badge from './Badge.svelte';
	import Checkbox from './Checkbox.svelte';
	import RowMenu from './RowMenu.svelte';
	import { loadTier } from './load';
	import type { Container, StatsSample } from './types';
	import type { AppTone } from './viz/appTone';
	import { keyed } from './keyed';
	import {
		containerExitCode,
		containerSince,
		exitCodeVariant,
		explainUnmeasured,
		formatBytes,
		formatContainerCpu,
		formatContainerState,
		isDeletableState,
		formatDuration
	} from './format';

	/**
	 * One container: what it is, what it is doing, and what can be done to it.
	 *
	 * The CPU and memory columns are the honest part. A container that is not running has no
	 * usage, and one whose stream has only produced a single frame has no *measurable* usage —
	 * both render as a dash with the reason in the tooltip, never as `0.0%`. A zero there would
	 * be a number nobody measured, which is the invention this project keeps refusing.
	 */
	interface Props {
		container: Container;
		/** The latest sample, or `null` while nothing has arrived yet. */
		sample: StatsSample | null;
		/** True while a lifecycle request for this container is in flight. */
		busy: boolean;
		/** Its colour in the picture above, or `null` when it is not in it. */
		tone?: AppTone | 'rest' | null;
		hot?: boolean;
		onHot?: (id: string | null) => void;
		/** Phase 59: whether `DockerView`'s bulk-remove selection holds this container. Optional
		    — with defaults — so call sites predating the feature need no changes. */
		checked?: boolean;
		onToggleSelect?: () => void;
		onStart: (container: Container) => void;
		onStop: (container: Container) => void;
		onRestart: (container: Container) => void;
		onLogs: (container: Container) => void;
		onEnv: (container: Container) => void;
		onDelete: (container: Container) => void;
	}

	const {
		container,
		sample,
		busy,
		tone = null,
		hot = false,
		onHot = () => {},
		checked = false,
		onToggleSelect = () => {},
		onStart,
		onStop,
		onRestart,
		onLogs,
		onEnv,
		onDelete
	}: Props = $props();

	/**
	 * Phase 24H: the one alarm these two columns carry, the same 85% boundary and the same
	 * "undefined drops the `style:color` binding" convention `ProcessList`'s own local
	 * `alarmColor()` uses — each caller of `loadTier()` keeps its own tiny wrapper rather than
	 * sharing one export, matching the precedent `diskColor.ts` already set.
	 */
	function alarmColor(percent: number | null | undefined): string | undefined {
		return loadTier(percent) === 'critical' ? 'var(--load-critical)' : undefined;
	}

	const state = $derived(typeof container.state === 'string' ? container.state : container.state.unknown);
	const running = $derived(state === 'running' || state === 'restarting');

	const deletable = $derived(isDeletableState(container.state));

	/**
	 * A published binding, tightened to `8080→80/tcp` — Phase 23D's formatting pass.
	 *
	 * `0.0.0.0` (or `::`) means "every interface", which is the common case and not information:
	 * naming it on every row of every container is noise. A real bind address — `127.0.0.1`, a
	 * specific host IP — is the exception worth keeping, so it stays.
	 */
	const published = $derived(
		container.ports
			.map((port) => {
				if (port.host_port === null) return null;
				const ip = port.host_ip;
				const host =
					ip === null || ip === '0.0.0.0' || ip === '::'
						? ''
						: `${ip.includes(':') ? `[${ip}]` : ip}:`;
				return `${host}${port.host_port}→${port.container_port}/${port.protocol}`;
			})
			.filter((label): label is string => label !== null)
	);

	/** Ports the image exposes but nothing published: visible, and clearly not reachable. */
	const unpublished = $derived(container.ports.filter((port) => port.host_port === null).length);

	/**
	 * How long ago the container was created, in the state's tooltip.
	 *
	 * Created, not started: for a stopped container only the creation time is in this payload,
	 * and calling it uptime would claim that one that exited in March has been up since March.
	 */
	const age = $derived(
		formatDuration(Math.max(0, Math.floor(Date.now() / 1000) - container.created_epoch))
	);
	const since = $derived(tb(containerSince(container.status)));

	/**
	 * The exit code, for a container that has one.
	 *
	 * `0` stays neutral: a container that finished its job is not a problem, and colouring it
	 * would be this app inventing one. `137` is `128 + SIGKILL` — the OOM killer, or a
	 * `docker stop` that ran out of patience — and is worth a look, so it says *killed* in the
	 * Check-First tone. Anything else non-zero failed, and says so.
	 */
	const exit = $derived.by(() => {
		const code = containerExitCode(container.status);
		if (code === null || code === 0) return null;
		return {
			label: code === 137 ? t('killed ({code})', { code: String(code) }) : t('exit {code}', { code: String(code) }),
			variant: exitCodeVariant(code),
			title:
				code === 137
					? t('Killed with SIGKILL — usually the host running out of memory, or a stop that timed out')
					: t("The container's main process exited with status {code}", { code: String(code) })
		};
	});

	/**
	 * How the state word itself is coloured — Phase 23D, reversal #4. One badge says it all: a
	 * container that failed reads `exit 1` or `killed (137)` where another reads `exited`.
	 *
	 * `running` / `created` / `restarting` / `paused` are categorical facts with no order between
	 * them, exactly like a socket's state, so they read `--state-*` tones from the same family.
	 * `exited` is different: whether it deserves a look at all depends on the code in the status
	 * line, so it takes that verdict via `variant`. An unrecognised state gets neither: colouring it would be
	 * claiming to have recognised it.
	 */
	const stateBadge = $derived.by((): { tone?: 'active' | 'transient'; variant?: 'neutral' | 'check-first' | 'danger' } => {
		switch (state) {
			case 'running':
				return { tone: 'active' };
			case 'created':
			case 'restarting':
			case 'paused':
				return { tone: 'transient' };
			case 'exited':
				return { variant: exitCodeVariant(containerExitCode(container.status)) };
			default:
				return {};
		}
	});

	/** The rest of what a container can do. All of it, on a narrow window where the row has no
	    room for the two everyday verbs. */
	const more = $derived([
		{ label: t('Logs'), narrowOnly: true, run: () => onLogs(container) },
		{ label: t('Environment'), run: () => onEnv(container) },
		running
			? { label: t('Stop'), narrowOnly: true, disabled: busy, run: () => onStop(container) }
			: { label: t('Start'), narrowOnly: true, disabled: busy, run: () => onStart(container) },
		...(running ? [{ label: t('Restart'), disabled: busy, run: () => onRestart(container) }] : []),
		{
			label: t('Delete…'),
			disabled: busy || !deletable,
			title: deletable ? undefined : t('Stop the container before deleting it'),
			note: deletable ? undefined : t('stop it first'),
			run: () => onDelete(container)
		}
	]);

	const memory = $derived.by(() => {
		if (!sample || sample.memory_bytes === null) return null;
		const used = formatBytes(sample.memory_bytes);
		if (sample.memory_limit_bytes === null || sample.memory_limit_is_host) {
			// "83% of 31 GB" implies a cap that was never set. The figure alone is the truth.
			return { text: used, title: t('No memory limit is set on this container.') };
		}
		return {
			text: `${used} / ${formatBytes(sample.memory_limit_bytes)}`,
			title: t('{percent}% of its limit', {
				percent: sample.memory_percent == null ? '—' : decimals(sample.memory_percent, 1)
			})
		};
	});

	/**
	 * Why CPU/Memory are a bare dash when `sample` itself is `null` — every container `DockerView`
	 * never opened a stream for (not running), plus the one-tick window before a fresh stream's
	 * first frame arrives for one it did. `explainUnmeasured` already covers the "stream exists but
	 * has nothing yet" reasons via `sample.cpu_unmeasured`; this covers the gap before a stream
	 * exists at all, which otherwise rendered a dash with an empty title — the one case
	 * `Unmeasured::NotRunning` was defined for on the Rust side but that the UI never surfaced,
	 * because a stopped container never gets a sample to carry that reason in the first place.
	 */
	const noSampleTitle = $derived(
		running
			? t('The stats stream for this container has not sent a reading yet.')
			: explainUnmeasured('not_running')
	);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="row"
	class:hot
	data-testid="container-row"
	data-container={container.id}
	onpointerenter={() => onHot(container.id)}
	onpointerleave={() => onHot(null)}
>
	<!-- Phase 59: same `deletable` guard the Delete button below already enforces — a container
	     still running cannot be selected for bulk removal any more than it can be removed alone. -->
	<span class="pick" title={deletable ? '' : t('Stop the container before deleting it')}>
		<Checkbox
			{checked}
			disabled={!deletable}
			ariaLabel={t('Select {name} for removal', { name: container.name })}
			onCheckedChange={onToggleSelect}
		/>
	</span>

	<div class="identity">
		<span class="name" title={container.id}>
			<i class="swatch" style:background={tone ? `var(--flow-${tone})` : null} aria-hidden="true"></i>{container.name}
		</span>
		<span class="image" title={container.image}>{container.image}</span>
	</div>

	<!-- One badge and since when. The daemon's own sentence is in the tooltip, whole. -->
	<div class="state" data-state={state} title={t('{status}. Created {age} ago.', { status: tb(container.status), age })}>
		<Badge label={exit?.label ?? formatContainerState(container.state)} title={exit?.title} tone={stateBadge.tone} variant={stateBadge.variant} />
		{#if since}<span class="since">{since}</span>{/if}
	</div>

	<div class="ports" class:none={published.length === 0 && unpublished === 0}>
		{#if published.length > 0}
			{#each keyed(published, (label) => label) as { key, item: label } (key)}
				<span class="port">{label}</span>
			{/each}
		{/if}
		{#if unpublished > 0}
			<span class="port unpublished" title={t('Exposed by the image, but not published to the host')}>
				{tn(unpublished, '{n} port not published', '{n} ports not published')}
			</span>
		{/if}
		<!--
			An em dash, not an empty cell. A container that publishes nothing and exposes nothing is
			a normal container — a worker, a database on an internal network — and a blank cell in a
			table reads as a value that failed to load rather than as an answer.
		-->
		{#if published.length === 0 && unpublished === 0}
			<span class="port" title={t('This container publishes no ports')}>—</span>
		{/if}
	</div>

	<div
		class="cpu"
		class:unmeasured={sample?.cpu_percent === null || sample?.cpu_percent === undefined}
		style:color={alarmColor(sample?.cpu_percent)}
		title={sample
			? explainUnmeasured(sample.cpu_unmeasured) || (sample.online_cpus ? t('100% is one of {n} cores', { n: sample.online_cpus }) : '')
			: noSampleTitle}
	>
		{formatContainerCpu(sample?.cpu_percent)}
	</div>

	<div
		class="memory"
		class:unmeasured={memory === null}
		style:color={alarmColor(sample?.memory_percent)}
		title={memory ? memory.title : sample ? '' : noSampleTitle}
	>
		{memory ? memory.text : '—'}
	</div>

	<!-- The two verbs of every day in the row, everything in the menu. Delete is quiet here: its
	     red belongs to DeleteContainerDialog. -->
	<div class="actions">
		<span class="row-verbs">
			<button type="button" class="btn btn-sm btn-ghost" onclick={() => onLogs(container)}>{t('Logs')}</button>
			{#if running}
				<button type="button" class="btn btn-sm btn-ghost" disabled={busy} onclick={() => onStop(container)}>
					{t('Stop')}
				</button>
			{:else}
				<button type="button" class="btn btn-sm btn-ghost" disabled={busy} onclick={() => onStart(container)}>
					{t('Start')}
				</button>
			{/if}
		</span>
		<RowMenu label={container.name} items={more} />
	</div>
</div>

<style>
	/* Two lines tall, the neutral ink wash on hover, padded so the wash has room around the text. */
	.row {
		display: grid;
		grid-template-columns: var(--container-row-columns);
		align-items: center;
		gap: var(--space-3);
		min-height: var(--row-height-tall);
		padding: var(--space-2) var(--bleed);
		font-size: var(--text-sm);
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	.row:hover,
	.row.hot {
		background-color: var(--color-row-wash);
	}

	.pick {
		display: flex;
		align-items: center;
	}

	.identity {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}

	.name {
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.swatch {
		display: inline-block;
		width: 10px;
		height: 10px;
		margin-right: var(--space-2);
		border-radius: var(--radius-mark);
	}

	.image {
		padding-left: calc(10px + var(--space-2));
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.state {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.since {
		color: var(--color-ink-muted);
		font-variant-numeric: tabular-nums;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* `min-width: 0` is load-bearing: without it this column refuses to shrink below its longest
	   port binding and drags every later column out of line with the header. */
	.ports {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.port {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 100%;
	}

	.port.unpublished,
	.ports.none {
		color: var(--color-ink-faint);
	}

	/* A sentence, unlike a port: it goes to a second line before it loses its end. */
	.port.unpublished {
		white-space: normal;
	}

	/* Figures in the tabular UI face; `alarmColor`'s inline colour overrides the ink past the
	   critical threshold, and a dash is a reading that is deliberately not there. */
	.cpu,
	.memory {
		font-variant-numeric: tabular-nums;
		text-align: right;
		white-space: nowrap;
	}

	.unmeasured {
		color: var(--color-ink-faint);
	}

	.actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-1);
	}

	.row-verbs {
		display: inline-flex;
		gap: var(--space-1);
	}

	/* Always there, and quiet: what a row can do is not a secret kept until the pointer finds it. */
	.row-verbs .btn {
		color: var(--color-ink-muted);
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.row:hover .row-verbs .btn,
	.row:focus-within .row-verbs .btn {
		color: var(--color-ink);
	}

	@media (prefers-reduced-motion: reduce) {
		.row,
		.row-verbs .btn {
			transition: none;
		}
	}

	@container stacks (max-width: 56rem) {
		.row {
			grid-template-columns: var(--container-row-columns-narrow);
			row-gap: 0;
		}

		.ports {
			grid-column: 2;
			grid-row: 2;
			padding-left: calc(10px + var(--space-2));
		}

		.ports.none,
		.row-verbs {
			display: none;
		}
	}

	/* Narrower, since when goes under the state and the name wraps. */
	@container stacks (max-width: 40rem) {
		.row {
			grid-template-columns: var(--container-row-columns-tight);
		}

		.name {
			white-space: normal;
			overflow-wrap: anywhere;
		}

		.state {
			flex-direction: column;
			align-items: flex-start;
			gap: 2px;
		}

		.memory {
			white-space: normal;
		}
	}
</style>
