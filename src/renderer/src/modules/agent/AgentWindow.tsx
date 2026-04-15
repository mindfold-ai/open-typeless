/**
 * AgentWindow Component.
 * The main AI Agent panel rendered in the floating agent window.
 *
 * Responsibilities:
 * - Subscribes to IPC events (show, stream chunks, done, error)
 * - Manages chat history (user messages + streaming assistant messages)
 * - Provides text input + voice input affordances
 * - Handles close / abort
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
  // Ref to the current streaming message id so we can append to it
  const streamingIdRef = useRef<string | null>(null);

  // ── Scroll to bottom on new messages ──────────────────────────────────────
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ── IPC subscriptions ──────────────────────────────────────────────────────
  useEffect(() => {
    const unsubShow = window.api.agent.onShow((payload) => {
      setContext(payload.context);
      setMessages([]);
      setIsStreaming(false);
      streamingIdRef.current = null;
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
      // Reset after a tick so the InputBar can pick it up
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

  // ── Actions ───────────────────────────────────────────────────────────────

  const handleSubmit = useCallback(
    async (instruction: string) => {
      if (isStreaming) return;

      // Use a fallback context if capture hasn't arrived yet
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
            ? { ...m, content: m.content + '\n\n*（已中止）*', isStreaming: false }
            : m,
        ),
      );
      streamingIdRef.current = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    void window.api.agent.hide();
  }, []);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="agent-window">
      {/* Title bar */}
      <div className="agent-window__titlebar">
        <ContextBar context={context} />
        <button className="agent-window__close" onClick={handleClose} title="关闭">
          ×
        </button>
      </div>

      {/* Chat history */}
      <div className="agent-window__messages">
        {messages.length === 0 && (
          <div className="agent-window__empty">
            <p>你好！输入指令或点击 🎙 按钮语音输入。</p>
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
