import { app as ElectronApp, BrowserWindow, dialog, screen, powerSaveBlocker, ipcMain } from "electron";
import { identifyLsfg } from './lsfgFile.js'
import { importLsfg, lsfgInfo, resolveLsfg } from './lsfgRuntime'
import { appendFile } from 'node:fs'
import { join } from 'node:path'
import { defaultRuntime, inspectRuntime, type Engine, type RuntimeInfo } from './videoRuntimes'
import serve from "electron-serve";
import Store from "electron-store";
import Debug from "debug";
import { createWindow, xboxWorker } from "./helpers";
import Authentication from "./authentication";
import MsalAuthentication from "./MsalAuthentication";
import Ipc from "./ipc";
import { defaultSettings } from '../renderer/context/userContext.defaults'
import { frameGenerator } from '../shared/frameGeneration'
import DiscordRpcHelper from './helpers/discordrpc'
import { initializeCredentialStorage } from './helpers/credentialStorage'

import xboxWebApi from "xbox-webapi";
import xCloudApi from "./helpers/xcloudapi";

import pkg from "../package.json";

interface startupFlags {
  fullscreen: boolean;
  autoConnect: string;
}

export default class Application {
  private _log;
  public _store = new Store();
  private _startupFlags: startupFlags = {
    fullscreen: false,
    autoConnect: "",
  };

  public _isProduction: boolean = process.env.NODE_ENV === "production";
  private _isCi: boolean = process.env.CI !== undefined;
  private _isMac: boolean = process.platform === "darwin";
  private _isWindows: boolean = process.platform === "win32";
  private _isQuitting: boolean = false;

  public _mainWindow;
  public _ipc: Ipc;

  public _authentication: Authentication;
  public _msalAuthentication: MsalAuthentication;

  public _discordRpc: DiscordRpcHelper;

  public streamingTokens: any

  public webToken: any

