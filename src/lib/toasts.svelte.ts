import { readableOutcome } from './format';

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
		this.toasts.push({ id, message: readableOutcome(message), type });

		if (durationMs > 0) {
			setTimeout(() => {
				this.remove(id);
			}, durationMs);
		}
	}

	success(message: string, durationMs?: number) {
		this.add(message, 'success', durationMs);
	}

	error(message: string, durationMs: number = 6000) {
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
