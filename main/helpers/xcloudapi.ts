import { networkInterfaces } from "node:os";
import { isIPv4 } from "node:net";
import https from "https";
import Application from "../application";
import { Address6 } from "ip-address";
import axios from 'axios';
import { defaultSettings } from "../../renderer/context/userContext.defaults";
import { saveStreamToken } from "./streamTokenStore";

export interface playResult {
  sessionPath: string;
  sessionId?: string;
  state?: string;
}

export interface exchangeResult {
  exchangeResponse: string;
  errorDetails: {
    code: any;
    message: any;
  };
}

export default class xCloudApi {
  static _refreshStreamingTokenPromise: Promise<void> | null = null;

  _application;

  _host: string;
  _token: string;
  _type: "home" | "cloud";

  _sessionPath: string;

  _exchangeCounter = 0;
  _exchangeUrl = "";
  _currentGame = "";
  isStoped = false;

  constructor(
    application: Application,
    host: string,
    token: string,
    type: "home" | "cloud" = "home"
  ) {
    this._application = application;
    this._host = host;
    this._token = token;
    this._type = type;
  }

  getStreamingToken() {
    const streamingTokens = this._application?.streamingTokens;
    if (!streamingTokens) {
      return null;
    }

    return this._type === "home"
      ? streamingTokens.xHomeToken
      : streamingTokens.xCloudToken;
  }

  applyStreamingToken(streamingToken) {
    if (!streamingToken?.data?.gsToken) {
      throw new Error("Streaming token is missing gsToken");
    }

    this._token = streamingToken.data.gsToken;

    const defaultRegion = streamingToken.getDefaultRegion?.();
    if (defaultRegion?.baseUri) {
      this._host = defaultRegion.baseUri.substring(8);
    }
  }

  syncTokenFromApplication() {
    const streamingToken = this.getStreamingToken();
    if (streamingToken?.data?.gsToken) {
      this.applyStreamingToken(streamingToken);
    }
  }

  isAuthError(error) {
    return error?.status === 401 || error?.status === 403;
  }

  refreshStreamingToken() {
    if (xCloudApi._refreshStreamingTokenPromise) {
      return xCloudApi._refreshStreamingTokenPromise;
    }

    xCloudApi._refreshStreamingTokenPromise = (async () => {
      const settings: any = this._application._store.get(
        "settings",
        defaultSettings
      );

      let streamingTokens;
      if (settings.use_msal) {
        this._application._msalAuthentication._tokenStore.load();
        streamingTokens =
          await this._application._msalAuthentication.getStreamingToken();
      } else {
        this._application._authentication._tokenStore.load();
        streamingTokens =
          await this._application._authentication.getStreamingToken(
            this._application._authentication._tokenStore
          );
      }

      if (!streamingTokens) {
        throw new Error("Failed to refresh streaming tokens");
      }

      this._application.streamingTokens = streamingTokens;
      saveStreamToken(streamingTokens);
    })().finally(() => {
      xCloudApi._refreshStreamingTokenPromise = null;
    });

    return xCloudApi._refreshStreamingTokenPromise.then(() => {
      this.syncTokenFromApplication();
    });
  }

  requestWithAuthRetry(request) {
    this.syncTokenFromApplication();

    return request().catch(async (error) => {
      if (!this.isAuthError(error)) {
        throw error;
      }

      this._application.log(
        "xCloudApi",
        `[requestWithAuthRetry] auth failed for ${this._type}, refreshing token`
      );

      await this.refreshStreamingToken();
      return request();
    });
  }

