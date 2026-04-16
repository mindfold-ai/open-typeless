/**
 * Agent Service.
 * Spawns the `claude` CLI as a subprocess and streams its output.
 *
 * At first execute() call the service resolves the absolute path of the
 * `claude` binary (and optionally `lark`) by probing common installation
 * directories.  This handles environments where Electron is launched from
 * the Dock and does not inherit the user's shell PATH.
 */

import { spawn, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import log from 'electron-log';
import { memoryService } from './memory.service';
import type { AgentContext } from '../../../shared/types/agent';
import type { AgentMemory } from './memory.service';

const logger = log.scope('agent-service');

// ─── Binary resolution ────────────────────────────────────────────────────────

/**
 * Directories to probe when a binary is not on the inherited PATH.
 * Listed in priority order.
 */
const EXTRA_BIN_DIRS: string[] = [
  '/opt/node22/bin',
  '/usr/local/bin',
  '/opt/homebrew/bin',
  '/opt/homebrew/opt/node/bin',
  `${os.homedir()}/.local/bin`,
  `${os.homedir()}/.volta/bin`,
  `${os.homedir()}/.bun/bin`,
];

/**
 * Resolve an absolute path for a CLI binary.
 *
 * Strategy:
 *   1. `which <name>` — already on PATH
 *   2. Probe EXTRA_BIN_DIRS
 *   3. Probe each version under ~/.nvm/versions/node/<ver>/bin (newest first)
 *
 * Returns the absolute path, or the bare name as fallback (will ENOENT).
 */
function resolveBinary(name: string): string {
  // 1. `which`
  try {
    const found = execFileSync('which', [name], { encoding: 'utf-8', timeout: 3000 }).trim();
    if (found) return found;
  } catch { /* not on PATH */ }

  // 2. Extra dirs
  for (const dir of EXTRA_BIN_DIRS) {
    const full = path.join(dir, name);
    if (fs.existsSync(full)) return full;
  }

  // 3. nvm
  const nvmRoot = path.join(os.homedir(), '.nvm', 'versions', 'node');
  if (fs.existsSync(nvmRoot)) {
    const versions = fs.readdirSync(nvmRoot).sort().reverse();
    for (const ver of versions) {
      const full = path.join(nvmRoot, ver, 'bin', name);
      if (fs.existsSync(full)) return full;
    }
  }

  return name; // fallback – ENOENT at spawn time
}

/**
 * Build an enhanced PATH string that includes the directory of a resolved
 * binary plus common extra dirs.  This ensures that when claude itself
 * spawns subprocesses (node, npx, …) they can be found.
 */
function buildEnhancedPath(resolvedBinaryPath: string): string {
  const parts = new Set<string>([
    path.dirname(resolvedBinaryPath),
    ...(process.env.PATH ?? '').split(':').filter(Boolean),
    ...EXTRA_BIN_DIRS,
  ]);
  return [...parts].join(':');
}

// ─── Stream-JSON parser ───────────────────────────────────────────────────────

/**
 * Parse one NDJSON line from `claude --output-format stream-json`.
 * Returns a text/toolName delta or null to skip.
 */
function parseStreamLine(line: string): { text?: string; toolName?: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (obj.type !== 'assistant') return null;

    const msg = obj.message as { content?: unknown[] } | undefined;
    if (!msg?.content) return null;

    let textAccum = '';
    const toolNames: string[] = [];

    for (const item of msg.content) {
      const c = item as Record<string, unknown>;
      if (c.type === 'text' && typeof c.text === 'string') {
        textAccum += c.text;
      } else if (c.type === 'tool_use' && typeof c.name === 'string') {
        toolNames.push(c.name as string);
      }
    }

    if (toolNames.length > 0) return { toolName: toolNames.join(', ') };
    if (textAccum) return { text: textAccum };
    return null;
  } catch {
    // Non-JSON plain-text line
    return trimmed ? { text: trimmed + '\n' } : null;
  }
}

// ─── AgentService ─────────────────────────────────────────────────────────────

export class AgentService extends EventEmitter {
  private proc: ReturnType<typeof spawn> | null = null;
  private running = false;

  /** Resolved absolute paths (lazy, set on first execute) */
  private claudeBin = 'claude';
  private larkBin: string | null = null;
  private enhancedPath = process.env.PATH ?? '';
  private initialized = false;

  /** Resolve binaries once. */
  private initialize(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.claudeBin = resolveBinary('claude');
    this.enhancedPath = buildEnhancedPath(this.claudeBin);

    const lark = resolveBinary('lark');
    this.larkBin = lark !== 'lark' ? lark : null;

    logger.info('AgentService initialized', {
      claudeBin: this.claudeBin,
      larkBin: this.larkBin ?? '(not found)',
    });
  }

