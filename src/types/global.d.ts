/**
 * Global type declarations for the Electron application.
 * Extends the Window interface with the exposed API.
 */

import type { ASRConfig, ASRResult, ASRStatus } from '../shared/types/asr';
import type { AgentContext, AgentStreamChunk, AgentContextReadyPayload } from '../shared/types/agent';

interface ASRApi {
  start: (config?: Partial<ASRConfig>) => Promise<{ success: boolean }>;
  stop: () => Promise<{ success: boolean }>;
  sendAudio: (chunk: ArrayBuffer) => void;
  onResult: (callback: (result: ASRResult) => void) => () => void;
  onStatus: (callback: (status: ASRStatus) => void) => () => void;
  onError: (callback: (error: string) => void) => () => void;
}

interface FloatingWindowApi {
  show: () => Promise<{ success: boolean }>;
  hide: () => Promise<{ success: boolean }>;
  setContentHeight: (height: number) => void;
}

/**
 * Agent API interface exposed via contextBridge.
 */
interface AgentApi {
  /** Hide the agent window */
  hide: () => Promise<{ success: boolean }>;
  /** Send user instruction + context to main process */
  sendInstruction: (instruction: string, context: AgentContext) => Promise<{ success: boolean }>;
  /** Abort the current running agent task */
  abort: () => Promise<{ success: boolean }>;
  /** Subscribe to window-show events (fires with context when window opens) */
  onShow: (callback: (payload: AgentContextReadyPayload) => void) => () => void;
  /** Subscribe to streamed text chunks */
  onStreamChunk: (callback: (chunk: AgentStreamChunk) => void) => () => void;
  /** Subscribe to turn-complete events */
  onStreamDone: (callback: () => void) => () => void;
  /** Subscribe to error events */
  onStreamError: (callback: (error: string) => void) => () => void;
  /** Subscribe to STT transcript results */
  onSttResult: (callback: (text: string) => void) => () => void;
}

interface AppApi {
  asr: ASRApi;
  floatingWindow: FloatingWindowApi;
  agent: AgentApi;
}

declare global {
  interface Window {
    api: AppApi;
  }
}

export {};
