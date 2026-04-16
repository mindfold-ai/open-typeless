/**
 * Preload script for Electron.
 * Exposes a safe API to the renderer process via contextBridge.
 *
 * See the Electron documentation for details on how to use preload scripts:
 * https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts
 */

import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from './shared/constants/channels';
import type { ASRConfig, ASRResult, ASRStatus } from './shared/types/asr';
import type {
  AgentContext,
  AgentStreamChunk,
  AgentContextReadyPayload,
  AgentMessage,
  DailySummary,
  PersistedSession,
} from './shared/types/agent';

/**
 * ASR API exposed to the renderer process.
 */
const asrApi = {
  start: (config?: Partial<ASRConfig>): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.ASR.START, config),

  stop: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.ASR.STOP),

  sendAudio: (chunk: ArrayBuffer): void => {
    ipcRenderer.send(IPC_CHANNELS.ASR.SEND_AUDIO, chunk);
  },

  onResult: (callback: (result: ASRResult) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, result: ASRResult): void => {
      callback(result);
    };
    ipcRenderer.on(IPC_CHANNELS.ASR.RESULT, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.ASR.RESULT, handler);
  },

  onStatus: (callback: (status: ASRStatus) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: ASRStatus): void => {
      callback(status);
    };
    ipcRenderer.on(IPC_CHANNELS.ASR.STATUS, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.ASR.STATUS, handler);
  },

  onError: (callback: (error: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, error: string): void => {
      callback(error);
    };
    ipcRenderer.on(IPC_CHANNELS.ASR.ERROR, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.ASR.ERROR, handler);
  },
};

/**
 * Floating Window API exposed to the renderer process.
 */
const floatingWindowApi = {
  show: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_WINDOW.SHOW),

  hide: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_WINDOW.HIDE),

  setContentHeight: (height: number): void => {
    ipcRenderer.send(IPC_CHANNELS.FLOATING_WINDOW.SET_CONTENT_HEIGHT, height);
  },
};

/**
 * Agent API exposed to the renderer process.
 */
const agentApi = {
  /**
   * Hide/close the agent window.
   */
  hide: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT.HIDE),

  /**
   * Send a user instruction to the main process for execution.
   */
  sendInstruction: (
    instruction: string,
    context: AgentContext,
  ): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT.SEND_INSTRUCTION, { instruction, context }),

  /**
   * Abort the currently running agent task.
   */
  abort: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT.ABORT),

  /**
   * Subscribe to agent show events (main sends context when window opens).
   */
  onShow: (callback: (payload: AgentContextReadyPayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AgentContextReadyPayload): void => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.AGENT.SHOW, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AGENT.SHOW, handler);
  },

  /**
   * Subscribe to streaming text chunks from the claude CLI.
   */
  onStreamChunk: (callback: (chunk: AgentStreamChunk) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, chunk: AgentStreamChunk): void => {
      callback(chunk);
    };
    ipcRenderer.on(IPC_CHANNELS.AGENT.STREAM_CHUNK, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AGENT.STREAM_CHUNK, handler);
  },

  /**
   * Subscribe to agent turn completion.
   */
  onStreamDone: (callback: () => void): (() => void) => {
    const handler = (): void => callback();
    ipcRenderer.on(IPC_CHANNELS.AGENT.STREAM_DONE, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AGENT.STREAM_DONE, handler);
  },

  /**
   * Subscribe to agent errors.
   */
  onStreamError: (callback: (error: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, error: string): void => {
      callback(error);
    };
    ipcRenderer.on(IPC_CHANNELS.AGENT.STREAM_ERROR, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AGENT.STREAM_ERROR, handler);
  },

  /**
   * Subscribe to STT transcript results (voice input).
   */
  onSttResult: (callback: (text: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, text: string): void => {
      callback(text);
    };
    ipcRenderer.on(IPC_CHANNELS.AGENT.STT_RESULT, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AGENT.STT_RESULT, handler);
  },

  /**
   * Save today's session messages to disk.
   */
  saveSession: (messages: AgentMessage[]): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT.SAVE_SESSION, messages),

  /**
   * Load today's persisted session (may be null on first open of the day).
   */
  getTodaySession: (): Promise<PersistedSession | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT.GET_TODAY_SESSION),

  /**
   * Get all daily summaries (newest first).
   */
  getDailySummaries: (): Promise<DailySummary[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT.GET_DAILY_SUMMARIES),

  /**
   * Subscribe to daily summary ready events (fires after background consolidation).
   */
  onDailySummaryReady: (callback: (summary: DailySummary) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, summary: DailySummary): void => {
      callback(summary);
    };
    ipcRenderer.on(IPC_CHANNELS.AGENT.DAILY_SUMMARY_READY, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AGENT.DAILY_SUMMARY_READY, handler);
  },
};

// Expose the API to the renderer process
contextBridge.exposeInMainWorld('api', {
  asr: asrApi,
  floatingWindow: floatingWindowApi,
  agent: agentApi,
});
