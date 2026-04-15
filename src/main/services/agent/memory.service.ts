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

/**
 * Persisted agent memory structure.
 */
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

/**
 * Manages read/write access to ~/.feishu-agent/memory.json.
 */
export class MemoryService {
  /**
   * Ensure the memory directory (and screenshots sub-dir) exist.
   */
  ensureDirectories(): void {
    if (!fs.existsSync(MEMORY_DIR)) {
      fs.mkdirSync(MEMORY_DIR, { recursive: true });
      logger.info('Created memory directory', { path: MEMORY_DIR });
    }
    if (!fs.existsSync(SCREENSHOTS_DIR)) {
      fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    }
  }

  /**
   * Load memory from disk, returning defaults if the file doesn't exist.
   */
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

  /**
   * Persist memory to disk.
   */
  save(memory: AgentMemory): void {
    this.ensureDirectories();
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(memory, null, 2), 'utf-8');
  }

  /**
   * Append a completed action to the rolling history.
   * Keeps only the most recent 20 entries.
   */
  appendAction(instruction: string, result: string): void {
    const memory = this.load();
    memory.recent_actions.unshift({
      timestamp: Date.now(),
      instruction,
      // Cap result size to avoid bloat
      result: result.slice(0, 300),
    });
    memory.recent_actions = memory.recent_actions.slice(0, 20);
    this.save(memory);
    logger.debug('Appended action to memory', { instruction });
  }

  /**
   * Path to the screenshots directory.
   */
  get screenshotsDir(): string {
    this.ensureDirectories();
    return SCREENSHOTS_DIR;
  }
}

/**
 * Singleton instance.
 */
export const memoryService = new MemoryService();
