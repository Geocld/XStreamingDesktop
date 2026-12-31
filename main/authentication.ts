import { session, dialog } from "electron";
import { createWindow } from "./helpers";
import Application from "./application";
import { Xal, TokenStore } from "./xal";
import AuthTokenStore from "./helpers/tokenstore";
import StreamingToken from './xal/lib/tokens/streamingtoken';
import {
  getStreamToken,
  saveStreamToken,
  clearStreamToken,
  isStreamTokenValid,
} from './helpers/streamTokenStore';
import {
  getWebToken,
  saveWebToken,
  clearWebToken,
  isWebTokenValid,
} from './helpers/webTokenStore';
import { defaultSettings } from "../renderer/context/userContext.defaults";

export default class Authentication {
  _application: Application;

  _tokenStore: AuthTokenStore;
  _xal: Xal;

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
    this._xal = new Xal(this._tokenStore);
  }

  checkAuthentication() {
    this._isAuthenticating = true;
    this._isAuthenticated = false;
    this._authenticationStatus = "Checking login status...";
    this._authenticationError = null;

    this._application.log(
      "authenticationV2",
      "[checkAuthentication()] Starting token check..."
    );
    if (this._tokenStore.hasValidAuthTokens()) {
      this._application.log(
        "authenticationV2",
        "[checkAuthentication()] Tokens are valid."
      );
      this.startSilentFlow();

      return true;
    } else {
      if (this._tokenStore.getUserToken() !== undefined) {
        // We have a user token, lets try to refresh it.
        this._application.log(
          "authenticationV2",
          "[checkAuthentication()] Tokens are expired but we have a user token. Lets try to refresh the tokens."
        );
        this.startSilentFlow();

        return true;
      } else {
        this._application.log(
          "authenticationV2",
          "[checkAuthentication()] No tokens are present."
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
      "[startSilentFlow()] Starting silent flow..."
    );
    this._isAuthenticating = true;
    this._authenticationError = null;
    void this.runSilentFlow();
  }

  private async runSilentFlow() {
    try {
      const streamToken = getStreamToken();
      const webToken = getWebToken();
      const xHomeToken = streamToken?.xHomeToken;
      const xCloudToken = streamToken?.xCloudToken;
      const validStreamToken =
        (xHomeToken && isStreamTokenValid(xHomeToken)) ||
        (xCloudToken && isStreamTokenValid(xCloudToken));

      if (validStreamToken && isWebTokenValid(webToken)) {
        this._authenticationStatus = "Using saved login credentials...";
        this._appLevel = xCloudToken ? 2 : 1;
        this._authenticationStatus = "Completing login...";
        this._application.authenticationCompleted(
          {
            xHomeToken: xHomeToken
              ? new StreamingToken(xHomeToken.data)
              : xHomeToken,
            xCloudToken: xCloudToken
              ? new StreamingToken(xCloudToken.data)
              : xCloudToken,
          },
          webToken,
        );
        return;
      }

      const shouldRefreshTokens =
        !this._tokenStore.getSisuToken() ||
        Date.now() - this._tokenStore.getTokenUpdateTime() >=
          23 * 60 * 60 * 1000;

      if (shouldRefreshTokens) {
        this._authenticationStatus = "Refreshing login credentials...";
        await this._xal.refreshTokens(this._tokenStore);
      }

      this._authenticationStatus = "Getting streaming credentials...";
      const streamingTokens = await this.getStreamingToken(this._tokenStore);
      this._appLevel = streamingTokens.xCloudToken ? 2 : 1;

      this._authenticationStatus = "Getting web credentials...";
      const freshWebToken = await this._xal.getWebToken(this._tokenStore);
      saveStreamToken(streamingTokens);
      saveWebToken(freshWebToken);
      this._authenticationStatus = "Completing login...";
      this._application.authenticationCompleted(streamingTokens, freshWebToken);
    } catch (error) {
      this.failAuthentication(error);
      void dialog.showMessageBox({
        message:
          "Xbox authentication did not complete. Please sign in again.",
        type: "error",
      });
    }
  }

  failAuthentication(_error) {
    this._application.log(
      "authenticationV2",
      "[authenticationFailed()] Authentication failed.",
    );
    clearStreamToken();
    clearWebToken();
    this._tokenStore.clear();
    this._isAuthenticating = false;
    this._isAuthenticated = false;
    this._authenticationStatus = "";
    this._authenticationError = "Xbox authentication did not complete.";
  }

  startAuthflow() {
    this._application.log(
      "authenticationV2",
      "[startAuthflow()] Starting authentication flow"
    );
    this._isAuthenticating = true;
    this._isAuthenticated = false;
    this._authenticationStatus = "Waiting for authorization...";
    this._authenticationError = null;

    this._xal
      .getRedirectUri()
      .then((redirect) => {
        this.openAuthWindow(redirect.sisuAuth.MsaOauthRedirect);

        this._authCallback = (redirectUri) => {
          this._isAuthenticating = true;
          this._authenticationStatus = "Completing login...";
          this._application.log(
            "authenticationV2",
            "[startAuthFlow()] Got OAuth redirect."
          );
          this._xal
            .authenticateUser(this._tokenStore, redirect, redirectUri)
            .then((result) => {
              if (!result) {
                throw new Error("Authorization was not completed successfully");
              }

              this._application.log(
                "authenticationV2",
                "[startAuthFlow()] Authenticated user."
              );

              this.startSilentFlow();
            })
            .catch((err) => {
              this._application.log(
                "authenticationV2",
                "[startAuthFlow()] Error authenticating user."
              );
              this.failAuthentication(err);
              dialog.showErrorBox(
                "Error",
                "Xbox authentication did not complete."
              );
            });
        };
      })
      .catch((err) => {
        this._application.log(
          "authenticationV2",
          "[startAuthFlow()] Error getting redirect URI."
        );
        this.failAuthentication(err);
        dialog.showErrorBox(
          "Error",
          "Could not start Xbox authentication."
        );
      });
  }

  startWebviewHooks() {
    this._application.log(
      "authenticationV2",
      "[startWebviewHooks()] Starting webview hooks"
    );

    session.defaultSession.webRequest.onHeadersReceived(
      {
        urls: [
          "https://login.live.com/oauth20_authorize.srf?*",
          "https://login.live.com/ppsecure/post.srf?*",
        ],
      },
      (details, callback) => {
        if (
          details.responseHeaders.Location !== undefined &&
          details.responseHeaders.Location[0].includes(
            this._xal._app.RedirectUri
          )
        ) {
          this._application.log(
            "authenticationV2",
            "[startWebviewHooks()] Got OAuth redirect."
          );
          this._authWindow.close();

          if (this._authCallback !== undefined) {
            this._authCallback(details.responseHeaders.Location[0]);
          } else {
            this._application.log(
              "authenticationV2",
              "[startWebviewHooks()] Authentication callback is not defined."
            );
            this.failAuthentication(
              new Error("Authentication Callback is not defined"),
            );
            dialog.showErrorBox(
              "Error",
              "Authentication callback is not defined."
            );
          }

          callback({ cancel: true });
        } else {
          callback(details);
        }
      }
    );
  }

  openAuthWindow(url) {
    const authWindow = createWindow("auth", {
      width: 500,
      height: 600,
      title: "Authentication",
    });

    authWindow.loadURL(url);
    this._authWindow = authWindow;

    this._authWindow.on("close", () => {
      this._application.log(
        "authenticationV2",
        "[openAuthWindow()] Closed auth window"
      );
      // @TODO: What to do?
    });
  }

  async getStreamingToken(tokenStore: TokenStore) {
    const sisuToken = tokenStore.getSisuToken();
    if (sisuToken === undefined)
      throw new Error("Sisu token is missing. Please authenticate first");

    const xstsToken = await this._xal.doXstsAuthorization(
      sisuToken,
      "http://gssv.xboxlive.com/"
    );

    if (
      this._xal._xhomeToken === undefined ||
      this._xal._xhomeToken.getSecondsValid() <= 60
    ) {
      this._xal._xhomeToken = await this._xal.getStreamToken(
        xstsToken,
        "xhome"
      );
    }
    
    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );

    console.log('settings.force_region_ip:', settings.force_region_ip)
    if (
      !this._xal._xcloudToken ||
      this._xal._xcloudToken.getSecondsValid() <= 60
    ) {
      try {
        this._xal._xcloudToken = await this._xal.getStreamToken(
          xstsToken,
          "xgpuweb",
          settings.force_region_ip
        );
      } catch {
        this._application.log(
          "authenticationV2",
          "[getStreamingToken()] Cloud token request failed; trying fallback."
        );
        try {
          this._xal._xcloudToken = await this._xal.getStreamToken(
            xstsToken,
            "xgpuwebf2p",
            settings.force_region_ip
          );
        } catch {
          this._application.log(
            "authenticationV2",
            "[getStreamingToken()] Cloud fallback token request failed."
          );
          this._xal._xcloudToken = null;
        }
      }
    }

    return {
      xHomeToken: this._xal._xhomeToken,
      xCloudToken: this._xal._xcloudToken,
    };
  }
}
