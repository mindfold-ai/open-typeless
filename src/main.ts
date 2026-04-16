import 'dotenv/config';
import { app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import log from 'electron-log';
import { setupAllIpcHandlers } from './main/ipc';
import { floatingWindow, agentWindow } from './main/windows';
import { pushToTalkService, agentVoiceService } from './main/services';
import { contextCaptureService } from './main/services/agent';
import { permissionsService } from './main/services/permissions';

const logger = log.scope('main');

if (started) {
  app.quit();
}

// IPC handlers must be registered before any window is created
setupAllIpcHandlers();

let tray: Tray | null = null;
/**
 * Hidden renderer that hosts the AudioRecorder (Web Audio API).
 * Main process cannot call getUserMedia directly, so we keep one
 * invisible BrowserWindow whose sole job is to capture microphone
 * audio when ASR status becomes "listening" and stream chunks back
 * via IPC. Without this window, push-to-talk and agent-voice would
 * never record any audio.
 */
let recorderWindow: BrowserWindow | null = null;

function createRecorderWindow(): void {
  recorderWindow = new BrowserWindow({
    width: 1,
    height: 1,
    x: -2000,
    y: -2000,
    show: false,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    recorderWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    recorderWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  recorderWindow.on('closed', () => {
    recorderWindow = null;
  });

  logger.info('Recorder window created (hidden)');
}

// ─── Tray icon ────────────────────────────────────────────────────────────────

function createTray(): void {
  // Tray icon resolution:
  //   - dev:  assets/tray-icon.png at project root
  //   - prod: copied next to the packaged app via forge.config.ts
  //           (packagerConfig.extraResource places single files flat in
  //            Contents/Resources, so no "assets/" prefix in prod)
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'tray-icon.png')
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
    const micOk = permissionsService.getMicrophoneStatus() === 'granted';
    const a11yOk = permissionsService.getAccessibilityStatus();
    const allOk = micOk && a11yOk;

    const menu = Menu.buildFromTemplate([
      {
        label: agentWindow.isVisible() ? '隐藏 Agent 面板' : '打开 Agent 面板',
        accelerator: 'CommandOrControl+Shift+Space',
        click: () => void toggleAgentWindow(),
      },
      { type: 'separator' },
      {
        label: allOk ? '✅ 权限已授予' : '⚠️ 修复语音权限…',
        click: () => void openPermissions(),
        toolTip: allOk
          ? '麦克风 + 辅助功能已授权'
          : '点击检查并授予缺少的权限',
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

  // Keep the menu label ("打开/隐藏 Agent 面板") in sync with window visibility
  const win = agentWindow.getWindow();
  if (win) {
    win.on('show', rebuildMenu);
    win.on('hide', rebuildMenu);
  }
}

// ─── Permissions helper ───────────────────────────────────────────────────────

async function openPermissions(): Promise<void> {
  const micOk = permissionsService.getMicrophoneStatus() === 'granted';
  const a11yOk = permissionsService.getAccessibilityStatus();

  if (!micOk) {
    const granted = await permissionsService.requestMicrophonePermission();
    if (!granted) permissionsService.openSettings('microphone');
  }
  if (!a11yOk) {
    permissionsService.getAccessibilityStatus(true); // prompts system dialog
  }
  // Input Monitoring always open manually
  permissionsService.openSettings('inputMonitoring');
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
  if (process.platform === 'darwin') {
    app.dock?.hide();
  }

  // Pre-create all windows (hidden) so first open is instant
  createRecorderWindow();
  floatingWindow.create();
  agentWindow.create();

  // Tray creation must come after agentWindow so we can subscribe to
  // its show/hide events for keeping the menu label in sync.
  createTray();

  // Mode 1: Hold Right Option → ASR → cursor insert (push-to-talk)
  pushToTalkService.initialize();

  // Mode 2: Hold Right Ctrl → ASR → AI agent execute (agent voice mode)
  agentVoiceService.initialize();

  // Mode 3: Cmd+Shift+Space → capture context → agent panel
  registerAgentHotkey();

  // Run startup permission check after a short delay so the tray is
  // fully ready before any system dialogs appear.
  setTimeout(() => {
    void permissionsService.runStartupCheck().then((missing) => {
      if (missing.length > 0) {
        permissionsService.showPermissionNotification(missing);
      }
    });
  }, 1500);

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
  if (recorderWindow && !recorderWindow.isDestroyed()) {
    recorderWindow.destroy();
    recorderWindow = null;
  }
  tray?.destroy();
}

app.on('before-quit', cleanup);

process.on('SIGINT', () => { cleanup(); app.quit(); });
process.on('SIGTERM', () => { cleanup(); app.quit(); });
