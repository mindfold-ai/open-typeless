/**
 * Agent IPC handlers.
 * Wires up IPC channels to AgentService and AgentWindowManager.
 */

import { ipcMain } from 'electron';
import log from 'electron-log';
import { IPC_CHANNELS } from '../../shared/constants/channels';
import { agentService } from '../services/agent';
import { agentWindow } from '../windows/agent';

const logger = log.scope('agent-handler');

/**
 * Register all agent IPC handlers.
 */
export function setupAgentHandlers(): void {
  // ── Renderer → Main: hide the agent window ──────────────────────────────
  ipcMain.handle(IPC_CHANNELS.AGENT.HIDE, () => {
    agentService.abort();
    agentWindow.hide();
    return { success: true };
  });

  // ── Renderer → Main: user sends an instruction ───────────────────────────
  ipcMain.handle(
    IPC_CHANNELS.AGENT.SEND_INSTRUCTION,
    async (_event, payload: { instruction: string; context: { appName: string; windowTitle: string; url?: string; screenshotPath?: string } }) => {
      const { instruction, context } = payload;
      logger.info('Received instruction', { instruction: instruction.slice(0, 80) });

      // Wire up streaming events → agent window
      const onChunk = (chunk: { type: string; text?: string; toolName?: string }): void => {
        agentWindow.sendChunk(chunk as Parameters<typeof agentWindow.sendChunk>[0]);
      };
      const onDone = (): void => {
        agentWindow.sendDone();
        agentService.off('chunk', onChunk);
        agentService.off('done', onDone);
        agentService.off('error', onError);
      };
      const onError = (msg: string): void => {
        agentWindow.sendError(msg);
        agentService.off('chunk', onChunk);
        agentService.off('done', onDone);
        agentService.off('error', onError);
      };

      agentService.on('chunk', onChunk);
      agentService.on('done', onDone);
      agentService.on('error', onError);

      // Execute in background (don't await – renderer gets events via IPC)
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
