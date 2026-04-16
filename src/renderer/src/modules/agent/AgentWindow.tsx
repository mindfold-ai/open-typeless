/**
 * AgentWindow Component.
 * Main AI Agent panel — streaming chat UI with history shell.
 *
 * Tabs:
 *   "对话" — live chat, persisted across window hide/show
 *   "历史" — daily summary cards (auto-consolidated each morning)
 *
 * Session persistence:
 *   Messages are saved to disk on each new message (debounced 500 ms).
 *   On first mount, today's session is restored from disk.
 */

import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
} from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { AgentContext, AgentMessage, DailySummary } from '../../../../shared/types/agent';
import { ContextBar } from './components/ContextBar';
import { ChatMessage } from './components/ChatMessage';
import { InputBar } from './components/InputBar';
import { HistoryView } from './components/HistoryView';

type Tab = 'chat' | 'history';

export function AgentWindow(): ReactNode {
  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [context, setContext] = useState<AgentContext | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingSttText, setPendingSttText] = useState<string | undefined>();
  const [latestSummary, setLatestSummary] = useState<DailySummary | null>(null);
  const [historyBadge, setHistoryBadge] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const streamingIdRef = useRef<string | null>(null);
  /** Debounce timer for session saves */
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Restore today's session on first mount ─────────────────────────────
  useEffect(() => {
    void window.api.agent.getTodaySession().then((session) => {
      if (session && session.messages.length > 0) {
        // Strip any interrupted streaming flags — they're stale
        setMessages(session.messages.map((m) => ({ ...m, isStreaming: false })));
      }
    });
  }, []);

  // ── Auto-scroll ────────────────────────────────────────────────────────
  useEffect(() => {
    if (activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, activeTab]);

  // ── Session auto-save (debounced, only when not streaming) ─────────────
  useEffect(() => {
    if (isStreaming) return; // wait until turn is complete
    if (messages.length === 0) return;

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void window.api.agent.saveSession(messages);
    }, 500);

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [messages, isStreaming]);

  // ── IPC subscriptions ──────────────────────────────────────────────────
  useEffect(() => {
    const unsubShow = window.api.agent.onShow((payload) => {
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

    const unsubSummary = window.api.agent.onDailySummaryReady((summary) => {
      setLatestSummary(summary);
      // Show a dot badge on the history tab if the user is on chat tab
      if (activeTab === 'chat') {
        setHistoryBadge(true);
      }
    });

    return () => {
      unsubShow();
      unsubChunk();
      unsubDone();
      unsubError();
      unsubStt();
      unsubSummary();
    };
  }, [activeTab]);

  // ── Tab switch: clear badge when user opens history ────────────────────
  const handleTabChange = useCallback((tab: Tab) => {
    setActiveTab(tab);
    if (tab === 'history') setHistoryBadge(false);
  }, []);

  // ── Actions ────────────────────────────────────────────────────────────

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

  const handleSelfTest = useCallback(() => {
    void handleSubmit('请只回复“OK”，不要调用工具，不要解释。');
  }, [handleSubmit]);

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

  const handleNewChat = useCallback(() => {
    if (isStreaming) {
      void window.api.agent.abort();
      setIsStreaming(false);
      streamingIdRef.current = null;
    }
    setMessages([]);
    // Clear today's session file too
    void window.api.agent.saveSession([]);
  }, [isStreaming]);

  // ── Render ─────────────────────────────────────────────────────────────

  return (
    <div className="agent-window">
      {/* ── Title bar ── */}
      <div className="agent-window__titlebar">
        <ContextBar context={context} />
        <div className="agent-window__titlebar-actions">
          {activeTab === 'chat' && !isStreaming && (
            <button
              className="agent-window__btn-self-test"
              onClick={handleSelfTest}
              title="运行 Claude 链路自检"
            >
              自检
            </button>
          )}
          {activeTab === 'chat' && messages.length > 0 && (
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

      {/* ── Tab bar ── */}
      <div className="agent-window__tabs">
        <button
          className={`agent-tab${activeTab === 'chat' ? ' agent-tab--active' : ''}`}
          onClick={() => handleTabChange('chat')}
        >
          对话
        </button>
        <button
          className={`agent-tab${activeTab === 'history' ? ' agent-tab--active' : ''}${historyBadge ? ' agent-tab--badge' : ''}`}
          onClick={() => handleTabChange('history')}
        >
          历史
          {historyBadge && <span className="agent-tab__dot" />}
        </button>
      </div>

      {/* ── Chat pane ── */}
      {activeTab === 'chat' && (
        <>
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

          <InputBar
            onSubmit={handleSubmit}
            onAbort={handleAbort}
            disabled={isStreaming}
            isStreaming={isStreaming}
            pendingSttText={pendingSttText}
          />
        </>
      )}

      {/* ── History pane ── */}
      {activeTab === 'history' && (
        <div className="agent-window__history-pane">
          <HistoryView latestSummary={latestSummary} />
        </div>
      )}
    </div>
  );
}