  constructor() {
    console.log(
      __filename + "[constructor()] Starting XStreaming v" + pkg.version
    );
    this._log = Debug("xstreaming");

    const settings: any = this._store.get('settings', defaultSettings)

    // Retired experimental modes must not activate a different engine on upgrade.
    if (settings.frame_generation && settings.frame_generation !== 'off' && !frameGenerator(settings.frame_generation)) {
      settings.frame_generation = 'off'
      this._store.set('settings.frame_generation', 'off')
    }

    // Restore Auto for installations that saved the experimental preference.
    if (settings.codec === 'video/H265') {
      settings.codec = defaultSettings.codec
      this._store.set('settings.codec', settings.codec)
    }

    if (settings.use_vulkan) {
      ElectronApp.commandLine.appendSwitch('use-vulkan')
      ElectronApp.commandLine.appendSwitch('enable-features', 'Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,VaapiIgnoreDriverChecks,VaapiVideoDecoder,PlatformHEVCDecoderSupport,CanvasOopRasterization')
      ElectronApp.commandLine.appendSwitch('enable-gpu-rasterization')
      ElectronApp.commandLine.appendSwitch('enable-oop-rasterization')
      ElectronApp.commandLine.appendSwitch('ozone-platform-hint', 'x11')
      ElectronApp.commandLine.appendSwitch('ignore-gpu-blocklist')
      ElectronApp.commandLine.appendSwitch('no-sandbox');
      ElectronApp.commandLine.appendSwitch('enable-zero-copy');
    } else {
      ElectronApp.commandLine.appendSwitch('ignore-gpu-blacklist')
      ElectronApp.commandLine.appendSwitch('enable-gpu-rasterization')
      ElectronApp.commandLine.appendSwitch('enable-oop-rasterization')
      ElectronApp.commandLine.appendSwitch('ozone-platform-hint', 'x11')
    }

    if (settings.force_software_decode === true) {
      ElectronApp.commandLine.appendSwitch('disable-accelerated-video-decode')
    } else {
      ElectronApp.commandLine.appendSwitch('enable-accelerated-video-decode')
    }

    this.readStartupFlags(settings);
    this.loadApplicationDefaults();

    this._ipc = new Ipc(this);
    const metal = this._isMac && process.arch === 'arm64' && parseInt(process.getSystemVersion()) >= 15
    const vulkan = process.platform === 'linux'
    const lsfgOnly = metal || vulkan
    const lsfgDir = join(ElectronApp.isPackaged ? process.resourcesPath : join(__dirname, '../native'), 'video', 'build', vulkan ? 'linux' : 'metal')
    if (this._isWindows || lsfgOnly) ipcMain.handle('video-runtime', async (event, action, key: Engine, model?: string): Promise<RuntimeInfo> => {
      const win: BrowserWindow = this._mainWindow
      if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
          (lsfgOnly && key !== 'lsfg') || !['lsfg', 'intel', 'cuda'].includes(key) || !['check', 'choose', 'reset'].includes(action))
        throw new Error('Invalid video runtime request')
      const url = new URL(event.senderFrame.url)
      if (url.protocol !== 'app:' && !((!this._isProduction || this._isCi) && url.hostname === 'localhost'))
        throw new Error('Invalid video runtime origin')
      const entry = 'videoRuntimes.' + key
      let rejected = false
      if (action === 'reset') {
        this._store.delete(entry)
        if (key === 'lsfg') this._store.delete('videoRuntimes.previousLsfg')
      }
      if (action === 'choose') {
        const result = await dialog.showOpenDialog(win, key === 'lsfg'
          ? { properties: ['openFile'], filters: [{ name: metal ? 'Lossless.dll' : 'Lossless.dll / lsfg-vk.dll', extensions: ['dll'] }] }
          : { properties: ['openDirectory'] })
        if (!result.canceled && result.filePaths.length) {
          const path = result.filePaths[0]
          if (lsfgOnly) {
            const imported = await importLsfg(lsfgDir, ElectronApp.getPath('userData'), path, vulkan)
            if (imported) {
              this._store.set(entry, imported)
              return { path: imported, custom: true, status: 'ready', lsfg4: vulkan && await identifyLsfg(imported, true) === 'lsfg4' }
            }
            rejected = true
          } else if (await inspectRuntime(key, path) === 'ready') {
            const previous = this._store.get(entry) as string
            if (key === 'lsfg' && previous && previous !== path) this._store.set('videoRuntimes.previousLsfg', previous)
            this._store.set(entry, path)
          }
          else rejected = true
        }
      }
      const custom = this._store.get(entry) as string
      if (lsfgOnly) {
        const current = custom || process.env.XSTREAMING_LSFG_DLL || ''
        const folder = join(ElectronApp.getPath('userData'), 'lsfg')
        const { path, models } = vulkan ? await resolveLsfg(current, [
          process.env.XSTREAMING_LSFG_DLL, join(folder, 'lsfg-vk.dll'), join(folder, '4.0', 'Lossless.dll'),
          join(folder, 'Lossless.dll'),
        ], model) : { path: current, models: undefined }
        const refreshHz = screen.getDisplayMatching(win.getBounds()).displayFrequency
        const handle = vulkan && process.env.DISPLAY && !settings.force_software_decode &&
          ElectronApp.commandLine.getSwitchValue('ozone-platform') !== 'wayland'
          ? win.getNativeWindowHandle() : undefined
        const xid = handle?.length >= 4 ? handle.readUInt32LE(0) : undefined
        return { path, custom: !!custom, ...await lsfgInfo(lsfgDir, path, vulkan), rejected, refreshHz, xid, models }
      }
      const path = custom || defaultRuntime(key, process.resourcesPath)
      const refreshHz = screen.getDisplayMatching(win.getBounds()).displayFrequency
      if (key === 'lsfg') {
        const selected = await resolveLsfg(path, [
          this._store.get('videoRuntimes.previousLsfg') as string, defaultRuntime(key, process.resourcesPath),
        ], model)
        return { ...selected, custom: !!custom, ...await lsfgInfo(undefined, selected.path, true), rejected, refreshHz }
      }
      return { path, custom: !!custom, status: await inspectRuntime(key, path), rejected, refreshHz }
    })
    ipcMain.on('video-effects-error', (event, mode, error) => {
      if (event.sender === this._mainWindow?.webContents && typeof error === 'string') {
        this.logVideoFailure(`${mode} ${error.slice(0, 160)}`)
      }
    })
    this._discordRpc = new DiscordRpcHelper();

    if (settings.discord_rpc !== false) {
      this._discordRpc.enable()
    }


