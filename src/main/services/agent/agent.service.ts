/**
 * Agent Service.
 * Spawns the `claude` CLI as a subprocess and streams its output.
 *
 * Flow:
 *   1. Caller passes user instruction + captured screen context
 *   2. AgentService builds a system prompt (context + memory + instruction)
 *   3. Spawns: claude --print --output-format stream-json -p "<prompt>"
 *   4. Parses NDJSON output and emits 'chunk' events for each text delta
 *   5. On process exit, emits 'done' with the full response text
 *   6. Persists the interaction to MemoryService
 *
 * Events:
 *   chunk  – { type: 'text' | 'tool_use', text?, toolName? }
 *   done   – full response string
 *   error  – error message string
 */

import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import log from 'electron-log';
import { memoryService } from './memory.service';
import type { AgentContext } from '../../../shared/types/agent';
import type { AgentMemory } from './memory.service';

const logger = log.scope('agent-service');

/**
 * Parses one line of claude stream-json output.
 * Returns { text } for text chunks, { toolName } for tool_use, or null to skip.
 */
function parseStreamLine(line: string): { text?: string; toolName?: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;

    // Assistant message event
    if (obj.type === 'assistant') {
      const msg = obj.message as { content?: unknown[] } | undefined;
      if (!msg?.content) return null;

      let textAccum = '';
      const toolNames: string[] = [];

      for (const item of msg.content) {
        const c = item as Record<string, unknown>;
        if (c.type === 'text' && typeof c.text === 'string') {
          textAccum += c.text;
        } else if (c.type === 'tool_use' && typeof c.name === 'string') {
          toolNames.push(c.name);
        }
      }

      if (toolNames.length > 0) {
        return { toolName: toolNames.join(', ') };
      }
      if (textAccum) {
        return { text: textAccum };
      }
      return null;
    }

    // Result event (final summary line)
    if (obj.type === 'result' && typeof obj.result === 'string') {
      return null; // already accumulated via assistant events
    }

    // System / tool events – ignore
    return null;
  } catch {
    // Not JSON – treat as plain text (e.g. older claude versions)
    if (trimmed) {
      return { text: trimmed + '\n' };
    }
    return null;
  }
}

/**
 * Manages a single active claude CLI subprocess and emits streaming events.
 */
export class AgentService extends EventEmitter {
  private proc: ReturnType<typeof spawn> | null = null;
  private running = false;

  /**
   * Execute an agent turn.
   * Resolves when the subprocess exits (or is aborted).
   */
  async execute(instruction: string, context: AgentContext): Promise<void> {
    if (this.running) {
      logger.warn('AgentService: aborting previous run to start new one');
      this.abort();
    }

    this.running = true;
    logger.info('AgentService.execute', { instruction, app: context.appName });

    const memory = memoryService.load();
    const prompt = this.buildPrompt(instruction, context, memory);

    return new Promise<void>((resolve) => {
      const proc = spawn(
        'claude',
        ['--print', '--output-format', 'stream-json', '--no-color', '-p', prompt],
        { env: { ...process.env }, shell: false },
      );

      this.proc = proc;
      let fullResponse = '';
      let buffer = '';

      proc.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        // Keep the last (potentially incomplete) line in the buffer
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const parsed = parseStreamLine(line);
          if (!parsed) continue;

          if (parsed.toolName) {
            const indicator = `\n🔧 *使用工具: ${parsed.toolName}*\n`;
            fullResponse += indicator;
            this.emit('chunk', { type: 'tool_use', text: indicator, toolName: parsed.toolName });
          } else if (parsed.text) {
            fullResponse += parsed.text;
            this.emit('chunk', { type: 'text', text: parsed.text });
          }
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        logger.warn('claude stderr', { data: chunk.toString().slice(0, 200) });
      });

      proc.on('close', (code) => {
        this.running = false;
        this.proc = null;

        // Flush any remaining buffer content
        if (buffer.trim()) {
          const parsed = parseStreamLine(buffer);
          if (parsed?.text) {
            fullResponse += parsed.text;
            this.emit('chunk', { type: 'text', text: parsed.text });
          }
        }

        if (code === 0 || code === null) {
          memoryService.appendAction(instruction, fullResponse);
          this.emit('done', fullResponse);
        } else {
          logger.warn('claude exited with non-zero code', { code });
          this.emit('error', `Claude 退出，代码 ${code}`);
        }
        resolve();
      });

      proc.on('error', (err) => {
        this.running = false;
        this.proc = null;
        logger.error('Failed to spawn claude', { err: err.message });
        this.emit('error', `无法启动 claude CLI: ${err.message}`);
        resolve();
      });
    });
  }

  /**
   * Kill the current subprocess (if any).
   */
  abort(): void {
    if (this.proc) {
      this.proc.kill('SIGTERM');
      this.proc = null;
      this.running = false;
      this.emit('done', '');
      logger.info('AgentService: aborted');
    }
  }

  get isRunning(): boolean {
    return this.running;
  }

  // ─── Prompt construction ───────────────────────────────────────────────────

  private buildPrompt(instruction: string, context: AgentContext, memory: AgentMemory): string {
    const prefs = JSON.stringify(memory.preferences, null, 2);

    const recentActionsStr =
      memory.recent_actions.length > 0
        ? memory.recent_actions
            .slice(0, 5)
            .map((a) => `• ${a.instruction}`)
            .join('\n')
        : '（无）';

    const screenContext = [
      `应用：${context.appName}`,
      context.windowTitle ? `窗口：${context.windowTitle}` : '',
      context.url ? `URL：${context.url}` : '',
      context.screenshotPath ? `截图已保存至：${context.screenshotPath}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return `你是用户的 macOS 桌面 AI 助手。你可以使用以下工具：
- Bash：运行 shell 命令（包括 \`lark\` CLI 操作飞书文档、wiki、消息等）
- WebFetch：获取网页内容
- WebSearch：搜索网络
- Read/Write：本地文件读写

═══ 当前屏幕上下文 ═══
${screenContext}

═══ 用户偏好 ═══
${prefs}

═══ 最近操作 ═══
${recentActionsStr}

═══ 任务 ═══
${instruction}

注意：
- 操作飞书前请先运行 \`which lark\` 确认 CLI 可用
- 如需确认操作结果，可追加验证命令
- 回复请使用中文，简洁直接
- 完成后给出简短的操作总结`;
  }
}

/**
 * Singleton instance.
 */
export const agentService = new AgentService();
