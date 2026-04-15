/**
 * Context Capture Service.
 * Gathers screen context at hotkey press time:
 *   - Frontmost app name and window title (via AppleScript)
 *   - Current URL if the frontmost app is a browser (via AppleScript)
 *   - Screenshot of the primary display (via `screencapture` CLI)
 *
 * macOS-only; other platforms return safe defaults.
 */

import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import log from 'electron-log';
import { memoryService } from './memory.service';
import type { AgentContext } from '../../../shared/types/agent';

const execAsync = promisify(exec);
const logger = log.scope('context-capture-service');

/** AppleScript to get frontmost app name and window title */
const GET_APP_SCRIPT = `
tell application "System Events"
  set frontApp to name of first application process whose frontmost is true
  set frontTitle to ""
  try
    set frontTitle to name of first window of (first application process whose frontmost is true)
  end try
  return frontApp & "|" & frontTitle
end tell
`.trim();

/** AppleScript template to get current URL from a browser */
function getBrowserUrlScript(appName: string): string {
  const name = appName.toLowerCase();
  if (name.includes('chrome') || name.includes('chromium') || name.includes('brave') || name.includes('edge')) {
    return `tell application "${appName}" to get URL of active tab of front window`;
  }
  if (name.includes('safari')) {
    return `tell application "Safari" to get URL of current tab of front window`;
  }
  if (name.includes('firefox')) {
    return `tell application "${appName}" to get URL of active tab of front window`;
  }
  return '';
}

/** Known browser app names */
const BROWSER_KEYWORDS = ['chrome', 'safari', 'firefox', 'brave', 'edge', 'chromium', 'opera', 'arc'];

function isBrowser(appName: string): boolean {
  const lower = appName.toLowerCase();
  return BROWSER_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Captures context about the current screen state.
 */
export class ContextCaptureService {
  /**
   * Capture the frontmost app name and window title.
   * Returns safe defaults on failure.
   */
  async captureAppContext(): Promise<{ appName: string; windowTitle: string }> {
    if (process.platform !== 'darwin') {
      return { appName: 'Unknown', windowTitle: '' };
    }
    try {
      const { stdout } = await execAsync(`osascript -e '${GET_APP_SCRIPT.replace(/'/g, "'\\''")}'`);
      const parts = stdout.trim().split('|');
      return {
        appName: parts[0]?.trim() ?? 'Unknown',
        windowTitle: parts[1]?.trim() ?? '',
      };
    } catch (err) {
      logger.warn('Failed to capture app context', { err });
      return { appName: 'Unknown', windowTitle: '' };
    }
  }

  /**
   * Capture the current URL from a browser app.
   * Returns undefined if the app is not a browser or the URL can't be read.
   */
  async captureUrl(appName: string): Promise<string | undefined> {
    if (process.platform !== 'darwin' || !isBrowser(appName)) {
      return undefined;
    }
    const script = getBrowserUrlScript(appName);
    if (!script) return undefined;
    try {
      const { stdout } = await execAsync(`osascript -e '${script.replace(/'/g, "'\\''")}'`);
      const url = stdout.trim();
      return url || undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Take a screenshot of the entire screen and save it to the memory directory.
   * Uses macOS `screencapture -x` (silent, no shutter sound).
   * Returns the path on success or undefined on failure.
   */
  async captureScreenshot(): Promise<string | undefined> {
    if (process.platform !== 'darwin') {
      return undefined;
    }
    try {
      const timestamp = Date.now();
      const screenshotPath = path.join(memoryService.screenshotsDir, `screen-${timestamp}.png`);
      await execAsync(`screencapture -x "${screenshotPath}"`);
      return screenshotPath;
    } catch (err) {
      logger.warn('Failed to capture screenshot', { err });
      return undefined;
    }
  }

  /**
   * Capture the full context in one call.
   * App context and screenshot are captured in parallel.
   */
  async capture(): Promise<AgentContext> {
    const [appResult, screenshotPath] = await Promise.all([
      this.captureAppContext(),
      this.captureScreenshot(),
    ]);

    const { appName, windowTitle } = appResult;
    const url = await this.captureUrl(appName);

    const context: AgentContext = {
      appName,
      windowTitle,
      ...(url ? { url } : {}),
      ...(screenshotPath ? { screenshotPath } : {}),
    };

    logger.info('Context captured', { appName, windowTitle, hasUrl: !!url, hasScreenshot: !!screenshotPath });
    return context;
  }
}

/**
 * Singleton instance.
 */
export const contextCaptureService = new ContextCaptureService();
