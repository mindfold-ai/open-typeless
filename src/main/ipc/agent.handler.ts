/**
 * Agent IPC handlers.
 * Wires up IPC channels to AgentService and AgentWindowManager.
 *
 * Event forwarding strategy: register permanent listeners on agentService
 * ONCE at startup (not per-instruction). This avoids accumulation bugs where
 * a second instruction arriving before the first completes would prematurely
 * clean up the new instruction's listeners.
 */

import { ipcMain } from 'electron';
import log from 'electron-log';
import { IPC_CHANNELS } from '../../shared/constants/channels';
import { agentService } from '../services/agent';
import { agentWindow } from '../windows/agent';

const logger = log.scope('agent-handler');

/**
 * Register all agent IPC handlers.
 * Must be called once at app startup.
 */
export function setupAgentHandlers(): void {
  // ── Permanent event forwarding (registered once, never removed) ──────────
  // agentService emits events for the single running task; we always forward
  // to agentWindow. If no task is running there are no events to forward.
  agentService.on('chunk', (chunk: { type: string; text?: string; toolName?: string }) => {
    agentWindow.sendChunk(chunk as Parameters<typeof agentWindow.sendChunk>[0]);
  });

  agentService.on('done', () => {
    agentWindow.sendDone();
  });

  agentService.on('error', (message: string) => {
    agentWindow.sendError(message);
  });

  // ── Renderer → Main: hide the agent window ──────────────────────────────
  ipcMain.handle(IPC_CHANNELS.AGENT.HIDE, () => {
    agentService.abort();
    agentWindow.hide();
    return { success: true };
  });

  // ── Renderer → Main: user sends an instruction ───────────────────────────
  ipcMain.handle(
    IPC_CHANNELS.AGENT.SEND_INSTRUCTION,
    async (
      _event,
      payload: {
        instruction: string;
        context: {
          appName: string;
          windowTitle: string;
          url?: string;
          screenshotPath?: string;
        };
      },
    ) => {
      const { instruction, context } = payload;
      logger.info('Received instruction', { instruction: instruction.slice(0, 80) });

      // Execute in background; renderer receives streaming events via permanent
      // listeners registered above.
      agentService.execute(instruction, context).catch((err: Error) => {
        logger.error('AgentService.execute threw', { err: err.message });
      });

      return { success: true };
    },
  );

  // ── Renderer → Main: abort current agent task ────────────────────────────
  ipcMain.handle(IPC_CHANNELS.AGENT.ABORT, () => {
    agentService.abort();
    return { success: true };
  });

  logger.info('Agent IPC handlers registered');
}
