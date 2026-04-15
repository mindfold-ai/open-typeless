import 'dotenv/config';
import { app, BrowserWindow, globalShortcut } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import log from 'electron-log';
import { setupAllIpcHandlers } from './main/ipc';
import { floatingWindow, agentWindow } from './main/windows';
import { pushToTalkService } from './main/services';
import { contextCaptureService } from './main/services/agent';

const logger = log.scope('main');

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

// Setup IPC handlers before app is ready
setupAllIpcHandlers();

const createWindow = () => {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // and load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  // Open DevTools in development only
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.webContents.openDevTools();
  }

  // Create the floating ASR window (hidden initially)
  floatingWindow.create();

  // Pre-create the agent window so it loads faster on first open
  agentWindow.create();

  // Initialize push-to-talk service after windows are created
  pushToTalkService.initialize();

  // Register the global agent hotkey: Ctrl+Shift+Space
  // Note: On macOS, Ctrl+Space is taken by input method switching.
  // Ctrl+Shift+Space is a safe default. Users can remap in System Settings.
  registerAgentHotkey();
};

/**
 * Register the global hotkey that toggles the AI agent panel.
 * Uses CommandOrControl+Shift+Space as the default.
 */
function registerAgentHotkey(): void {
  const hotkey = process.env.AGENT_HOTKEY ?? 'CommandOrControl+Shift+Space';

  const registered = globalShortcut.register(hotkey, async () => {
    if (agentWindow.isVisible()) {
      agentWindow.hide();
      return;
    }

    logger.info('Agent hotkey pressed – capturing context');

    try {
      const context = await contextCaptureService.capture();
      agentWindow.showWithContext(context);
    } catch (err) {
      logger.error('Context capture failed', { err });
      // Still show the window with empty context
      agentWindow.showWithContext({ appName: 'Unknown', windowTitle: '' });
    }
  });

  if (registered) {
    logger.info('Agent hotkey registered', { hotkey });
  } else {
    logger.warn('Failed to register agent hotkey – may be taken by another app', { hotkey });
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app.on('ready', createWindow);

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Cleanup function for graceful shutdown
function cleanup(): void {
  globalShortcut.unregisterAll();
  pushToTalkService.dispose();
  floatingWindow.destroy();
  agentWindow.destroy();
}

// Clean up before quitting
app.on('before-quit', cleanup);

// Handle SIGINT (Ctrl+C) and SIGTERM for graceful shutdown
process.on('SIGINT', () => {
  cleanup();
  app.quit();
});

process.on('SIGTERM', () => {
  cleanup();
  app.quit();
});

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
