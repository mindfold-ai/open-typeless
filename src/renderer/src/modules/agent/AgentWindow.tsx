/**
 * AgentWindow Component.
 * Main AI Agent panel — streaming chat UI.
 *
 * History persistence: messages survive window hide/show.
 * The context bar updates to the new frontmost app on each open,
 * but the conversation thread stays intact until the user taps "新对话".
 */

import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
} from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { AgentContext, AgentMessage } from '../../../../shared/types/agent';
import { ContextBar } from './components/ContextBar';
import { ChatMessage } from './components/ChatMessage';
import { InputBar } from './components/InputBar';

export function AgentWindow(): ReactNode {
  const [context, setContext] = useState<AgentContext | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingSttText, setPendingSttText] = useState<string | undefined>();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const streamingIdRef = useRef<string | null>(null);

  // ── Auto-scroll ────────────────────────────────────────────────────────────
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ── IPC subscriptions ──────────────────────────────────────────────────────
  useEffect(() => {
    const unsubShow = window.api.agent.onShow((payload) => {
      // Update context (new app/URL for this open) but KEEP message history.
      // Only reset streaming state in case we were mid-stream when closed.
      setContext(payload.context);
      setIsStreaming(false);
      if (streamingIdRef.current) {
        const id = streamingIdRef.current;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === id ? { ...m, isStreaming: false, content: m.content + ' *(中断)*' } : m,
          ),
        );
        streamingIdRef.current = null;
      }
    });

    const unsubChunk = window.api.agent.onStreamChunk((chunk) => {
      if (!streamingIdRef.current) return;
      const id = streamingIdRef.current;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id ? { ...m, content: m.content + (chunk.text ?? '') } : m,
        ),
      );
    });

    const unsubDone = window.api.agent.onStreamDone(() => {
      setIsStreaming(false);
      if (streamingIdRef.current) {
        const id = streamingIdRef.current;
        setMessages((prev) =>
          prev.map((m) => (m.id === id ? { ...m, isStreaming: false } : m)),
        );
        streamingIdRef.current = null;
      }
    });

    const unsubError = window.api.agent.onStreamError((error) => {
      setIsStreaming(false);
      if (streamingIdRef.current) {
        const id = streamingIdRef.current;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === id
              ? { ...m, content: m.content + `\n\n⚠️ 错误：${error}`, isStreaming: false }
              : m,
          ),
        );
        streamingIdRef.current = null;
      }
    });

    const unsubStt = window.api.agent.onSttResult((text) => {
      setPendingSttText(text);
      setTimeout(() => setPendingSttText(undefined), 50);
    });

    return () => {
      unsubShow();
      unsubChunk();
      unsubDone();
      unsubError();
      unsubStt();
    };
  }, []);

  // ── Actions ────────────────────────────────────────────────────────────────

  const handleSubmit = useCallback(
    async (instruction: string) => {
      if (isStreaming) return;

      const activeContext = context ?? { appName: 'Unknown', windowTitle: '' };

      const userMsg: AgentMessage = {
        id: uuidv4(),
        role: 'user',
        content: instruction,
        timestamp: Date.now(),
      };

      const assistantId = uuidv4();
      const assistantMsg: AgentMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        isStreaming: true,
      };

      streamingIdRef.current = assistantId;
      setIsStreaming(true);
      setMessages((prev) => [...prev, userMsg, assistantMsg]);

      await window.api.agent.sendInstruction(instruction, activeContext);
    },
    [context, isStreaming],
  );

  const handleAbort = useCallback(() => {
    void window.api.agent.abort();
    setIsStreaming(false);
    if (streamingIdRef.current) {
      const id = streamingIdRef.current;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id
            ? { ...m, content: m.content + '\n\n*(已中止)*', isStreaming: false }
            : m,
        ),
      );
      streamingIdRef.current = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    void window.api.agent.hide();
  }, []);

  /** Clear chat history and start fresh. */
  const handleNewChat = useCallback(() => {
    if (isStreaming) {
      void window.api.agent.abort();
      setIsStreaming(false);
      streamingIdRef.current = null;
    }
    setMessages([]);
  }, [isStreaming]);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="agent-window">
      {/* Title bar */}
      <div className="agent-window__titlebar">
        <ContextBar context={context} />
        <div className="agent-window__titlebar-actions">
          {messages.length > 0 && (
            <button
              className="agent-window__btn-new-chat"
              onClick={handleNewChat}
              title="新对话"
            >
              +
            </button>
          )}
          <button className="agent-window__close" onClick={handleClose} title="隐藏 (再按热键恢复)">
            ×
          </button>
        </div>
      </div>

      {/* Chat history */}
      <div className="agent-window__messages">
        {messages.length === 0 && (
          <div className="agent-window__empty">
            <p>你好！输入指令或点击 🎙 按钮语音输入。</p>
            <p className="agent-window__empty-hint">Cmd+Shift+Space 可随时唤起 / 隐藏</p>
          </div>
        )}
        {messages.map((msg) => (
          <ChatMessage key={msg.id} message={msg} />
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Input bar */}
      <InputBar
        onSubmit={handleSubmit}
        onAbort={handleAbort}
        disabled={isStreaming}
        isStreaming={isStreaming}
        pendingSttText={pendingSttText}
      />
    </div>
  );
}
