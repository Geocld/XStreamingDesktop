import IpcBase from "./base";
import { session } from "electron";
import { clearStreamToken } from '../helpers/streamTokenStore';
import { clearWebToken } from '../helpers/webTokenStore';
import { clearSavedCredentials } from '../helpers/credentialStorage';
import { defaultSettings } from "../../renderer/context/userContext.defaults";
import { NativeGamepadService } from "../gamepad/nativeGamepadService";

export default class IpcApp extends IpcBase {
  // _streamingSessions:any = {}

  loadCachedUser() {
    return new Promise((resolve) => {
      const user = this.getUserState();

      resolve(user);
    });
  }

  getSettings() {
    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );
    return settings;
  }

  getUserState() {
    const gamertag = this._application._store.get("user.gamertag");
    const gamerpic = this._application._store.get("user.gamerpic");
    const gamerscore = this._application._store.get("user.gamerscore");

    const settings = this.getSettings();
    const authentication = settings.use_msal ? this._application._msalAuthentication : this._application._authentication;

    return {
      signedIn: gamertag ? true : false,
      type: "user",
      gamertag: gamertag ? gamertag : "",
      gamerpic: gamerpic ? gamerpic : "",
      gamerscore: gamerscore ? gamerscore : "",
      level: authentication._appLevel,
    };
  }

  getAuthState() {
    return new Promise((resolve) => {
      const settings = this.getSettings();
      const authentication = settings.use_msal ? this._application._msalAuthentication : this._application._authentication;
      resolve({
        isAuthenticating: authentication._isAuthenticating,
        isAuthenticated: authentication._isAuthenticated,
        authenticationStatus: authentication._authenticationStatus,
        authenticationError: authentication._authenticationError,
        user: this.getUserState(),
      });
    });
  }

  getAppLevel() {
    return new Promise((resolve) => {
      const settings = this.getSettings();
      const authentication = settings.use_msal ? this._application._msalAuthentication : this._application._authentication;
      resolve(authentication._appLevel);
    });
  }

  checkAuthentication() {
    return new Promise((resolve) => {
      const settings = this.getSettings();
      const authentication = settings.use_msal ? this._application._msalAuthentication : this._application._authentication;
      resolve(authentication.checkAuthentication());
    });
  }

  login() {
    return new Promise<boolean>(resolve => {
      this._application._authentication.startAuthflow();
      resolve(true);
    });
  }

  msalLogin() {
    return this._application._msalAuthentication.getMsalDeviceCode().then(data => {
      this._application._msalAuthentication.doPollForDeviceCodeAuth(data.device_code)
      return data
    })
  }

  quit() {
    return new Promise<boolean>(resolve => {
      resolve(true);
      setTimeout(() => {
        this._application.quit();
      }, 100);
    });
  }

  restart() {
    return new Promise<boolean>(resolve => {
      resolve(true);
      setTimeout(() => {
        this._application.restart();
      }, 100);
    });
  }

  clearData() {
    return new Promise<boolean>((resolve, reject) => {
      session.defaultSession
        .clearStorageData()
        .then(() => {
          clearSavedCredentials();
          this._application._authentication._tokenStore.reset();
          this._application._msalAuthentication._tokenStore.reset();
          this._application._store.delete("user");
          this._application._store.delete("auth");

          this._application.log(
            "authentication",
            __filename +
              "[startIpcEvents()] Received restart request. Restarting application..."
          );
          this._application.restart();
          resolve(true);
        })
        .catch((error) => {
          this._application.log(
            "authentication",
            __filename +
              "[startIpcEvents()] Error: Failed to clear local storage!"
          );
          reject(error);
        });
    });
  }

  clearUserData() {
    return new Promise<boolean>((resolve, reject) => {
      session.defaultSession
        .clearStorageData()
        .then(() => {
          clearStreamToken();
          clearWebToken();
          resolve(true);
        })
        .catch((error) => {
          reject(error);
        });
    });
  }

  getOnlineFriends() {
    return new Promise((resolve) => {
      if (this._application._xboxWorker === undefined) {
        // Worker is not loaded yet..
        resolve([]);
      } else {
        resolve(this._application._xboxWorker._onlineFriends);
      }
    });
  }

  onUiShown() {
    return new Promise((resolve) => {
      resolve({});
    });
  }

  isFullscreen() {
    return new Promise((resolve) => {
      const isFullScreen = this._application._mainWindow.isFullScreen();
      resolve(isFullScreen)
    }); 
  }

  toggleFullscreen() {
    return new Promise((resolve) => {
      const isFullScreen = this._application._mainWindow.isFullScreen();
      this._application._mainWindow.setFullScreen(!isFullScreen);
      resolve({})
    });
  }

  enterFullscreen() {
    return new Promise((resolve) => {
      this._application._mainWindow.setFullScreen(true);
      resolve({})
    });
  }

  exitFullscreen() {
    return new Promise((resolve) => {
      this._application._mainWindow.setFullScreen(false);
      resolve({})
    });
  }

  getStartupFlags() {
    return new Promise((resolve) => {
      resolve(this._application.getStartupFlags());
    });
  }

  resetAutoConnect() {
    return new Promise((resolve) => {
      this._application.resetAutoConnect();
      resolve({});
    });
  }

  async startNativeGamepadTestSession() {
    return NativeGamepadService.start();
  }

  async stopNativeGamepadTestSession() {
    return NativeGamepadService.stop();
  }

  async getNativeGamepadTestSnapshot() {
    return NativeGamepadService.getSnapshot();
  }

  async triggerNativeGamepadTestRumble(data: {
    deviceId?: unknown;
    low?: unknown;
    high?: unknown;
    durationMs?: unknown;
    suppressTransientErrors?: unknown;
  }) {
    return NativeGamepadService.rumble(data || {});
  }

  async triggerNativeGamepadTestTriggerRumble(data: {
    deviceId?: unknown;
    left?: unknown;
    right?: unknown;
    durationMs?: unknown;
    suppressTransientErrors?: unknown;
  }) {
    return NativeGamepadService.rumbleTriggers(data || {});
  }
}
