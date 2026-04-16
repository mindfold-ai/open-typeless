/**
 * Agent Window Manager.
 * Creates and manages the AI Agent panel window.
 *
 * This is a separate window from the ASR floating window:
 * - Wider (480px) and taller (600px), right-center position
 * - focusable: true  (user types instructions in it)
 * - alwaysOnTop: true, frame: false, transparent: true
 * - Loads the same floating.html but renders in "agent" mode
 *   (the renderer detects the mode via a query-string flag)
 */

import { BrowserWindow, screen } from 'electron';
import path from 'node:path';
import log from 'electron-log';
import { IPC_CHANNELS } from '../../shared/constants/channels';
import type { AgentContext, AgentStreamChunk, DailySummary } from '../../shared/types/agent';

const logger = log.scope('agent-window');

const AGENT_WINDOW_CONFIG = {
  WIDTH: 480,
  HEIGHT: 600,
  /** Distance from the right edge of the screen */
  RIGHT_OFFSET: 24,
  /** Distance from the bottom of the screen */
  BOTTOM_OFFSET: 80,
} as const;

/**
 * Manages the AI Agent floating panel window.
 */
export class AgentWindowManager {
  private window: BrowserWindow | null = null;
  /** Whether the renderer has finished its first load (React mounted). */
  private rendererReady = false;
  /** Context buffered until the renderer is ready. */
  private pendingContext: AgentContext | null = null;

  /**
   * Create the agent window (hidden initially).
   * The window loads floating.html?mode=agent so the renderer
   * can render the AgentWindow component instead of the ASR window.
   */
  create(): void {
    if (this.window) return;

    const { workAreaSize } = screen.getPrimaryDisplay();
    const { width: sw, height: sh } = workAreaSize;

    const x = sw - AGENT_WINDOW_CONFIG.WIDTH - AGENT_WINDOW_CONFIG.RIGHT_OFFSET;
    const y = sh - AGENT_WINDOW_CONFIG.HEIGHT - AGENT_WINDOW_CONFIG.BOTTOM_OFFSET;

    this.window = new BrowserWindow({
      width: AGENT_WINDOW_CONFIG.WIDTH,
      height: AGENT_WINDOW_CONFIG.HEIGHT,
      x,
      y,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: true,
      show: false,
      hasShadow: true,
      // Agent window must be focusable so the user can type in it
      focusable: true,
      vibrancy: 'popover',
      fullscreenable: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    // Load the same floating.html with ?mode=agent so the renderer
    // knows to mount AgentWindow instead of the ASR FloatingWindow.
    if (FLOATING_WINDOW_VITE_DEV_SERVER_URL) {
      const devUrl = FLOATING_WINDOW_VITE_DEV_SERVER_URL.replace(/\/$/, '');
      this.window.loadURL(`${devUrl}/floating.html?mode=agent`);
    } else {
      this.window.loadFile(
        path.join(__dirname, `../renderer/${FLOATING_WINDOW_VITE_NAME}/floating.html`),
        { query: { mode: 'agent' } },
      );
    }

    this.window.on('close', (event) => {
      event.preventDefault();
      this.hide();
    });

    this.window.on('closed', () => {
      this.window = null;
      this.rendererReady = false;
    });

    // Flush any buffered context once the renderer has mounted.
    this.window.webContents.on('did-finish-load', () => {
      this.rendererReady = true;
      if (this.pendingContext) {
        this.window?.webContents.send(IPC_CHANNELS.AGENT.SHOW, {
          context: this.pendingContext,
        });
        this.pendingContext = null;
      }
    });

    logger.info('Agent window created');
  }

  /**
   * Show the agent window and send the captured context to the renderer.
   *
   * If the renderer has not finished its first load yet, the context is
   * buffered and flushed from the "did-finish-load" handler. This avoids
   * a race where the context IPC arrives before React has subscribed.
   */
  showWithContext(context: AgentContext): void {
    if (!this.window) this.create();
    this.window?.show();
    this.window?.focus();

    if (this.rendererReady) {
      this.window?.webContents.send(IPC_CHANNELS.AGENT.SHOW, { context });
    } else {
      this.pendingContext = context;
    }

    logger.info('Agent window shown', { appName: context.appName });
  }

  /**
   * Hide the agent window.
   */
  hide(): void {
    this.window?.hide();
    logger.info('Agent window hidden');
  }

  /**
   * Send a streaming text chunk to the renderer.
   */
  sendChunk(chunk: AgentStreamChunk): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send(IPC_CHANNELS.AGENT.STREAM_CHUNK, chunk);
  }

  /**
   * Notify the renderer that a turn is complete.
   */
  sendDone(): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send(IPC_CHANNELS.AGENT.STREAM_DONE);
  }

  /**
   * Send an error to the renderer.
   */
  sendError(message: string): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send(IPC_CHANNELS.AGENT.STREAM_ERROR, message);
  }

  /**
   * Send an STT transcript result to the renderer.
   */
  sendSttResult(text: string): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send(IPC_CHANNELS.AGENT.STT_RESULT, text);
  }

  /**
   * Notify the renderer that a new daily summary is available.
   */
  sendDailySummaryReady(summary: DailySummary): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send(IPC_CHANNELS.AGENT.DAILY_SUMMARY_READY, summary);
  }

  /**
   * Whether the window is currently visible.
   */
  isVisible(): boolean {
    return this.window?.isVisible() ?? false;
  }

  /**
   * Destroy the window on app quit.
   */
  destroy(): void {
    if (this.window) {
      this.window.removeAllListeners('close');
      this.window.destroy();
      this.window = null;
    }
  }

  getWindow(): BrowserWindow | null {
    return this.window;
  }
}

/**
 * Singleton instance.
 */
export const agentWindow = new AgentWindowManager();
