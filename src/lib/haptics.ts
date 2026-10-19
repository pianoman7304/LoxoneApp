import { impactFeedback, notificationFeedback } from '@tauri-apps/plugin-haptics';
import { isTauri } from './transports/tauri';

/** Light impact when a command was sent, success/error when the Miniserver answered. No-ops everywhere but the native mobile app. */
export const haptic = {
  tap(): void { if (isTauri()) void impactFeedback('light').catch(() => undefined); },
  success(): void { if (isTauri()) void notificationFeedback('success').catch(() => undefined); },
  error(): void { if (isTauri()) void notificationFeedback('error').catch(() => undefined); },
};
