/**
 * InputBar Component.
 * Text input field + voice button at the bottom of the agent window.
 * Supports keyboard shortcut: Enter to submit, Shift+Enter for newline.
 */

import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react';

interface InputBarProps {
  onSubmit: (text: string) => void;
  onAbort: () => void;
  disabled: boolean;
  isStreaming: boolean;
  /** Append text from STT result */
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-focus on mount
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Append STT text when it arrives
  useEffect(() => {
    if (pendingSttText) {
      setValue((prev) => prev + pendingSttText);
      textareaRef.current?.focus();
    }
  }, [pendingSttText]);

  // Auto-resize textarea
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
          if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
          }
        }
      }
      if (e.key === 'Escape') {
        if (isStreaming) {
          onAbort();
        }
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
        disabled={disabled && !isStreaming}
        spellCheck={false}
      />
      <div className="input-bar__actions">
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
