/**
 * Phase 64 — the picture of Docker: the running containers, each as large as what it uses now.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import ContainerYard from '../../src/lib/ContainerYard.svelte';
import StackList from '../../src/lib/StackList.svelte';
import type { Container, StatsSample } from '../../src/lib/types';
import { fitName, imagesOf, shortNames, steadyRows, yardFor } from '../../src/lib/viz/containerYard';
import { rowsOf } from '../../src/lib/viz/treemap';

const MB = 1024 * 1024;
const container = (name: string, image = 'nginx:alpine', more: Partial<Container> = {}): Container => ({
	id: name, name, image, state: 'running', status: 'Up 2 hours', ports: [], project: 'shop', service: name, created_epoch: 1_700_000_000, ...more
});
const sample = (memory: number, cpu: number | null = 1) => ({ memory_bytes: memory * MB, cpu_percent: cpu, online_cpus: 8 }) as StatsSample;
const RUNNING = [container('shop-api', 'api:2'), container('shop-db', 'postgres:16'), container('shop-web')];
const SAMPLES = { 'shop-api': sample(200, 150), 'shop-db': sample(100, 50), 'shop-web': sample(20, 0) };

describe('the model', () => {
	it('sizes each container by the figure it is asked for, and adds them up', () => {
		const yard = yardFor(RUNNING, SAMPLES, 'memory');
		expect(yard.total).toBe(320 * MB);
		expect(yard.crates.map(({ size }) => size)).toEqual([200 * MB, 100 * MB, 20 * MB]);
		expect(yardFor(RUNNING, SAMPLES, 'cpu').total).toBe(200);
	});

	it('keeps an idle container on screen, with the zero that was measured', () => {
		const idle = yardFor(RUNNING, SAMPLES, 'cpu').crates[2];
		expect(idle.value).toBe(0);
		expect(idle.size).toBeGreaterThan(0);
	});

	it('gives no figure to one nobody measured, and does not count it as zero use', () => {
		const yard = yardFor(RUNNING, { 'shop-api': sample(200) }, 'memory');
		expect(yard.crates.map(({ value }) => value)).toEqual([200 * MB, null, null]);
		expect(yard.measured).toBe(1);
	});

	it('draws them equal until the figures are in, so the picture is full from the start', () => {
		const yard = yardFor(RUNNING, SAMPLES, 'memory', true);
		expect(new Set(yard.crates.map(({ size }) => size)).size).toBe(1);
		expect(yard.crates.every(({ value }) => value === null)).toBe(true);
	});

	it('colours images, the most used first, as many as there are colours', () => {
		const list = [container('a', 'one'), container('b', 'two'), container('c', 'two')];
		expect(imagesOf(list)).toEqual(['two', 'one']);
		expect(imagesOf(list, 1)).toEqual(['two']);
	});

	it('drops what every name starts with, at a separator only', () => {
		expect(shortNames(['shop-api', 'shop-db'])).toEqual(['api', 'db']);
		expect(shortNames(['redis', 'registry'])).toEqual(['redis', 'registry']);
		expect(shortNames(['shop-api'])).toEqual(['shop-api']);
	});

	it('shortens a name to a part that still names it, never to a bare number', () => {
		const within = (n: number) => (text: string) => text.length <= n;
		expect(fitName('shop-web-1', within(10))).toBe('shop-web-1');
		expect(fitName('shop-web-1', within(8))).toBe('shop-web');
		expect(fitName('shop-web-1', within(4))).toBe('web');
		expect(fitName('shop-web-1', within(1))).toBe('');
		expect(fitName('prometheus', within(6))).toBe('prome…');
	});

	it('does not reshuffle because a figure moved, only when the shapes became unreadable', () => {
		const before = rowsOf([50, 30, 20, 10], 800, 240);
		expect(steadyRows(before, [48, 33, 19, 12], 800, 240)).toBe(before);
		expect(steadyRows(before, [5, 100, 100, 100], 800, 240)).not.toBe(before);
		expect(steadyRows(before, [50, 30, 20], 800, 240)).not.toBe(before);
	});
});

describe('the picture', () => {
	const mount = (props = {}) => render(ContainerYard, { running: RUNNING, samples: SAMPLES, followed: 3, tones: new Map(), ...props });

	it('says what they use together, in memory and then in cores', async () => {
		mount();
		expect(screen.getByRole('heading')).toHaveTextContent('3 containers using 320 MB of memory');
		await fireEvent.click(screen.getByRole('radio', { name: 'CPU' }));
		expect(screen.getByRole('heading')).toHaveTextContent('3 containers using 2.0 of 8 cores');
	});

	it('claims no total while the figures are still coming in', () => {
		mount({ samples: {} });
		expect(screen.getByRole('heading')).toHaveTextContent(/^3 containers running$/);
		expect(screen.getByText('Reading what each one uses…')).toBeInTheDocument();
	});

	it('reads the one under the pointer', () => {
		mount({ hot: 'shop-db' });
		expect(screen.getByRole('heading')).toHaveTextContent('shop-db, 100 MB');
		expect(screen.getByText('postgres:16')).toBeInTheDocument();
	});

	it('is hidden from assistive technology, which has the same facts in the list', () => {
		mount();
		expect(screen.getByTestId('container-yard')).toHaveAttribute('aria-hidden', 'true');
	});
});

describe('the list under it', () => {
	const verbs = { onStart: vi.fn(), onStop: vi.fn(), onRestart: vi.fn(), onLogs: vi.fn(), onEnv: vi.fn(), onDelete: vi.fn(), onStackAction: vi.fn() };
	const stopped = container('old', 'nginx:alpine', { state: 'exited', status: 'Exited (0) 2 days ago' });

	it('carries the colour of the picture on what is in the picture, and answers the pointer', async () => {
		const onHot = vi.fn();
		const { container: page } = render(StackList, {
			...verbs, stacks: [{ project: 'shop', containers: [RUNNING[0], stopped] }], samples: SAMPLES, busy: null,
			tones: new Map([['api:2', 'green'], ['nginx:alpine', 'blue']]) as never, hot: 'shop-api', onHot
		});
		const [api, old] = [...page.querySelectorAll<HTMLElement>('[data-container]')];
		expect(api.querySelector('.swatch')?.getAttribute('style')).toContain('--flow-green');
		expect(api).toHaveClass('hot');
		// The room stays, so names line up; the colour is only for what is in the picture.
		expect(old.querySelector<HTMLElement>('.swatch')?.style.background).toBe('');

		await fireEvent.pointerEnter(api);
		expect(onHot).toHaveBeenLastCalledWith('shop-api');
		await fireEvent.pointerLeave(api);
		expect(onHot).toHaveBeenLastCalledWith(null);
	});
});
