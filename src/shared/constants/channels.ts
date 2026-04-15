/**
 * IPC channel constants.
 * Used by both main process and renderer process for communication.
 */

export const IPC_CHANNELS = {
  ASR: {
    /** Start ASR session */
    START: 'asr:start',
    /** Stop ASR session */
    STOP: 'asr:stop',
    /** Send audio data (Renderer -> Main) */
    SEND_AUDIO: 'asr:send-audio',
    /** ASR result (Main -> Renderer) */
    RESULT: 'asr:result',
    /** ASR status change (Main -> Renderer) */
    STATUS: 'asr:status',
    /** ASR error (Main -> Renderer) */
    ERROR: 'asr:error',
  },
  FLOATING_WINDOW: {
    /** Show floating window (Renderer -> Main) */
    SHOW: 'floating-window:show',
    /** Hide floating window (Renderer -> Main) */
    HIDE: 'floating-window:hide',
    /** Set content height for adaptive window sizing (Renderer -> Main) */
    SET_CONTENT_HEIGHT: 'floating-window:set-content-height',
  },
  AGENT: {
    /** Show agent window with context payload (Main -> Renderer) */
    SHOW: 'agent:show',
    /** Hide/close agent window (Renderer -> Main) */
    HIDE: 'agent:hide',
    /** Send user instruction to main process (Renderer -> Main) */
    SEND_INSTRUCTION: 'agent:send-instruction',
    /** Abort current running agent task (Renderer -> Main) */
    ABORT: 'agent:abort',
    /** Streamed text chunk from claude CLI (Main -> Renderer) */
    STREAM_CHUNK: 'agent:stream-chunk',
    /** Agent turn complete (Main -> Renderer) */
    STREAM_DONE: 'agent:stream-done',
    /** Agent error (Main -> Renderer) */
    STREAM_ERROR: 'agent:stream-error',
    /** Start STT for agent voice input (Renderer -> Main) */
    STT_START: 'agent:stt-start',
    /** Stop STT (Renderer -> Main) */
    STT_STOP: 'agent:stt-stop',
    /** STT transcript result (Main -> Renderer) */
    STT_RESULT: 'agent:stt-result',
    /** Save current session messages to disk (Renderer -> Main) */
    SAVE_SESSION: 'agent:save-session',
    /** Load today's persisted session messages (Renderer -> Main, returns PersistedSession|null) */
    GET_TODAY_SESSION: 'agent:get-today-session',
    /** Get all daily summaries (Renderer -> Main, returns DailySummary[]) */
    GET_DAILY_SUMMARIES: 'agent:get-daily-summaries',
    /** Notify renderer that a new daily summary is ready (Main -> Renderer) */
    DAILY_SUMMARY_READY: 'agent:daily-summary-ready',
  },
} as const;
