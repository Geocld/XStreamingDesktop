import { dialog } from "electron";
import Application from "./application";
import { Msal } from "./xal";
import AuthTokenStore from "./helpers/tokenstore";
import { defaultSettings } from "../renderer/context/userContext.defaults";
import {
  clearStreamToken,
} from './helpers/streamTokenStore';
import {
  clearWebToken,
} from './helpers/webTokenStore';

export default class Authentication {
  _application: Application;

  _tokenStore: AuthTokenStore;
  _msal: Msal;

  _authWindow;
  _authCallback;

  _isAuthenticating: boolean = false;
  _isAuthenticated: boolean = false;
  _authenticationStatus: string = "";
  _authenticationError: string = null;
  _appLevel: number = 0;

  constructor(application: Application) {
    this._application = application;
    this._tokenStore = new AuthTokenStore();
    this._tokenStore.load();
    this._msal = new Msal(this._tokenStore);
  }

  checkAuthentication() {
    this._isAuthenticated = false;
    this._authenticationStatus = "Checking login status...";
    this._authenticationError = null;
    this._application.log(
      "authenticationV2",
      "[checkAuthentication()] Starting token check...",
    );
    if (this._tokenStore.hasValidAuthTokens()) {
      // Deprecate xal token.
      if (
        this._tokenStore.getUserToken() !== undefined &&
        this._tokenStore.getUserToken().data.scope != "XboxLive.signin"
      ) {
        this._application.log(
          "authenticationV2",
          "[checkAuthentication()] Deprecating old XAL token scope. Starting auth flow to get new tokens.",
        );
        this._isAuthenticating = false;
        this._authenticationStatus = "";
        return false;
      }

      this._application.log(
        "authenticationV2",
        "[checkAuthentication()] Tokens are valid:",
        this._tokenStore.getUserToken(),
      );
      this.startSilentFlow();

      return true;
    } else {
      if (this._tokenStore.getUserToken() !== undefined) {
        // We have a user token, lets try to refresh it.
        this._application.log(
          "authenticationV2",
          "[checkAuthentication()] Tokens are expired but we have a user token. Lets try to refresh the tokens.",
        );
        this.startSilentFlow();

        return true;
      } else {
        this._application.log(
          "authenticationV2",
          "[checkAuthentication()] No tokens are present.",
        );
        this._isAuthenticating = false;
        this._authenticationStatus = "";
        return false;
      }
    }
  }

  startSilentFlow() {
    this._application.log(
      "authenticationV2",
      "[startSilentFlow()] Starting silent flow...",
    );
    this._isAuthenticating = true;
    this._authenticationError = null;

    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );

    const forceRegionIp = settings.force_region_ip;
    if (
      forceRegionIp &&
      typeof forceRegionIp === "string" &&
      forceRegionIp.trim() !== ""
    ) {
      this._msal.setDefaultHeaders({ "X-Forwarded-For": forceRegionIp.trim() });
      this._application.log(
        "authenticationV2",
        "[startSilentFlow()] Using X-Forwarded-For:",
        forceRegionIp,
      );
    } else {
      this._msal.setDefaultHeaders({});
    }

