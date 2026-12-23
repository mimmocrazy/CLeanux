import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import WelcomeModal from '../../src/lib/WelcomeModal.svelte';

describe('WelcomeModal', () => {
	it('displays the first step on mount', () => {
		render(WelcomeModal, { onComplete: vi.fn() });
		expect(screen.getByText('Welcome to CLeanux')).toBeTruthy();
		expect(screen.getByText('Next')).toBeTruthy();
	});

	it('navigates through the steps and calls onComplete at the end', async () => {
		const onComplete = vi.fn();
		render(WelcomeModal, { onComplete });

		// Click next 6 times to go through the 7 steps
		for (let i = 0; i < 6; i++) {
			await fireEvent.click(screen.getByText('Next'));
		}
		
		// The button should now say Get started
		const getStartedBtn = screen.getByText('Get started');
		expect(getStartedBtn).toBeTruthy();

		// Step 7 -> finish
		await fireEvent.click(getStartedBtn);
		expect(onComplete).toHaveBeenCalledOnce();
	});
});