  get(url: string, method = "GET") {
    return this.requestWithAuthRetry(() => new Promise((resolve, reject) => {
      let responseData = "";

      const req = https.request(
        {
          host: this._host,
          path: url,
          method: method,
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + this._token,
          },
        },
        (response: any) => {
          response.on("data", (data: any) => {
            responseData += data;
          });

          response.on("end", () => {
            if (response.statusCode >= 200 && response.statusCode <= 299) {
              this._application.log(
                "xCloudApi",
                "host:" +
                  this._host +
                  " get(" +
                  url +
                  ", " +
                  method +
                  ") resolve:",
                response.statusCode
              );
              let returnData = responseData;
              try {
                returnData = JSON.parse(responseData);
              // eslint-disable-next-line @typescript-eslint/no-unused-vars
              } catch (error) {
                // Data is not JSON..
              }

              if (response.statusCode === 204) {
                // We have to retry..
                setTimeout(() => {
                  this.get(url, method)
                    .then((result) => {
                      resolve(result);
                    })
                    .catch((error) => {
                      reject(error);
                    });
                }, 750);
              } else {
                resolve(returnData);
              }
            } else {
              this._application.log(
                "xCloudApi",
                "get(" + url + ") reject:",
                response.statusCode
              );
              reject({
                url: url,
                status: response.statusCode,
                body: responseData,
              });
            }
          });
        }
      );

      req.on("error", (error) => {
        reject(error);
      });
      req.end();
    }));
  }

  post(url: string, postData = {}, headers = {}) {
    return this.requestWithAuthRetry(() => new Promise((resolve, reject) => {
      let responseData = "";
      const mergedHeaders = Object.assign(
        {},
        {
          "Content-Type": "application/json",
          Authorization: "Bearer " + this._token,
        },
        headers
      );

      const req = https.request(
        {
          host: this._host,
          path: url,
          method: "POST",
          headers: mergedHeaders,
        },
        (response: any) => {
          response.on("data", (data: any) => {
            responseData += data;
          });

          response.on("end", () => {
            if (response.statusCode >= 200 && response.statusCode <= 299) {
              this._application.log(
                "xCloudApi",
                "post(" + url + ") resolve:",
                response.statusCode,
                responseData
              );

              let returnData = responseData;
              try {
                returnData = JSON.parse(responseData);
              // eslint-disable-next-line @typescript-eslint/no-unused-vars
              } catch (error) {
                // Data is not JSON..
              }

              resolve(returnData);
            } else {
              this._application.log(
                "xCloudApi",
                "post(" + url + ") reject:",
                response.statusCode
              );
              reject({
                url: url,
                status: response.statusCode,
                body: responseData,
              });
            }
          });
        }
      );

      req.on("error", (error) => {
        reject(error);
      });

      req.write(JSON.stringify(postData));

      req.end();
    }));
  }

  getWaitingTimes(titleId) {
    return this.get("/v1/waittime/" + titleId);
  }

  getTitles() {
    return this.get("/v2/titles");
  }

  getRecentTitles() {
    return this.get("/v2/titles/mru?mr=25");
  }

  stopStream(sessionId) {
    this.isStoped = true;
    return this.get("/v5/sessions/" + this._type + "/" + sessionId, "DELETE");
  }

  // Match the Android client's TV device profile for the experimental mode.
  // Device display capabilities and the 2560x1440 video request are separate.
  private streamDevice(resolution: number) {
    const qhd = resolution === 1440;
    let osName = 'android';

    if (resolution === 1080) {
      osName = 'windows';
    } else if (qhd || resolution === 1081) { // TV profile
      osName = "tizen";
    }

    const deviceInfo = JSON.stringify({
      appInfo: {
        env: {
          clientAppId: "www.xbox.com",
          clientAppType: "browser",
          clientAppVersion: qhd ? "29.9.35" : "26.1.97",
          clientSdkVersion: qhd ? "10.6.8" : "10.3.7",
          httpEnvironment: "prod",
          sdkInstallId: "",
        },
      },
      dev: {
        hw: {
          make: "Microsoft",
          model: "unknown",
          sdktype: "web",
          platformType: qhd ? "desktop" : undefined,
        },
        os: {
          name: osName,
          ver: "22631.2715",
          platform: "desktop",
        },
        displayInfo: {
          dimensions: {
            widthInPixels: qhd ? 4096 : 1920,
            heightInPixels: qhd ? 2160 : 1080,
          },
          pixelDensity: {
            dpiX: 1,
            dpiY: 1,
          },
        },
        browser: {
          browserName: qhd ? "edge" : "chrome",
          browserVersion: qhd ? "140.0.3485.66" : "130.0",
        },
      },
    });
    return { osName, deviceInfo };
  }

  startStream(target: string) {
    this.isStoped = false;
    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );
    const { osName, deviceInfo } = this.streamDevice(Number(settings.resolution));

    const postData = {
      titleId: this._type === "cloud" ? target : "",
      systemUpdateGroup: "",
      clientSessionId: "",
      settings: {
        nanoVersion: "V3;WebrtcTransport.dll",
        enableTextToSpeech: false,
        highContrast: 0,
        locale: settings.preferred_game_language ? settings.preferred_game_language : 'en-US',
        useIceConnection: false,
        timezoneOffsetMinutes: 120,
        sdkType: "web",
        // For xCloud streaming
        osName,
      },
      serverId: this._type === "home" ? target : "",
      fallbackRegionNames: [],
    };

    return this.post("/v5/sessions/" + this._type + "/play", postData, {
      "X-MS-Device-Info": deviceInfo,
    });
  }

  getStreamState(sessionId: string) {
    return this.get("/v5/sessions/" + this._type + "/" + sessionId + "/state");
  }

  sendSdp(sessionId: string, sdp: string) {
    return new Promise((resolve, reject) => {
      const postData = {
        messageType: "offer",
        sdp: sdp,
        configuration: {
          chatConfiguration: {
            bytesPerSample: 2,
            expectedClipDurationMs: 20,
            format: {
              codec: "opus",
              container: "webm",
            },
            numChannels: 1,
            sampleFrequencyHz: 24000,
          },
          chat: {
            minVersion: 1,
            maxVersion: 1,
          },
          control: {
            minVersion: 1,
            maxVersion: 3,
          },
          input: {
            minVersion: 1,
            maxVersion: 8,
          },
          message: {
            minVersion: 1,
            maxVersion: 1,
          },
        },
      };

      this.post(
        "/v5/sessions/" + this._type + "/" + sessionId + "/sdp",
        postData
      )
        .then(() => {
          this.get("/v5/sessions/" + this._type + "/" + sessionId + "/sdp")
            .then((sdpResult: any) => {
              if (sdpResult && sdpResult.exchangeResponse) {
                const exchangeSdp = JSON.parse(sdpResult.exchangeResponse);
                resolve(exchangeSdp);
              } else {
                const checkInterval = setInterval(() => {
                  if (this.isStoped) {
                    clearInterval(checkInterval);
                    return;
                  }
                  this.get("/v5/sessions/" + this._type + "/" + sessionId + "/sdp")
                    .then((sdpResult2: any) => {
                      if (sdpResult2 && sdpResult2.exchangeResponse) {
                        const exchangeSdp = JSON.parse(sdpResult2.exchangeResponse);
                        clearInterval(checkInterval);
                        resolve(exchangeSdp);
                      }
                    }).catch(e => {
                      clearInterval(checkInterval);
                      reject(e);
                    })
                }, 1000);
              }
              
            })
            .catch((error) => {
              reject(error);
            });
        })
        .catch((error) => {
          reject(error);
        });
    });
  }

  sendChatSdp(sessionId: string, sdp: string) {
    return new Promise((resolve, reject) => {
      const postData = {
        messageType: "offer",
        sdp: sdp,
        configuration: {
          isMediaStreamsChatRenegotiation: true,
        },
      };

      this.post(
        "/v5/sessions/" + this._type + "/" + sessionId + "/sdp",
        postData
      )
        .then(() => {
          this.get("/v5/sessions/" + this._type + "/" + sessionId + "/sdp")
            .then((sdpResult: exchangeResult) => {
              const exchangeSdp = JSON.parse(sdpResult.exchangeResponse);

              resolve(exchangeSdp);
            })
            .catch((error) => {
              reject(error);
            });
        })
        .catch((error) => {
          reject(error);
        });
    });
  }

  checkIce(sessionId: string) {
    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );
    return new Promise((resolve, reject) => {
      this.get("/v5/sessions/" + this._type + "/" + sessionId + "/ice").then(
        (iceResult: exchangeResult | string) => {
          if (iceResult === "") {
            setTimeout(() => {
              this.checkIce(sessionId)
                .then((res) => {
                  resolve(res);
                })
                .catch((error) => {
                  reject(error);
                });
            }, 1000);
          } else {
            const _iceResult = iceResult as exchangeResult;
            const exchangeIce = JSON.parse(_iceResult.exchangeResponse);
            const computedCandidates = [];

            // Find Teredo Address and extract remote ip
            for (const candidate in exchangeIce) {
              const candidateAddress =
                exchangeIce[candidate].candidate.split(" ");
              if (
                candidateAddress.length > 4 &&
                candidateAddress[4].substr(0, 4) === "2001"
              ) {
                const address = new Address6(candidateAddress[4]);
                const teredo = address.inspectTeredo();

                computedCandidates.push({
                  candidate:
                    "a=candidate:10 1 UDP 1 " +
                    teredo.client4 +
                    " 9002 typ host ",
                  messageType: "iceCandidate",
                  sdpMLineIndex: "0",
                  sdpMid: "0",
                });
                computedCandidates.push({
                  candidate:
                    "a=candidate:11 1 UDP 1 " +
                    teredo.client4 +
                    " " +
                    teredo.udpPort +
                    " typ host ",
                  messageType: "iceCandidate",
                  sdpMLineIndex: "0",
                  sdpMid: "0",
                });
              }

              computedCandidates.push(exchangeIce[candidate]);
            }

            const pattern = new RegExp(
              /^(?:a=)?candidate:(?<foundation>\d+) (?<component>\d+) (?<protocol>\w+) (?<priority>\d+) (?<ip>[^\s]+) (?<port>\d+) (?<the_rest>.*)/
            );

            const lst = [];
            for (const item of computedCandidates) {
              if (item.candidate === "a=end-of-candidates") {
                continue;
              }

              const groups = pattern.exec(item.candidate).groups;
              lst.push(groups);
            }

            // PerferIPV6
            if (settings.ipv6) {
              lst.sort((a, b) => {
                const firstIp = a.ip;
                const secondIp = b.ip;

                return !firstIp.includes(":") && secondIp.includes(":")
                  ? 1
                  : -1;
              });
            }

            // Home streaming on multi-interface Linux hosts can nominate a
            // reflexive pair that completes ICE but never receives media.
            // Give a same-subnet console first priority, retaining all fallbacks.
            let preferLan = false;
            if (process.platform === "linux" && this._type === "home" && !settings.ipv6) {
              const interfaces = Object.values(networkInterfaces()).flat().filter(
                nic => nic && !nic.internal && nic.family === "IPv4" && nic.netmask !== "0.0.0.0"
              );
              const local = lst.findIndex(({ ip, protocol, the_rest }) => {
                if (protocol.toLowerCase() !== "udp" || !/^typ host(?: |$)/.test(the_rest) || !isIPv4(ip)) return false;
                const octets = ip.split(".").map(Number);
                if (octets[0] !== 10 && !(octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
                  && !(octets[0] === 192 && octets[1] === 168)) return false;
                return interfaces.some(({ address, netmask }) => {
                  const own = address.split(".").map(Number);
                  return address !== ip && netmask.split(".").every((mask, i) =>
                    ((own[i] ^ octets[i]) & Number(mask)) === 0);
                });
              });
              preferLan = local >= 0;
              if (local > 0) lst.unshift(...lst.splice(local, 1));
            }

            const newCandidates = [];
            let foundation = 1;

            const newCandidate = (candidate) => {
              return {
                candidate: candidate,
                ...(preferLan && foundation === 1 ? { preferLan: true } : {}),
                messageType: "iceCandidate",
                sdpMLineIndex: "0",
                sdpMid: "0",
              };
            };

            lst.forEach((item) => {
              item.foundation = foundation;
              item.priority = foundation === 1 ? 2130706431 : 1;

              newCandidates.push(
                newCandidate(
                  `a=candidate:${item.foundation} 1 UDP ${item.priority} ${item.ip} ${item.port} ${item.the_rest}`
                )
              );
              ++foundation;
            });

            newCandidates.push(newCandidate("a=end-of-candidates"));

            resolve(newCandidates);
          }
        }
      );
    });
  }

  sendIce(sessionId: string, ice: any) {
    return new Promise((resolve, reject) => {
      const postData = {
        messageType: "iceCandidate",
        candidate: ice,
      };

      this.post(
        "/v5/sessions/" + this._type + "/" + sessionId + "/ice",
        postData
      )
        .then(() => {
            this.checkIce(sessionId)
                .then(candidates => {
                    resolve(candidates);
                })
                .catch((error) => {
                reject(error);
                });
        })
        .catch((error) => {
          reject(error);
        });
    });
  }

  sendMSALAuth(sessionId: string, userToken: string) {
    return this.post(
      "/v5/sessions/" + this._type + "/" + sessionId + "/connect",
      {
        userToken: userToken,
      }
    );
  }

  sendKeepalive(sessionId: string) {
    return this.post(
      "/v5/sessions/" + this._type + "/" + sessionId + "/keepalive"
    );
  }

  getActiveSessions() {
    return this.get("/v5/sessions/" + this._type + "/active");
  }

  getConsoles() {
    return this.requestWithAuthRetry(() => new Promise((resolve) => {
      const deviceInfo = JSON.stringify({
        appInfo: {
          env: {
            clientAppId: 'www.xbox.com',
            clientAppType: 'browser',
            clientAppVersion: '26.1.97',
            clientSdkVersion: '10.3.7',
            httpEnvironment: 'prod',
            sdkInstallId: '',
          },
        },
        dev: {
          hw: {
            make: 'Microsoft',
            // 'model': 'Surface Pro',
            model: 'unknown',
            // 'sdktype': 'native',
            sdktype: 'web',
          },
          os: {
            name: 'windows',
            ver: '22631.2715',
            platform: 'desktop',
          },
          displayInfo: {
            dimensions: {
              widthInPixels: 1920,
              heightInPixels: 1080,
            },
            pixelDensity: {
              dpiX: 1,
              dpiY: 1,
            },
          },
          browser: {
            browserName: 'chrome',
            browserVersion: '130.0',
          },
        },
      });
      const host = this._host.startsWith('http') ? this._host : 'https://' + this._host;
      axios
        .get(`${host}/v6/servers/home?mr=50`, {
          headers: {
            'Content-Type': 'application/json',
            'X-MS-Device-Info': deviceInfo,
            Authorization: 'Bearer ' + this._token,
          },
          timeout: 15 * 1000
        })
        .then(res => {
          console.log('[xcloudapi.ts] getConsoles res:', res.data);
          if (res.data && res.data.results) {
            resolve(res.data.results);
          } else {
            resolve([]);
          }
        })
        .catch(e => {
          console.log('get consoles error:', e)
          resolve([]);
        });
    }));
  }

  inputConfigs(xboxTitleId: string) {
    console.log('xboxTitleId:', xboxTitleId)
    const settings: any = this._application._store.get(
      "settings",
      defaultSettings
    );
    const { deviceInfo } = this.streamDevice(Number(settings.resolution));

    const postData = { titleIds: [xboxTitleId], titleIdType: "xboxTitleId" };

    return this.post("/v2/titles/inputconfigs", postData, {
      "X-MS-Device-Info": deviceInfo,
    });
  }
}
