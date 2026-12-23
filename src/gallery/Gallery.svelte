<script lang="ts">
	import { onMount } from 'svelte';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import LiveApp from './compositions/LiveApp.svelte';
	import DialogsMock from './compositions/DialogsMock.svelte';

	let { page = 'foundation' }: { page?: string } = $props();

	/* Each step of the type scale, with the copy it is meant to carry in the app. */
	const TYPE = [
		{ token: '--text-4xl', sample: '4.1 GB', role: 'Hero figure' },
		{ token: '--text-3xl', sample: 'Cleanup', role: 'Page title' },
		{ token: '--text-2xl', sample: 'Can be freed', role: 'Focal heading' },
		{ token: '--text-xl', sample: 'Package cache', role: 'Section title' },
		{ token: '--text-lg', sample: 'Firefox — 412 MB of cached pages', role: 'Emphasis' },
		{ token: '--text-base', sample: 'Downloaded .deb files that APT no longer needs to install anything.', role: 'Body' },
		{ token: '--text-sm', sample: 'Last scanned 14:02 · 158 of 437 folders measured', role: 'Secondary' },
		{ token: '--text-xs', sample: 'Read-only. Nothing is deleted until you confirm.', role: 'Caption' },
	];

	const WEIGHTS = [
		{ token: '--font-weight-normal', label: 'Regular' },
		{ token: '--font-weight-medium', label: 'Medium' },
		{ token: '--font-weight-semibold', label: 'Semibold' },
		{ token: '--font-weight-bold', label: 'Bold' },
	];

	const PALETTE: { group: string; tokens: string[] }[] = [
		{ group: 'Ground', tokens: ['--color-canvas', '--color-surface-1', '--color-surface-2', '--color-surface-3', '--color-hairline', '--color-rule-strong'] },
		{ group: 'Ink', tokens: ['--color-ink', '--color-ink-muted', '--color-ink-faint'] },
		{ group: 'Meaning', tokens: ['--color-safe-text', '--color-check-text', '--color-danger', '--color-info'] },
		{
			group: 'Section tabs',
			tokens: ['--tab-home', '--tab-applications', '--tab-disk', '--tab-cleaner', '--tab-updates', '--tab-ports', '--tab-docker'],
		},
		{
			group: 'Data marks',
			tokens: ['--metric-cpu', '--metric-memory', '--metric-network', '--metric-disk', '--metric-updates', '--metric-cleanup', '--load-critical'],
		},
	];

	const MEANING = [
		{ label: 'Safe', fg: '--color-safe-text', bg: '--color-safe-bg' },
		{ label: 'Check first', fg: '--color-check-text', bg: '--color-check-bg' },
		{ label: 'Can’t be undone', fg: '--color-danger', bg: '--color-danger-bg' },
		{ label: 'Needs authentication', fg: '--color-info', bg: '--color-info-bg' },
	];

	const INTENTS = [
		{ cls: 'btn-primary', label: 'Review', note: 'The screen’s one verb' },
		{ cls: 'btn-secondary', label: 'Rescan', note: 'Anything that is not the verb' },
		{ cls: 'btn-ghost', label: 'Details', note: 'Toolbar and row actions' },
		{ cls: 'btn-danger', label: 'Delete…', note: 'Destructive, before the dialog' },
		{ cls: 'btn-danger-confirm', label: 'Delete 12 items', note: 'Inside the confirm dialog' },
	];

	let resolved = $state<Record<string, string>>({});
	let scheme = $state('');
	let focusDemo: HTMLButtonElement | undefined = $state();

	function luminance(hex: string): number {
		const channel = (i: number) => {
			const c = parseInt(hex.slice(i, i + 2), 16) / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
	}

	function ratio(fg: string, bg: string): string {
		const a = resolved[fg];
		const b = resolved[bg];
		if (!/^#[0-9a-f]{6}$/i.test(a ?? '') || !/^#[0-9a-f]{6}$/i.test(b ?? '')) return '—';
		const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
		return `${((hi + 0.05) / (lo + 0.05)).toFixed(1)}:1`;
	}

	onMount(() => {
		const style = getComputedStyle(document.documentElement);
		const names = [...PALETTE.flatMap((g) => g.tokens), ...MEANING.flatMap((m) => [m.fg, m.bg]), ...TYPE.map((t) => t.token)];
		resolved = Object.fromEntries(names.map((n) => [n, style.getPropertyValue(n).trim().toLowerCase()]));
		scheme = document.documentElement.dataset.scheme ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'paper' : 'night');
		focusDemo?.focus({ preventScroll: true });
	});
</script>

{#if page === 'live-app'}
	<LiveApp />
{:else if page.startsWith('comp-dialogs-')}
	<DialogsMock which={page.slice('comp-dialogs-'.length)} />
{:else}
<div class="sheet">
	{#if page === 'foundation'}
		<header class="masthead">
			<span class="tab" aria-hidden="true"></span>
			<p class="spec-label">CLeanux · Spec Sheet v2 · Foundation</p>
			<h1>Type, colour and controls</h1>
			<p class="lede">
				Every value below is read from <code>app.css</code> at render time. Contrast ratios are measured against the
				canvas of the <strong>{scheme}</strong> theme.
			</p>
		</header>

		<section aria-labelledby="type-title">
			<h2 id="type-title" class="rule spec-label">Type — Inter, JetBrains Mono</h2>
			<table class="specimen">
				<thead>
					<tr><th class="spec-label">Token</th><th class="spec-label">Size</th><th class="spec-label">Role</th><th class="spec-label">Sample</th></tr>
				</thead>
				<tbody>
					{#each TYPE as step (step.token)}
						<tr>
							<td class="mono faint">{step.token}</td>
							<td class="mono" data-figure>{resolved[step.token] ?? ''}</td>
							<td class="muted">{step.role}</td>
							<td class="sample" style:font-size="var({step.token})">{step.sample}</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<div class="pairs">
				<div class="pair">
					<p class="spec-label">Weights</p>
					{#each WEIGHTS as weight (weight.token)}
						<p class="weight" style:font-weight="var({weight.token})">{weight.label} — Uninstall Firefox</p>
					{/each}
				</div>
				<div class="pair">
					<p class="spec-label">Width axis</p>
					<p class="width-normal">Package cache 100%</p>
					<p class="width-label">Package cache 80%</p>
					<p class="spec-label">Column head · reclaimable · last scan</p>
				</div>
				<div class="pair">
					<p class="spec-label">Figures</p>
					<p class="figure" data-figure>4.1<span class="unit">GB</span></p>
					<p class="mono figures-row" data-figure>158 / 437 measured<sup>1</sup></p>
					<p class="mono figures-row" data-figure>PID 48213 · 12.4% · 1,204 MB</p>
				</div>
			</div>
		</section>

		<section aria-labelledby="colour-title">
			<h2 id="colour-title" class="rule spec-label">Colour — {scheme}</h2>
			<div class="palette">
				{#each PALETTE as group (group.group)}
					<div class="group">
						<p class="spec-label">{group.group}</p>
						<ul>
							{#each group.tokens as token (token)}
								<li>
									<span class="chip" style:background="var({token})"></span>
									<span class="mono">{token.replace(/^--/, '')}</span>
									<span class="mono faint">{resolved[token] ?? ''}</span>
									<span class="mono muted ratio" data-figure>{ratio(token, '--color-canvas')}</span>
								</li>
							{/each}
						</ul>
					</div>
				{/each}
			</div>

			<div class="meaning">
				{#each MEANING as m (m.label)}
					<span class="badge" style:color="var({m.fg})" style:background="var({m.bg})">
						{m.label}<span class="mono badge-ratio">{ratio(m.fg, m.bg)}</span>
					</span>
				{/each}
			</div>
		</section>

		<section aria-labelledby="controls-title">
			<h2 id="controls-title" class="rule spec-label">Controls — five intents</h2>
			<table class="specimen controls">
				<thead>
					<tr><th class="spec-label">Intent</th><th class="spec-label">Rest</th><th class="spec-label">Small</th><th class="spec-label">Disabled</th><th class="spec-label">Use</th></tr>
				</thead>
				<tbody>
					{#each INTENTS as intent (intent.cls)}
						<tr>
							<td class="mono faint">.{intent.cls}</td>
							<td><button class="btn {intent.cls}" type="button">{intent.label}</button></td>
							<td><button class="btn btn-sm {intent.cls}" type="button">{intent.label}</button></td>
							<td><button class="btn {intent.cls}" type="button" disabled>{intent.label}</button></td>
							<td class="muted">{intent.note}</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<div class="pairs">
				<div class="pair">
					<p class="spec-label">Icon buttons</p>
					<div class="row">
						<button class="btn btn-icon btn-ghost" type="button" aria-label="Rescan"><RefreshCw size={16} /></button>
						<button class="btn btn-icon" type="button" aria-label="Rescan"><RefreshCw size={16} /></button>
						<button class="btn btn-icon btn-sm btn-danger" type="button" aria-label="Delete"><Trash2 size={14} /></button>
						<span class="mono faint">updated 14:02</span>
					</div>
				</div>
				<div class="pair">
					<p class="spec-label">Keyboard focus</p>
					<div class="row">
						<button class="btn btn-primary" type="button" bind:this={focusDemo}>Review</button>
						<span class="muted">One ring, ink, 2px offset</span>
					</div>
				</div>
				<div class="pair">
					<p class="spec-label">Large</p>
					<div class="row">
						<button class="btn btn-lg btn-primary" type="button">Review 4.1 GB</button>
						<button class="btn btn-lg" type="button">Not now</button>
					</div>
				</div>
			</div>
		</section>
	{:else}
		<p class="lede">No gallery page called “{page}”.</p>
	{/if}
</div>
{/if}

<style>
	.sheet {
		height: 100vh;
		overflow-y: auto;
		box-sizing: border-box;
		padding: var(--space-7) var(--space-8) var(--space-8);
		background: var(--color-canvas);
		color: var(--color-ink);
		font-family: var(--font-body);
		display: flex;
		flex-direction: column;
		gap: var(--space-7);
	}

	.masthead {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		max-width: 60ch;
	}

	.tab {
		position: absolute;
		left: calc(-1 * var(--space-8));
		top: 0;
		width: var(--space-1);
		height: var(--space-6);
		background: var(--color-ink);
	}

	h1 {
		margin: 0;
		font-size: var(--text-3xl);
	}

	p {
		margin: 0;
	}

	.lede {
		color: var(--color-ink-muted);
	}

	code,
	.mono {
		font-family: var(--font-data);
		font-size: var(--text-sm);
	}

	.muted {
		color: var(--color-ink-muted);
	}

	.faint {
		color: var(--color-ink-faint);
	}

	section {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}

	.rule {
		margin: 0;
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--color-rule-strong);
	}

	.specimen {
		border-collapse: collapse;
		width: 100%;
	}

	.specimen th {
		text-align: left;
		padding: 0 var(--space-4) var(--space-2) 0;
		border-bottom: 1px solid var(--color-hairline);
	}

	.specimen td {
		padding: var(--space-3) var(--space-4) var(--space-3) 0;
		border-bottom: 1px solid var(--color-hairline);
		vertical-align: baseline;
	}

	.controls td {
		vertical-align: middle;
	}

	.sample {
		font-family: var(--font-display);
		line-height: var(--leading-tight);
		color: var(--color-ink);
	}

	.pairs {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
		gap: var(--space-6);
	}

	.pair {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.weight,
	.width-normal {
		font-size: var(--text-lg);
	}

	.width-label {
		font-size: var(--text-lg);
	}

	.figure {
		font-family: var(--font-display);
		font-size: var(--text-4xl);
		font-weight: var(--font-weight-semibold);
		font-variant-numeric: tabular-nums;
		line-height: var(--leading-tight);
	}

	.unit {
		margin-left: var(--space-1);
		font-size: var(--text-lg);
		color: var(--color-ink-muted);
	}

	.figures-row sup {
		color: var(--color-ink-faint);
	}

	.palette {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
		gap: var(--space-6);
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.group ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.group li {
		display: grid;
		grid-template-columns: var(--icon-lg) 1fr auto auto;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-hairline);
	}

	.chip {
		width: var(--icon-lg);
		height: var(--icon-lg);
		border-radius: var(--radius-xs);
		box-shadow: inset 0 0 0 1px var(--color-hairline);
	}

	.ratio {
		min-width: 5ch;
		text-align: right;
	}

	.meaning {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}

	.badge {
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-sm);
		font-size: var(--text-sm);
		font-weight: var(--font-weight-medium);
	}

	.badge-ratio {
		font-size: var(--text-xs);
		opacity: 0.8;
	}

	.row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	@media (max-width: 52rem) {
		.sheet {
			padding: var(--space-5) var(--space-4) var(--space-6);
		}

		.tab {
			left: calc(-1 * var(--space-4));
		}
	}
</style>
