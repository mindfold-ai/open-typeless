/**
 * Keyboard Service.
 * Provides global keyboard monitoring using uiohook-napi.
 *
 * Supports multiple independent trigger keys (e.g. hold RightAlt for
 * push-to-talk, hold RightCtrl for agent-voice mode) via a simple
 * multi-trigger map. The underlying uiohook is started once and shared.
 */

import { uIOhook, UiohookKey } from 'uiohook-napi';
import log from 'electron-log';

const logger = log.scope('keyboard-service');

export interface TriggerConfig {
  /** uiohook-napi key code */
  key: number;
  /** Called when the key is released before the long-press threshold */
  onShortPress?: () => void;
  /** Called once when the key has been held past the long-press threshold */
  onLongPressStart?: () => void;
  /** Called when the key is released after a long press has started */
  onLongPressEnd?: () => void;
  /** Long-press threshold in ms (default 200) */
  longPressMs?: number;
}

interface TriggerState {
  isHeld: boolean;
  downAt: number;
  lastDownAt: number;
  lastUpAt: number;
  longPressTriggered: boolean;
  longPressTimer: NodeJS.Timeout | null;
}

const DEBOUNCE_MS = 50;

export class KeyboardService {
  private triggers = new Map<number, { cfg: TriggerConfig; state: TriggerState }>();
  private isStarted = false;

  private boundKeyDown = (e: { keycode: number }): void => this.onKeyDown(e.keycode);
  private boundKeyUp = (e: { keycode: number }): void => this.onKeyUp(e.keycode);

  /**
   * Register a trigger key with its callbacks.
   * Can be called multiple times with different keys.
   * Starts the uiohook on the first registration.
   */
  register(cfg: TriggerConfig): void {
    this.triggers.set(cfg.key, {
      cfg,
      state: {
        isHeld: false,
        downAt: 0,
        lastDownAt: 0,
        lastUpAt: 0,
        longPressTriggered: false,
        longPressTimer: null,
      },
    });

    if (!this.isStarted) {
      uIOhook.on('keydown', this.boundKeyDown);
      uIOhook.on('keyup', this.boundKeyUp);
      uIOhook.start();
      this.isStarted = true;
      logger.info('Keyboard hook started');
    }

    logger.info('Trigger registered', { key: cfg.key });
  }

  /**
   * Unregister a specific trigger key.
   * Stops uiohook only when ALL triggers have been removed.
   */
  unregister(key: number): void {
    this.triggers.delete(key);

    if (this.triggers.size === 0 && this.isStarted) {
      uIOhook.off('keydown', this.boundKeyDown);
      uIOhook.off('keyup', this.boundKeyUp);
      uIOhook.stop();
      this.isStarted = false;
      logger.info('Keyboard hook stopped (no more triggers)');
    } else {
      logger.info('Trigger unregistered', { key, remaining: this.triggers.size });
    }
  }

  /** Unregister all triggers and stop the hook. */
  unregisterAll(): void {
    this.triggers.clear();
    if (this.isStarted) {
      uIOhook.off('keydown', this.boundKeyDown);
      uIOhook.off('keyup', this.boundKeyUp);
      uIOhook.stop();
      this.isStarted = false;
    }
  }

  get isActive(): boolean {
    return this.isStarted;
  }

  private onKeyDown(keycode: number): void {
    const entry = this.triggers.get(keycode);
    if (!entry) return;
    const { cfg, state } = entry;
    const now = Date.now();

    if (now - state.lastDownAt < DEBOUNCE_MS) return;
    if (state.isHeld) return;

    state.isHeld = true;
    state.downAt = now;
    state.lastDownAt = now;
    state.longPressTriggered = false;

    const threshold = cfg.longPressMs ?? 200;
    state.longPressTimer = setTimeout(() => {
      if (!state.isHeld || state.longPressTriggered) return;
      state.longPressTriggered = true;
      cfg.onLongPressStart?.();
    }, threshold);
  }

  private onKeyUp(keycode: number): void {
    const entry = this.triggers.get(keycode);
    if (!entry) return;
    const { cfg, state } = entry;
    const now = Date.now();

    if (!state.isHeld) return;
    if (now - state.lastUpAt < DEBOUNCE_MS) return;

    const held = now - state.downAt;
    state.isHeld = false;
    state.lastUpAt = now;
    if (state.longPressTimer) {
      clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }

    if (state.longPressTriggered) {
      cfg.onLongPressEnd?.();
      state.longPressTriggered = false;
      return;
    }

    logger.debug('Short press detected', { keycode, held });
    cfg.onShortPress?.();
  }
}

export const keyboardService = new KeyboardService();

// Re-export UiohookKey for convenience
export { UiohookKey };
