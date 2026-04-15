/**
 * Memory Service.
 * Persists user preferences and recent actions to a local JSON file.
 * Stored at ~/.feishu-agent/memory.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import log from 'electron-log';

const logger = log.scope('memory-service');

export const MEMORY_DIR = path.join(os.homedir(), '.feishu-agent');
export const MEMORY_FILE = path.join(MEMORY_DIR, 'memory.json');
const SCREENSHOTS_DIR = path.join(MEMORY_DIR, 'screenshots');

export interface AgentMemory {
  /** User-configurable preferences injected into every prompt */
  preferences: Record<string, string>;
  /** Rolling log of recent instructions and their outcomes */
  recent_actions: Array<{
    timestamp: number;
    instruction: string;
    result: string;
  }>;
  /** Free-form patterns the user has taught the agent */
  learned_patterns: Record<string, string>;
}

const DEFAULT_MEMORY: AgentMemory = {
  preferences: {
    feishu_default_wiki_space: '',
    feishu_inbox_folder: '收集箱',
    language: '中文',
  },
  recent_actions: [],
  learned_patterns: {},
};

export class MemoryService {
  ensureDirectories(): void {
    if (!fs.existsSync(MEMORY_DIR)) {
      fs.mkdirSync(MEMORY_DIR, { recursive: true });
      logger.info('Created memory directory', { path: MEMORY_DIR });
    }
    if (!fs.existsSync(SCREENSHOTS_DIR)) {
      fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    }
  }

  load(): AgentMemory {
    this.ensureDirectories();
    try {
      const raw = fs.readFileSync(MEMORY_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AgentMemory>;
      return {
        preferences: { ...DEFAULT_MEMORY.preferences, ...(parsed.preferences ?? {}) },
        recent_actions: parsed.recent_actions ?? [],
        learned_patterns: parsed.learned_patterns ?? {},
      };
    } catch {
      return { ...DEFAULT_MEMORY };
    }
  }

  save(memory: AgentMemory): void {
    this.ensureDirectories();
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(memory, null, 2), 'utf-8');
  }

  appendAction(instruction: string, result: string): void {
    const memory = this.load();
    memory.recent_actions.unshift({
      timestamp: Date.now(),
      instruction,
      result: result.slice(0, 300),
    });
    memory.recent_actions = memory.recent_actions.slice(0, 20);
    this.save(memory);
    logger.debug('Appended action to memory', { instruction });
  }

  /**
   * Delete oldest screenshots, keeping only the `keep` most recent.
   */
  rotateScreenshots(keep = 10): void {
    this.ensureDirectories();
    try {
      const files = fs
        .readdirSync(SCREENSHOTS_DIR)
        .filter((f) => f.endsWith('.png'))
        .map((f) => ({
          name: f,
          mtime: fs.statSync(path.join(SCREENSHOTS_DIR, f)).mtimeMs,
        }))
        .sort((a, b) => b.mtime - a.mtime); // newest first

      const toDelete = files.slice(keep);
      for (const file of toDelete) {
        fs.unlinkSync(path.join(SCREENSHOTS_DIR, file.name));
      }
      if (toDelete.length > 0) {
        logger.debug('Rotated screenshots', { deleted: toDelete.length });
      }
    } catch (err) {
      logger.warn('Screenshot rotation failed', { err });
    }
  }

  get screenshotsDir(): string {
    this.ensureDirectories();
    return SCREENSHOTS_DIR;
  }
}

export const memoryService = new MemoryService();
