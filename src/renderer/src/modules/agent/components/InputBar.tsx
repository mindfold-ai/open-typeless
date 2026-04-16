/**
 * InputBar Component.
 * Bottom bar of the agent window: text input + send/abort button + mic button.
 *
 * Keyboard shortcuts:
 *   Enter         – submit instruction
 *   Shift+Enter   – insert newline
 *   Escape        – abort running task (when streaming)
 *
 * Voice input:
 *   Uses the browser's built-in Web Speech API (Chromium / macOS native
 *   recognition). No API credentials required. Falls back gracefully if
 *   SpeechRecognition is not available.
 */

import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react';

// Web Speech API types (not in default TS DOM lib for older targets)
interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
}
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}
interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}
function createRecognition(): SpeechRecognitionInstance | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const Ctor: (new () => SpeechRecognitionInstance) | undefined =
      w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return null;
    const r = new Ctor();
    r.lang = 'zh-CN';
    r.continuous = false;
    r.interimResults = true;
    return r;
  } catch {
    return null;
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

interface InputBarProps {
  onSubmit: (text: string) => void;
  onAbort: () => void;
  disabled: boolean;
  isStreaming: boolean;
  /** Text from external STT to append to the input (e.g. from agent STT_RESULT) */
  pendingSttText?: string;
}

export function InputBar({
  onSubmit,
  onAbort,
  disabled,
  isStreaming,
  pendingSttText,
}: InputBarProps): ReactNode {
  const [value, setValue] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  // Auto-focus on mount
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Append STT text when it arrives (from agent STT_RESULT IPC channel)
  useEffect(() => {
    if (pendingSttText) {
      setValue((prev) => prev + pendingSttText);
      textareaRef.current?.focus();
    }
  }, [pendingSttText]);

  // Auto-resize textarea height
  const handleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setValue(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const text = value.trim();
        if (text && !disabled) {
          onSubmit(text);
          setValue('');
          if (textareaRef.current) textareaRef.current.style.height = 'auto';
        }
      }
      if (e.key === 'Escape' && isStreaming) {
        onAbort();
      }
    },
    [value, disabled, isStreaming, onSubmit, onAbort],
  );

  const handleSubmitClick = useCallback(() => {
    const text = value.trim();
    if (text && !disabled) {
      onSubmit(text);
      setValue('');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }
  }, [value, disabled, onSubmit]);

  const handleMicClick = useCallback(() => {
    setMicError(null);

    if (isRecording) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setIsRecording(false);
      return;
    }

    const recognition = createRecognition();
    if (!recognition) {
      setMicError('当前环境不支持语音识别');
      return;
    }

    let interim = '';

    recognition.onresult = (e) => {
      let finalText = '';
      interim = '';
      for (let i = 0; i < e.results.length; i++) {
        if (e.results[i].isFinal) {
          finalText += e.results[i][0].transcript;
        } else {
          interim += e.results[i][0].transcript;
        }
      }
      // Show interim in textarea while speaking
      if (interim || finalText) {
        setValue((prev) => {
          const base = finalText ? prev + finalText : prev;
          return finalText ? base : prev + interim;
        });
      }
      if (finalText) {
        setValue((prev) => prev.trim() ? prev : finalText);
        textareaRef.current?.focus();
      }
    };

    recognition.onerror = (e) => {
      if (e.error === 'not-allowed') {
        setMicError('请在系统设置中允许麦克风权限');
      } else {
        setMicError(`语音识别出错: ${e.error}`);
      }
      recognitionRef.current = null;
      setIsRecording(false);
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      setIsRecording(false);
      textareaRef.current?.focus();
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
      setIsRecording(true);
    } catch (err) {
      setMicError('无法启动语音识别');
    }
  }, [isRecording]);

  return (
    <div className="input-bar">
      <textarea
        ref={textareaRef}
        className="input-bar__textarea"
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        placeholder="输入指令… (Enter 发送，Shift+Enter 换行)"
        rows={1}
        spellCheck={false}
      />

      {micError && (
        <div className="input-bar__mic-error" title={micError}>
          ⚠️
        </div>
      )}

      <div className="input-bar__actions">
        {/* Mic button — Web Speech API, no credentials needed */}
        <button
          className={`input-bar__btn input-bar__btn--mic${isRecording ? ' input-bar__btn--mic-active' : ''}`}
          onClick={handleMicClick}
          title={isRecording ? '停止录音' : '语音输入 (macOS 内置识别)'}
          disabled={isStreaming}
        >
          {isRecording ? '⏹' : '🎙'}
        </button>

        {/* Send / abort button */}
        {isStreaming ? (
          <button
            className="input-bar__btn input-bar__btn--abort"
            onClick={onAbort}
            title="中止 (Esc)"
          >
            ■
          </button>
        ) : (
          <button
            className="input-bar__btn input-bar__btn--send"
            onClick={handleSubmitClick}
            disabled={!value.trim() || disabled}
            title="发送 (Enter)"
          >
            ↑
          </button>
        )}
      </div>
    </div>
  );
}
