/**
 * Agent Voice Service  (Mode 2).
 *
 * Flow:
 *   1. User holds Right Ctrl
 *   2. Floating window appears: "正在聆听 → Agent …"
 *   3. ASR session starts; floating window sends audio
 *   4. User releases Right Ctrl
 *   5. ASR stops, returns transcript
 *   6. Screen context is captured
 *   7. Agent panel opens and executes the voice instruction
 *
 * Configured via env:
 *   AGENT_VOICE_KEY=CtrlRight  (default; any UiohookKey name is valid)
 */

import log from 'electron-log';
import { UiohookKey } from 'uiohook-napi';
import { keyboardService } from '../keyboard';
import { asrService } from '../asr';
import { permissionsService } from '../permissions';
import { floatingWindow } from '../../windows';
import { contextCaptureService } from '../agent/context-capture.service';
import { agentService } from '../agent/agent.service';
import { agentWindow } from '../../windows/agent';

const logger = log.scope('agent-voice-service');

/** Map env var string → uiohook keycode */
function resolveKey(name: string | undefined): number {
  if (!name) return UiohookKey.CtrlRight;
  const code = (UiohookKey as Record<string, number>)[name];
  if (code !== undefined) return code;
  logger.warn('Unknown AGENT_VOICE_KEY, falling back to CtrlRight', { name });
  return UiohookKey.CtrlRight;
}

export class AgentVoiceService {
  private isActive = false;
  private isInitialized = false;
  private triggerKey: number;

  constructor() {
    this.triggerKey = resolveKey(process.env.AGENT_VOICE_KEY);
  }

  initialize(): void {
    if (this.isInitialized) return;

    permissionsService.logPermissionStatus();

    keyboardService.register({
      key: this.triggerKey,
      onKeyDown: () => { void this.handleKeyDown(); },
      onKeyUp: () => { void this.handleKeyUp(); },
      minRecordingMs: 300,
    });

    this.isInitialized = true;
    logger.info('AgentVoiceService initialized', {
      triggerKey: this.triggerKey,
    });
  }

  dispose(): void {
    if (!this.isInitialized) return;
    keyboardService.unregister(this.triggerKey);
    this.isInitialized = false;
  }

  // ── Flow ──────────────────────────────────────────────────────────────────

  private async handleKeyDown(): Promise<void> {
    if (this.isActive) return;
    this.isActive = true;

    logger.info('Agent voice: START');

    try {
      floatingWindow.sendStatus('connecting');

      await asrService.start();

      floatingWindow.sendStatus('listening');

      // Notify floating window to start audio capture (same as push-to-talk)
      this.broadcastToFloating('listening');

      logger.info('Agent voice session started');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('Failed to start agent voice session', { err: msg });
      this.isActive = false;
      floatingWindow.sendError(`语音启动失败: ${msg}`);
    }
  }

  private async handleKeyUp(): Promise<void> {
    if (!this.isActive) return;
    this.isActive = false;

    logger.info('Agent voice: STOP');

    try {
      floatingWindow.sendStatus('processing');
      this.broadcastToFloating('processing');

      const result = await asrService.stop();

      if (!result?.text) {
        floatingWindow.hide();
        logger.info('Agent voice: no transcript, aborting');
        return;
      }

      const instruction = result.text.trim();
      logger.info('Agent voice transcript', { instruction: instruction.slice(0, 80) });

      // Capture current screen context
      let context = { appName: 'Unknown', windowTitle: '' };
      try {
        context = await contextCaptureService.capture();
      } catch {
        logger.warn('Context capture failed, using empty context');
      }

      // Hide floating window and show agent panel with the instruction
      floatingWindow.hide();
      agentWindow.showWithContext(context);

      // Brief delay for agent window to mount, then send instruction
      setTimeout(() => {
        agentService.execute(instruction, context).catch((err: Error) => {
          logger.error('AgentService.execute (voice mode) threw', { err: err.message });
        });
      }, 200);

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('Agent voice: stop failed', { err: msg });
      floatingWindow.sendError(`错误: ${msg}`);
      setTimeout(() => floatingWindow.hide(), 1500);
    }
  }

  private broadcastToFloating(status: string): void {
    const { BrowserWindow } = require('electron') as typeof import('electron');
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed()) {
        win.webContents.send('asr:status', status);
      }
    });
  }
}

export const agentVoiceService = new AgentVoiceService();