  async execute(instruction: string, context: AgentContext): Promise<void> {
    this.initialize();

    if (this.running) {
      logger.warn('AgentService: aborting previous run');
      this.abort();
    }

    this.running = true;
    logger.info('AgentService.execute', {
      instruction: instruction.slice(0, 80),
      app: context.appName,
    });

    const memory = memoryService.load();
    const prompt = this.buildPrompt(instruction, context, memory);

    return new Promise<void>((resolve) => {
      const proc = spawn(
        this.claudeBin,
        [
          '--print',
          '--verbose',
          '--output-format', 'stream-json',
          '--dangerously-skip-permissions', // required when running without a TTY
          '-p', prompt,
        ],
        {
          env: { ...process.env, PATH: this.enhancedPath },
          shell: false,
        },
      );

      this.proc = proc;
      let fullResponse = '';
      let buffer = '';
      let stderrBuf = '';

      proc.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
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
        const data = chunk.toString();
        stderrBuf += data;
        logger.debug('claude stderr', { data: data.slice(0, 300) });
      });

      proc.on('close', (code) => {
        this.running = false;
        this.proc = null;

        if (buffer.trim()) {
          const parsed = parseStreamLine(buffer);
          if (parsed?.text) {
            fullResponse += parsed.text;
            this.emit('chunk', { type: 'text', text: parsed.text });
          }
        }

        if (code === 0 || code === null) {
          memoryService.appendAction(instruction, fullResponse);
          this.emit('done');
        } else {
          logger.warn('claude exited non-zero', { code, stderr: stderrBuf.slice(0, 400) });
          // Detect common failure modes and give actionable messages
          const isAuthError =
            stderrBuf.includes('auth') ||
            stderrBuf.includes('login') ||
            stderrBuf.includes('API key') ||
            stderrBuf.includes('ANTHROPIC_API_KEY') ||
            stderrBuf.includes('401') ||
            stderrBuf.includes('403');
          const message = isAuthError
            ? `Claude CLI 未登录。请在终端运行: claude\n完成登录后重启 App。`
            : `Claude 退出，代码 ${code}。\n可先点击右上角“自检”重试；如仍失败，再在终端运行 "claude --print -p test"。\n${stderrBuf.slice(0, 200)}`;
          this.emit('error', message);
        }
        resolve();
      });

      proc.on('error', (err: NodeJS.ErrnoException) => {
        this.running = false;
        this.proc = null;
        logger.error('Failed to spawn claude', { code: err.code, bin: this.claudeBin });
        const message =
          err.code === 'ENOENT'
            ? `claude CLI 未找到 (尝试路径: ${this.claudeBin})。请安装: npm install -g @anthropic-ai/claude-code`
            : `无法启动 claude CLI: ${err.message}`;
        this.emit('error', message);
        resolve();
      });
    });
  }

  abort(): void {
    if (this.proc) {
      this.proc.kill('SIGTERM');
      this.proc = null;
      this.running = false;
      this.emit('done');
      logger.info('AgentService: aborted');
    }
  }

  get isRunning(): boolean {
    return this.running;
  }

  // ─── Prompt ────────────────────────────────────────────────────────────────

  private buildPrompt(instruction: string, context: AgentContext, memory: AgentMemory): string {
    const prefs = JSON.stringify(memory.preferences, null, 2);

    const recentActionsStr =
      memory.recent_actions.length > 0
        ? memory.recent_actions
            .slice(0, 5)
            .map((a) => `• ${a.instruction}`)
            .join('\n')
        : '（无）';

    const larkNote = this.larkBin
      ? `lark CLI 路径：${this.larkBin}`
      : '（lark CLI 未检测到，请先安装飞书命令行工具）';

    const screenContext = [
      `应用：${context.appName}`,
      context.windowTitle ? `窗口：${context.windowTitle}` : '',
      context.url ? `URL：${context.url}` : '',
      context.screenshotPath ? `截图路径：${context.screenshotPath}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return `你是用户的 macOS 桌面 AI 助手。你可以使用以下工具：
- Bash：运行 shell 命令（包括飞书 lark CLI）
- WebFetch：获取网页内容
- WebSearch：搜索网络
- Read/Write：本地文件读写

═══ 工具路径 ═══
${larkNote}

═══ 当前屏幕上下文 ═══
${screenContext}

═══ 用户偏好 ═══
${prefs}

═══ 最近操作 ═══
${recentActionsStr}

═══ 任务 ═══
${instruction}

注意：回复请使用中文，简洁直接，完成后给一句话总结。`;
  }
}

export const agentService = new AgentService();
