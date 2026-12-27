import { readableOutcome } from './format';
import { tb } from './i18n/backend';

export type ToastType = 'success' | 'error' | 'info';

export interface Toast {
	id: string;
	message: string;
	type: ToastType;
}

class ToastManager {
	toasts = $state<Toast[]>([]);

	add(message: string, type: ToastType = 'info', durationMs: number = 4000) {
		const id = crypto.randomUUID();
		const text = readableOutcome(tb(message));
		// The same thing said again takes the place of the first one. An error that stays would
		// otherwise be stacked once for every retry.
		this.toasts = this.toasts.filter((t) => t.type !== type || t.message !== text);
		this.toasts.push({ id, message: text, type });

		if (durationMs > 0) {
			setTimeout(() => {
				this.remove(id);
			}, durationMs);
		}
	}

	success(message: string, durationMs?: number) {
		this.add(message, 'success', durationMs);
	}

	/** Stays until it is closed: it is often the only place that says why nothing changed. */
	error(message: string, durationMs: number = 0) {
		this.add(message, 'error', durationMs);
	}

	info(message: string, durationMs?: number) {
		this.add(message, 'info', durationMs);
	}

	remove(id: string) {
		this.toasts = this.toasts.filter((t) => t.id !== id);
	}
}

export const toasts = new ToastManager();