    void this.getTokens();
  }

  async getTokens() {
    try {
      this._authenticationStatus = "Getting streaming credentials...";
      const streamingTokens = await this.getStreamingToken();
      this._application.log(
        "authenticationV2",
        "[getTokens()] Retrieved streaming tokens:",
        streamingTokens,
      );
      this._appLevel = streamingTokens.xCloudToken ? 2 : 1;

      this._authenticationStatus = "Getting web credentials...";
      const webToken = await this._msal.getWebToken();
      this._application.log(
        "authenticationV2",
        __filename + "[getTokens()] Web token received",
      );
      this._authenticationStatus = "Completing login...";
      this._application.authenticationCompleted(streamingTokens, webToken);
    } catch (error) {
      this.failAuthentication(error);
      void dialog.showMessageBox({
        message:
          "Login failed, please login again: " +
          (error?.message || JSON.stringify(error)),
        type: "error",
      });
    }
  }

  getMsalDeviceCode() {
    this._application.log(
      "authenticationV2",
      "[getMsalDeviceCode()] Starting get device code",
    );
    this._isAuthenticating = true;
    this._isAuthenticated = false;
    this._authenticationStatus = "Getting authorization code...";
    this._authenticationError = null;

    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );

    const forceRegionIp = settings.force_region_ip;
    if (
      forceRegionIp &&
      typeof forceRegionIp === "string" &&
      forceRegionIp.trim() !== ""
    ) {
      this._msal.setDefaultHeaders({ "X-Forwarded-For": forceRegionIp.trim() });
      this._application.log(
        "authenticationV2",
        "[getMsalDeviceCode()] Using X-Forwarded-For:",
        forceRegionIp,
      );
    } else {
      this._msal.setDefaultHeaders({});
    }

    return this._msal.doDeviceCodeAuth().catch((error) => {
      this.failAuthentication(error);
      throw error;
    });
  }

  doPollForDeviceCodeAuth(deviceCode) {
    this._isAuthenticating = true;
    this._authenticationStatus = "Waiting for authorization...";
    this._authenticationError = null;

    this._msal
      .doPollForDeviceCodeAuth(deviceCode)
      .then((token) => {
        this._application.log(
          "authenticationV2",
          "[doPollForDeviceCodeAuth()] Devicecode authentication successful:",
          token,
        );

        this._authenticationStatus = "Completing login...";
        void this.getTokens();
      })
      .catch((error) => {
        this._application.log(
          "authenticationV2",
          "[doPollForDeviceCodeAuth()] Error during devicecode polling auth:",
          error,
        );
        this.failAuthentication(error);
        dialog.showErrorBox(
          "Error",
          "Failed to perform MSAL authentixation: " + JSON.stringify(error),
        );
      });
  }

  failAuthentication(error) {
    this._application.log(
      "authenticationV2",
      "[authenticationFailed()] Authentication failed:",
      error,
    );
    clearStreamToken();
    clearWebToken();
    this._tokenStore.clear();
    this._tokenStore.removeAll();
    this._isAuthenticating = false;
    this._isAuthenticated = false;
    this._authenticationStatus = "";
    this._authenticationError = error?.message || String(error);
  }

  startAuthflow() {
    this._application.log(
      "authenticationV2",
      "[startAuthflow()] Starting authentication flow",
    );

    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );

    const forceRegionIp = settings.force_region_ip;
    if (
      forceRegionIp &&
      typeof forceRegionIp === "string" &&
      forceRegionIp.trim() !== ""
    ) {
      this._msal.setDefaultHeaders({ "X-Forwarded-For": forceRegionIp.trim() });
      this._application.log(
        "authenticationV2",
        "[startSilentFlow()] Using X-Forwarded-For:",
        forceRegionIp,
      );
    } else {
      this._msal.setDefaultHeaders({});
    }

    this._msal
      .doDeviceCodeAuth()
      .then((data) => {
        this._application.log(
          "authenticationV2",
          "[startAuthflow()] Starting devicecode auth:",
          data,
        );

        dialog.showMessageBox({
          message: data.message + " Click OK to continue after entering code.",
          type: "info",
        });

        this._isAuthenticating = true;

        this._msal
          .doPollForDeviceCodeAuth(data.device_code)
          .then((token) => {
            console.log('doPollForDeviceCodeAuth success22222', token)
            this._application.log(
              "authenticationV2",
              "[startAuthflow()] Devicecode authentication successful:",
              token,
            );

            this.getTokens();
          })
          .catch((error) => {
            this._application.log(
              "authenticationV2",
              "[startAuthflow()] Error during devicecode polling auth:",
              error,
            );
            clearStreamToken();
            clearWebToken();
            this._tokenStore.clear();
            this._tokenStore.removeAll();
            dialog.showErrorBox(
              "Error",
              "Failed to perform MSAL authentixation: " + JSON.stringify(error),
            );

            this._isAuthenticating = false;
          });
      })
      .catch((error) => {
        this._application.log(
          "authenticationV2",
          "[startAuthflow()] Error during devicecode auth:",
          error,
        );
        clearStreamToken();
        clearWebToken();
        this._tokenStore.clear();
        this._tokenStore.removeAll();
        dialog.showErrorBox(
          "Error",
          "errorAuthentificationUser" +
            " " +
            JSON.stringify(error),
        );
      });
  }

  async getStreamingToken() {
    const userToken = this._tokenStore.getUserToken();
    if (userToken === undefined)
      throw new Error("sisuTokenIsMissing");

    this._application.log(
      "authenticationV2",
      "[getStreamingToken()] Found local token:",
      userToken,
    );

    const streamingTokens = await this._msal.getStreamingTokens();
    this._application.log(
      "authenticationV2",
      "[getStreamingToken()] Retrieved streaming tokens:",
      streamingTokens,
    );

    return {
      xHomeToken: streamingTokens.xHomeToken,
      xCloudToken: streamingTokens.xCloudToken,
    };
    // return { xHomeToken: streamingTokens.xHomeToken, xCloudToken: undefined }
  }
}
