import 'dotenv/config';
import { app, Tray, Menu, nativeImage, globalShortcut } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import log from 'electron-log';
import { setupAllIpcHandlers } from './main/ipc';
import { floatingWindow, agentWindow } from './main/windows';
import { pushToTalkService, agentVoiceService } from './main/services';
import { contextCaptureService } from './main/services/agent';

const logger = log.scope('main');

if (started) {
  app.quit();
}

// IPC handlers must be registered before any window is created
setupAllIpcHandlers();

let tray: Tray | null = null;

// ─── Tray icon ────────────────────────────────────────────────────────────────

function createTray(): void {
  // Use the bundled init.png as the tray icon.
  // In production the icon lives next to the app bundle; in dev use the assets folder.
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'assets', 'tray-icon.png')
    : path.join(__dirname, '..', 'assets', 'tray-icon.png');

  // Fall back to a built-in empty image if the file is missing
  let icon: Electron.NativeImage;
  try {
    icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  } catch {
    icon = nativeImage.createEmpty();
  }

  tray = new Tray(icon);
  tray.setToolTip('open-typeless Agent  (⌘⇧Space)');

  const rebuildMenu = (): void => {
    const menu = Menu.buildFromTemplate([
      {
        label: agentWindow.isVisible() ? '隐藏 Agent 面板' : '打开 Agent 面板',
        accelerator: 'CommandOrControl+Shift+Space',
        click: () => void toggleAgentWindow(),
      },
      { type: 'separator' },
      {
        label: '退出',
        accelerator: 'CommandOrControl+Q',
        click: () => app.quit(),
      },
    ]);
    tray!.setContextMenu(menu);
  };

  rebuildMenu();

  // Left-click toggles the agent window
  tray.on('click', () => void toggleAgentWindow());
}

// ─── Agent window toggle ──────────────────────────────────────────────────────

async function toggleAgentWindow(): Promise<void> {
  if (agentWindow.isVisible()) {
    agentWindow.hide();
    return;
  }
  logger.info('Showing agent window – capturing context');
  try {
    const context = await contextCaptureService.capture();
    agentWindow.showWithContext(context);
  } catch (err) {
    logger.error('Context capture failed', { err });
    agentWindow.showWithContext({ appName: 'Unknown', windowTitle: '' });
  }
}

// ─── Hotkey ───────────────────────────────────────────────────────────────────

function registerAgentHotkey(): void {
  const hotkey = process.env.AGENT_HOTKEY ?? 'CommandOrControl+Shift+Space';
  const registered = globalShortcut.register(hotkey, () => void toggleAgentWindow());
  if (registered) {
    logger.info('Agent hotkey registered', { hotkey });
  } else {
    logger.warn('Failed to register hotkey – may be taken by another app', { hotkey });
  }
}

// ─── App lifecycle ────────────────────────────────────────────────────────────

app.on('ready', () => {
  // Hide the default Dock icon — the Tray icon is the only UI entry point.
  // Comment this out if you want the app visible in the Dock too.
  if (process.platform === 'darwin') {
    app.dock?.hide();
  }

  createTray();

  // Pre-create both floating windows (hidden) so first open is instant
  floatingWindow.create();
  agentWindow.create();

  // Mode 1: Hold Right Option → ASR → cursor insert (push-to-talk)
  pushToTalkService.initialize();

  // Mode 2: Hold Right Ctrl → ASR → AI agent execute (agent voice mode)
  agentVoiceService.initialize();

  // Mode 3: Cmd+Shift+Space → capture context → agent panel
  registerAgentHotkey();

  logger.info('open-typeless ready. Press Cmd+Shift+Space to open Agent.');
});

// On macOS never quit when all windows close — the tray keeps the app alive
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

function cleanup(): void {
  globalShortcut.unregisterAll();
  pushToTalkService.dispose();
  agentVoiceService.dispose();
  floatingWindow.destroy();
  agentWindow.destroy();
  tray?.destroy();
}

app.on('before-quit', cleanup);

process.on('SIGINT', () => { cleanup(); app.quit(); });
process.on('SIGTERM', () => { cleanup(); app.quit(); });