    // Prevent display from sleeping
    const id = powerSaveBlocker.start('prevent-display-sleep')
    console.log('Prevent sleep state:' + powerSaveBlocker.isStarted(id))
  }

  log(namespace = "application", ...args) {
    this._log.extend(namespace)(...args);
  }

  getStartupFlags() {
    return this._startupFlags;
  }

  resetAutoConnect() {
    this._startupFlags.autoConnect = "";
  }

  readStartupFlags(settings: any) {
    this.log(
      "application",
      __filename + "[readStartupFlags()] Program args detected:",
      process.argv
    );

    for (const arg in process.argv) {
      if (process.argv[arg].includes("--fullscreen")) {
        this.log(
          "application",
          __filename +
          "[readStartupFlags()] --fullscreen switch found. Setting fullscreen to true"
        );
        this._startupFlags.fullscreen = true;
      }

      if (process.argv[arg].includes("--auto-connect=") || settings.xhome_auto_connect_server_id) {

        let key = '';
        if (process.argv[arg].includes("--auto-connect=")) {
          key = process.argv[arg]?.substring(15);
        } else {
          key = settings.xhome_auto_connect_server_id;
        }
        this.log(
          "application",
          __filename +
          "[readStartupFlags()] --auto-connect switch found. Setting autoConnect to",
          key
        );
        this._startupFlags.autoConnect = key;
      }
    }

    this.log(
      "application",
      __filename + "[readStartupFlags()] End result of startupFlags:",
      this._startupFlags
    );
  }

  loadApplicationDefaults() {
    if (this._isProduction === true && this._isCi === false) {
      serve({ directory: "app" });
    } else if (this._isCi === true) {
      const random = Math.random() * 100;
      ElectronApp.setPath(
        "userData",
        `${ElectronApp.getPath("userData")} (${random})`
      );
      ElectronApp.setPath(
        "sessionData",
        `${ElectronApp.getPath("userData")} (${random})`
      );
      this._store.delete("user");
      this._store.delete("auth");

      serve({ directory: "app" });
    } else {
      ElectronApp.setPath(
        "userData",
        `${ElectronApp.getPath("userData")} (development)`
      );
    }

    ElectronApp.whenReady()
      .then(() => {
        this.log(
          "electron",
          __filename +
          "[loadApplicationDefaults()] Electron has been fully loaded. Ready to open windows"
        );

        let warned = false;
        initializeCredentialStorage(() => {
          if (warned) return;
          warned = true;
          void dialog.showMessageBox({
            type: "warning",
            title: "Xbox credential storage",
            message: "XStreaming could not use secure credential storage.",
            detail: "New Xbox credentials will only be kept for this session. To try saving again, unlock or enable your system keyring and restart XStreaming.",
          }).catch(() => {});
        });
        this._authentication = new Authentication(this);
        this._msalAuthentication = new MsalAuthentication(this);
        this._ipc.startUp();
        this.openMainWindow();
        this._authentication.startWebviewHooks();
      })
      .catch((error) => {
        this.log(
          "electron",
          __filename +
          "[loadApplicationDefaults()] Electron has failed to load:",
          error
        );
      });

    ElectronApp.on("window-all-closed", () => {
      if (this._isMac === true) {
        this.log(
          "electron",
          __filename +
          "[loadApplicationDefaults()] Electron detected that all windows are closed. Running in background..."
        );
      } else {
        this.log(
          "electron",
          __filename +
          "[loadApplicationDefaults()] Electron detected that all windows are closed. Quitting app..."
        );
        ElectronApp.quit();
      }
    });

    ElectronApp.on("activate", () => {
      this._mainWindow !== undefined
        ? this._mainWindow.show()
        : this.openMainWindow();
    });
    ElectronApp.on("before-quit", () => {
      this._isQuitting = true;
      this._discordRpc && this._discordRpc.destroy();
    });
  }

  _webApi: xboxWebApi;
  _xHomeApi: xCloudApi;
  _xCloudApi: xCloudApi;
  _xboxWorker: xboxWorker;

  authenticationCompleted(streamingTokens, webToken) {
    this.log(
      "electron",
      __filename + "[authenticationCompleted()] authenticationCompleted called"
    );

    this.streamingTokens = streamingTokens
    this.webToken = webToken

    this._webApi = new xboxWebApi({
      userToken: webToken.data.Token,
      uhs: webToken.data.DisplayClaims.xui[0].uhs,
    });

    this._authentication._isAuthenticating = true;
    this._authentication._isAuthenticated = false;
    this._authentication._authenticationStatus = "Fetching user info...";
    this._authentication._authenticationError = null;

    this._msalAuthentication._isAuthenticating = true;
    this._msalAuthentication._isAuthenticated = false;
    this._msalAuthentication._authenticationStatus = "Fetching user info...";
    this._msalAuthentication._authenticationError = null;

    this._webApi
      .getProvider("profile")
      .get(
        "/users/me/profile/settings?settings=GameDisplayName,GameDisplayPicRaw,Gamerscore,Gamertag"
      )
      .then((result) => {
        if (result.profileUsers.length > 0) {
          for (const setting in result.profileUsers[0].settings) {
            if (result.profileUsers[0].settings[setting].id === "Gamertag") {
              this._store.set(
                "user.gamertag",
                result.profileUsers[0].settings[setting].value
              );
            } else if (
              result.profileUsers[0].settings[setting].id ===
              "GameDisplayPicRaw"
            ) {
              this._store.set(
                "user.gamerpic",
                result.profileUsers[0].settings[setting].value
              );
            } else if (
              result.profileUsers[0].settings[setting].id === "Gamerscore"
            ) {
              this._store.set(
                "user.gamerscore",
                result.profileUsers[0].settings[setting].value
              );
            }
          }
        }
      })
      .catch(() => {
        this.log(
          "electron",
          __filename +
          "[authenticationCompleted()] Failed to retrieve user profile."
        );
      })
      .finally(() => {
        this._authentication._isAuthenticating = false;
        this._authentication._isAuthenticated = true;
        this._authentication._authenticationStatus = "";

        this._msalAuthentication._isAuthenticating = false;
        this._msalAuthentication._isAuthenticated = true;
        this._msalAuthentication._authenticationStatus = "";

        // Run workers even if the optional profile request failed.
        this._xboxWorker = new xboxWorker(this);
        this._ipc.onUserLoaded();
        this._discordRpc.setIdle();
      });
  }

  private logVideoFailure(detail: string) {
    const log = join(ElectronApp.getPath('userData'), 'video-errors.log')
    appendFile(log, new Date().toISOString() + ' ' + detail.replace(/[\r\n]/g, ' ') + '\n', () => {})
  }

  openMainWindow() {
    this.log(
      "electron",
      __filename + "[openMainWindow()] Creating new main window"
    );

    const settings: any = this._store.get('settings', defaultSettings)
    console.log('application.ts settings:', settings)

    const windowOptions: any = {
      title: "XStreaming",
      backgroundColor: "rgb(26, 27, 30)",
    };

    if (settings.fullscreen) {
      windowOptions.fullscreen = true;
    }

    this._mainWindow = createWindow("main", {
      width: 1280,
      height: 800,
      ...windowOptions,
    });

    this._mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') {
        const isFullScreen = this._mainWindow.isFullScreen();

        if (input.key === 'F11' || (input.alt && input.key === 'Enter')) {
          this._mainWindow.setFullScreen(!isFullScreen);
          event.preventDefault();
        }

        if (input.key === 'Escape' && isFullScreen) {
          this._mainWindow.setFullScreen(false);
          event.preventDefault();
        }
      }
    });

    // this._mainWindow.openDevTools();

    if (settings.background_keepalive) {
      this._mainWindow.webContents.setBackgroundThrottling(false);
    }

    this._mainWindow.on("show", () => {
      this.log(
        "electron",
        __filename + "[openMainWindow()] Showing Main window."
      );
    });

    this._mainWindow.on("close", (event) => {
      if (this._isMac === true && this._isQuitting === false) {
        event.preventDefault();
        this.log(
          "electron",
          __filename + "[openMainWindow()] Main windows has been hidden"
        );
        this._mainWindow.hide();
      } else {
        this.log(
          "electron",
          __filename + "[openMainWindow()] Main windows has been closed"
        );
        this._mainWindow = undefined;
      }
    });


    const locale = settings.locale || 'en'

    // Never reload the previous streaming URL after a renderer crash. A new
    // connection must be initiated by the player, with the old session closed.
    const win = this._mainWindow as BrowserWindow
    let lastRecovery = 0
    win.webContents.on('render-process-gone', (_, details) => {
      if (this._isQuitting || win.isDestroyed() || details.reason === 'clean-exit') return
      this.logVideoFailure(`renderer ${details.reason} exit=${details.exitCode}`)
      const channel = this._ipc._channels.streaming
      for (const sessionId of Object.keys(channel._streamManager._sessions)) {
        channel.stopStream({ sessionId }).catch(() => this.logVideoFailure('session cleanup failed'))
      }
      if (Date.now() - lastRecovery < 30000) return
      lastRecovery = Date.now()
      this._startupFlags.autoConnect = ''
      const base = this._isProduction && !this._isCi ? 'app://.' : 'http://localhost:' + (process.argv[2] || 3000)
      win.loadURL(`${base}/${locale}/home`).catch(() => this.logVideoFailure('home reload failed'))
    })

    if (this._isProduction === true && this._isCi === false) {
      this._mainWindow.loadURL(`app://./${locale}/home`);
    } else {
      const port = process.argv[2] || 3000;
      this._mainWindow.loadURL(`http://localhost:${port}/${locale}/home`);

      // if(this._isCi !== true){
      //     this._mainWindow.webContents.openDevTools()
      //     this.openGPUWindow()
      // }
    }
  }

  _gpuWindow;

  openGPUWindow() {
    this._gpuWindow = new BrowserWindow({
      width: 800,
      height: 600,
    });

    // Load chrome://gpu
    this._gpuWindow.loadURL("chrome://gpu");

    // Open DevTools
    this._gpuWindow.webContents.openDevTools();
  }

  quit() {
    ElectronApp.quit();
  }

  restart() {
    this.quit();
    ElectronApp.relaunch();
  }
}

new Application();
