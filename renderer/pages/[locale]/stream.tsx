import moment from "moment";
import { useTranslation } from "next-i18next";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import xStreamingPlayer from "xstreaming-player";
import {
  addToast,
  Modal,
  ModalContent,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Button,
  Input,
} from "@heroui/react";
import ActionBar from "../../components/ActionBar";
import Display from "../../components/Display";
import FSRDisplay from "../../components/FSRDisplay";
import Audio from "../../components/Audio";
import FailedModal from "../../components/FailedModal";
import Loading from "../../components/Loading";
import Perform from "../../components/Perform";
import WarningModal from "../../components/WarningModal";
import TextModal from "../../components/TextModal";
import { useSettings } from "../../context/userContext";
import { getStaticPaths, makeStaticProperties } from "../../lib/get-static";
import Ipc from "../../lib/ipc";
import { createVideoRoute } from "../../lib/directVideo";
import { configureDimensions, sendResolutionUpdate } from "../../lib/streamDimensions";
import { frameGenerator } from "../../../shared/frameGeneration";
import { getSharpness } from "../../common/fsrSettings";
import { DISPLAY_KEY } from "../../common/constans";
import type {
  NativeGamepadTestControllerSnapshot,
  NativeGamepadTestSnapshot,
} from "../../common/nativeGamepadTest";

const XCLOUD_PREFIX = "xcloud_";
const SYSTEM_UI_TARGET_SHOW_MESSAGE_DIALOG =
  "/streaming/systemUi/messages/ShowMessageDialog";
const SYSTEM_UI_TARGET_SHOW_VIRTUAL_KEYBOARD =
  "/streaming/systemUi/messages/ShowVirtualKeyboard";
const STREAMING_TOUCHCONTROLS_SCOPE = "/streaming/touchcontrols";
const RESOLUTION_GUARD_SAMPLE_INTERVAL_MS = 1000;
const RESOLUTION_GUARD_NO_FRAME_TIMEOUT_MS = 5 * 1000;

const DEFAULT_OPTIONS = {
  sharpness: 5,
  saturation: 100,
  contrast: 100,
  brightness: 100,
};

const createEmptyNativeGamepadState = () => ({
  GamepadIndex: 0,
  A: 0,
  B: 0,
  X: 0,
  Y: 0,
  LeftShoulder: 0,
  RightShoulder: 0,
  LeftTrigger: 0,
  RightTrigger: 0,
  View: 0,
  Menu: 0,
  LeftThumb: 0,
  RightThumb: 0,
  DPadUp: 0,
  DPadDown: 0,
  DPadLeft: 0,
  DPadRight: 0,
  Nexus: 0,
  LeftThumbXAxis: 0,
  LeftThumbYAxis: 0,
  RightThumbXAxis: 0,
  RightThumbYAxis: 0,
});

const resolveGamepadKernel = (settings: any): "Web" | "Native" => {
  if (settings?.coop) {
    return "Web";
  }

  const normalized = String(settings?.gamepad_kernel || settings?.gamepad_kernal || "")
    .trim()
    .toLowerCase();
  return normalized === "native" ? "Native" : "Web";
};

const toButtonValue = (value: unknown) => (value ? 1 : 0);

const clampUnit = (value: unknown) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }
  return Math.min(1, numeric);
};

const clampSignedUnit = (value: unknown) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  return Math.max(-1, Math.min(1, numeric));
};

const normalizeNativeGamepadSnapshot = (value: unknown): NativeGamepadTestSnapshot => {
  const snapshot = value as NativeGamepadTestSnapshot | null;
  return {
    started: !!snapshot?.started,
    available: !!snapshot?.available,
    error: snapshot?.error ? String(snapshot.error) : null,
    logs: Array.isArray(snapshot?.logs) ? snapshot.logs.map((item) => String(item)) : [],
    updatedAt: Number(snapshot?.updatedAt) || 0,
    activeDeviceId: snapshot?.activeDeviceId ? String(snapshot.activeDeviceId) : null,
    controllers: Array.isArray(snapshot?.controllers) ? snapshot.controllers : [],
  };
};

const selectNativeController = (snapshot: NativeGamepadTestSnapshot) => {
  return (
    snapshot.controllers.find((controller) => controller.id === snapshot.activeDeviceId) ||
    snapshot.controllers[0] ||
    null
  );
};

const nativeControllerToGamepadState = (
  controller: NativeGamepadTestControllerSnapshot | null
) => {
  if (!controller) {
    return createEmptyNativeGamepadState();
  }

  const buttons = (controller.buttons || {}) as Record<string, any>;
  const axes = (controller.axes || {}) as Record<string, any>;

  return {
    GamepadIndex: 0,
    A: toButtonValue(buttons.a),
    B: toButtonValue(buttons.b),
    X: toButtonValue(buttons.x),
    Y: toButtonValue(buttons.y),
    LeftShoulder: toButtonValue(buttons.leftShoulder),
    RightShoulder: toButtonValue(buttons.rightShoulder),
    LeftTrigger: clampUnit(axes.leftTrigger),
    RightTrigger: clampUnit(axes.rightTrigger),
    View: toButtonValue(buttons.back),
    Menu: toButtonValue(buttons.start),
    LeftThumb: toButtonValue(buttons.leftStick),
    RightThumb: toButtonValue(buttons.rightStick),
    DPadUp: toButtonValue(buttons.dpadUp),
    DPadDown: toButtonValue(buttons.dpadDown),
    DPadLeft: toButtonValue(buttons.dpadLeft),
    DPadRight: toButtonValue(buttons.dpadRight),
    Nexus: toButtonValue(buttons.guide),
    LeftThumbXAxis: clampSignedUnit(axes.leftStickX),
    LeftThumbYAxis: clampSignedUnit(axes.leftStickY),
    RightThumbXAxis: clampSignedUnit(axes.rightStickX),
    RightThumbYAxis: clampSignedUnit(axes.rightStickY),
  };
};

function format(source: string, ...args: string[]): string {
  let n = 0
  return source.replace(/%(s)/, function() {
    return args[n++]
  })
}

const getVideoPlayerFilterStyle = (options) => {
  const filters = [];
  const usmMatrix = document.getElementById("filter-usm-matrix");

  const sharpness = options.sharpness || 0; // sharpness
  if (sharpness !== 0) {
    const level = (7 - (sharpness / 2 - 1) * 0.5).toFixed(1); // 5, 5.5, 6, 6.5, 7
    const matrix = `0 -1 0 -1 ${level} -1 0 -1 0`;
    usmMatrix.setAttributeNS(null, "kernelMatrix", matrix);
    filters.push(`url(#filter-usm)`);
  }

  const saturation = options.saturation || 100; // saturation
  if (saturation != 100) {
    filters.push(`saturate(${saturation}%)`);
  }

  const contrast = options.contrast || 100; // contrast
  if (contrast !== 100) {
    filters.push(`contrast(${contrast}%)`);
  }

  const brightness = options.brightness || 100; // brightness
  if (brightness !== 100) {
    filters.push(`brightness(${brightness}%)`);
  }

  return filters.join(" ");
};

const refreshPlayer = (options) => {
  const videoStyle = document.getElementById("video-css");
  const filters = getVideoPlayerFilterStyle(options);
  let videoCss = "";
  if (filters) {
    videoCss += `filter: ${filters} !important;`;
  }
  let css = "";
  if (videoCss) {
    css = `#videoHolder video, #video-effects { ${videoCss} }`;
  }

  videoStyle!.textContent = css;
};

function Stream() {
  const router = useRouter();
  const { settings } = useSettings();
  const { t } = useTranslation("cloud");

  const [loading, setLoading] = useState(true);
  const [loadingText, setLoadingText] = useState("");
  const [xPlayer, setxPlayer] = useState<xStreamingPlayer>(undefined);
  const [connectState, setConnectState] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [showPerformance, setShowPerformance] = useState(false);
  const [showConnectError, setShowConnectError] = useState(false);
  const [connectErrorContent, setConnectErrorContent] = useState("");
  const [showWarning, setShowWarning] = useState(false);
  const [showDisplay, setShowDisplay] = useState(false);
  const [showFSRDisplay, setShowFSRDisplay] = useState(false);
  const [showAudio, setShowAudio] = useState(false);
  const [showTextModal, setShowTextModal] = useState(false);
  const [showSystemMessageModal, setShowSystemMessageModal] = useState(false);
  const [systemMessageTitle, setSystemMessageTitle] = useState("");
  const [systemMessageContent, setSystemMessageContent] = useState("");
  const [systemMessageButtons, setSystemMessageButtons] = useState<
    Array<{ label: string; index: number }>
  >([]);
  const [showSystemKeyboardModal, setShowSystemKeyboardModal] = useState(false);
  const [systemKeyboardTitle, setSystemKeyboardTitle] = useState("");
  const [systemKeyboardDescription, setSystemKeyboardDescription] = useState("");
  const [systemKeyboardText, setSystemKeyboardText] = useState("");
  const [systemKeyboardMaxLength, setSystemKeyboardMaxLength] = useState<
    number | undefined
  >(undefined);
  const [systemKeyboardInputScope, setSystemKeyboardInputScope] = useState(0);
  const [showActionbar, setShowActionbar] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Session overrides must not modify settings: that would close the peer.
  const [model, setModel] = useState<"3.1" | "4.0">();
  const [available, setAvailable] = useState<{ models?: string[], current: string, multiplier: boolean }>();
  const [factorOverride, setFactor] = useState<number>();
  const factor = factorOverride ?? Number(settings.metal_factor ?? 0);
  const [flow, setFlow] = useState(0);
  const [inputRate, setInputRate] = useState<number>();
  const fps = inputRate ?? Number(settings.frame_generation_fps);
  const resumeDirect = useRef<() => void>(null);
  const [volume, setVolume] = useState(1);
  const [openMicro, setOpenMicro] = useState(false);
  const [streamingType, setStreamingType] = useState('');
  const [consoleId, setConsoleId] = useState('');
  const connectStateRef = useRef("");
  const connectedSessionRef = useRef("");
  const keepaliveInterval = useRef(null);
  const streamStateInterval = useRef(null);
  const systemMessageTransactionRef = useRef<any>(null);
  const systemMessageActionRef = useRef<{
    defaultIndex?: number;
    cancelIndex?: number;
  }>({});
  const systemKeyboardTransactionRef = useRef<any>(null);
  const leavingAfterErrorRef = useRef(false);
  const resolutionGuardIntervalRef = useRef(null);
  const resolutionGuardSamplingRef = useRef(false);
  const resolutionGuardStartedAtRef = useRef(0);
  const resolutionGuardLastFrameAtRef = useRef(0);
  const resolutionGuardLastFramesReceivedRef = useRef<number | null>(null);
  const resolutionGuardFallbackSentRef = useRef(false);
  const resolutionGuardEffectiveAliasRef = useRef<"1440" | "1080HQ">("1440");

  /**
   * Show a blocking error and drop the loading overlay. The stream may not be
   * usable anymore, so the only action offered is to go back.
   */
  const reportConnectError = useCallback((content: string) => {
    setLoading(false);
    setShowWarning(false);
    setConnectErrorContent(content);
    setShowConnectError(true);
  }, []);

  /**
   * Leave the stream page and return to the previous page (console list /
   * cloud games), releasing the failed session on the way out so the user can
   * start a new stream right away.
   */
  const leaveStreamOnError = useCallback(() => {
    if (leavingAfterErrorRef.current) {
      return;
    }
    leavingAfterErrorRef.current = true;

    setShowConnectError(false);
    setConnectErrorContent("");
    setShowWarning(false);
    setLoading(false);

    if (streamStateInterval.current) {
      clearInterval(streamStateInterval.current);
      streamStateInterval.current = null;
    }

    if (keepaliveInterval.current) {
      clearInterval(keepaliveInterval.current);
      keepaliveInterval.current = null;
    }

    if (xPlayer) {
      try {
        xPlayer.close();
      } catch (error) {
        console.log("Failed to close player after connection error:", error);
      }
    }

    if (sessionId) {
      try {
        Ipc.send("streaming", "stopStream", { sessionId }).catch((error) => {
          console.log("Failed to stop stream after connection error:", error);
        });
      } catch (error) {
        console.log("Failed to stop stream after connection error:", error);
      }
    }

    router.back();
  }, [router, sessionId, xPlayer]);

  const closeSystemMessageModal = () => {
    setShowSystemMessageModal(false);
    setSystemMessageTitle("");
    setSystemMessageContent("");
    setSystemMessageButtons([]);
    systemMessageTransactionRef.current = null;
    systemMessageActionRef.current = {};
  };

  const completeSystemMessage = (result?: number) => {
    const transaction = systemMessageTransactionRef.current;
    if (
      transaction &&
      transaction.isTransaction &&
      transaction.completion &&
      typeof transaction.completion.complete === "function"
    ) {
      transaction.completion.complete(
        JSON.stringify({
          Result: result,
        })
      );
    }
    closeSystemMessageModal();
  };

  const cancelSystemMessage = () => {
    const transaction = systemMessageTransactionRef.current;
    const { cancelIndex, defaultIndex } = systemMessageActionRef.current || {};
    const fallbackIndex =
      typeof cancelIndex === "number"
        ? cancelIndex
        : typeof defaultIndex === "number"
        ? defaultIndex
        : undefined;

    if (typeof fallbackIndex === "number") {
      completeSystemMessage(fallbackIndex);
      return;
    }

    if (
      transaction &&
      transaction.isTransaction &&
      transaction.completion &&
      typeof transaction.completion.cancel === "function"
    ) {
      transaction.completion.cancel();
    }
    closeSystemMessageModal();
  };

  const closeSystemKeyboardModal = useCallback(() => {
    if (xPlayer) {
      xPlayer.setKeyboardInput(true);
    }
    setShowSystemKeyboardModal(false);
    setSystemKeyboardTitle("");
    setSystemKeyboardDescription("");
    setSystemKeyboardText("");
    setSystemKeyboardMaxLength(undefined);
    setSystemKeyboardInputScope(0);
    systemKeyboardTransactionRef.current = null;
  }, [xPlayer]);

  const completeSystemKeyboard = () => {
    const transaction = systemKeyboardTransactionRef.current;
    if (
      transaction &&
      transaction.isTransaction &&
      transaction.completion &&
      typeof transaction.completion.complete === "function"
    ) {
      transaction.completion.complete(
        JSON.stringify({
          Text: systemKeyboardText,
        })
      );
    }
    closeSystemKeyboardModal();
  };

  const cancelSystemKeyboard = () => {
    const transaction = systemKeyboardTransactionRef.current;
    if (
      transaction &&
      transaction.isTransaction &&
      transaction.completion &&
      typeof transaction.completion.cancel === "function"
    ) {
      transaction.completion.cancel();
    }
    closeSystemKeyboardModal();
  };

  const resolveSystemKeyboardProps = () => {
    let type:
      | "text"
      | "url"
      | "email"
      | "password"
      | "tel"
      | "search" = "text";
    let inputMode:
      | "text"
      | "url"
      | "email"
      | "numeric"
      | "tel"
      | "search" = "text";

    switch (systemKeyboardInputScope) {
      case 1:
        type = "url";
        inputMode = "url";
        break;
      case 5:
        type = "email";
        inputMode = "email";
        break;
      case 29:
        type = "text";
        inputMode = "numeric";
        break;
      case 31:
        type = "password";
        inputMode = "text";
        break;
      case 32:
        type = "tel";
        inputMode = "tel";
        break;
      case 50:
        type = "search";
        inputMode = "search";
        break;
      default:
        type = "text";
        inputMode = "text";
        break;
    }

    return {
      type,
      inputMode,
    };
  };

  const handleSystemUiEvent = useCallback((event) => {
    if (!event || !event.target) {
      return false;
    }

    if (event.target === SYSTEM_UI_TARGET_SHOW_MESSAGE_DIALOG) {
      const payload = event.payload || {};
      const toValidIndex = (value: any) => {
        if (typeof value === "number" && Number.isFinite(value)) {
          return value;
        }
        if (typeof value === "string" && value.trim() !== "") {
          const parsed = Number(value);
          if (Number.isFinite(parsed)) {
            return parsed;
          }
        }
        return undefined;
      };

      const parsedButtons: Array<{ label: string; index: number }> = [];
      const pushButton = (label: any, index: number) => {
        if (typeof label !== "string") {
          return;
        }
        const nextLabel = label.trim();
        if (!nextLabel) {
          return;
        }
        parsedButtons.push({
          label: nextLabel,
          index,
        });
      };

      // Align with Android mapping first.
      pushButton(payload.CommandLabel1, 0);
      pushButton(payload.CommandLabel2, 1);
      pushButton(payload.CommandLabel3, 2);
      pushButton(payload.CommandLabel4, 3);

      // Compatibility fallback for other payload shapes.
      if (!parsedButtons.length && Array.isArray(payload.Commands)) {
        payload.Commands.forEach((command: any, idx: number) => {
          if (typeof command === "string") {
            pushButton(command, idx);
            return;
          }
          const label =
            command?.Label ?? command?.label ?? command?.Text ?? command?.text;
          const commandIndex =
            toValidIndex(command?.Result) ??
            toValidIndex(command?.result) ??
            toValidIndex(command?.Index) ??
            toValidIndex(command?.index) ??
            idx;
          pushButton(label, commandIndex);
        });
      }

      setSystemMessageTitle(payload.TitleText || "");
      setSystemMessageContent(payload.ContentText || "");
      setSystemMessageButtons(parsedButtons);
      systemMessageActionRef.current = {
        defaultIndex: toValidIndex(payload.DefaultIndex),
        cancelIndex: toValidIndex(payload.CancelIndex),
      };
      systemMessageTransactionRef.current = {
        id: event.id,
        isTransaction: event.isTransaction,
        completion: event.completion,
      };
      setShowSystemMessageModal(true);
      return true;
    }

    if (event.target === SYSTEM_UI_TARGET_SHOW_VIRTUAL_KEYBOARD) {
      const payload = event.payload || {};
      if (xPlayer) {
        xPlayer.setKeyboardInput(false);
      }
      setSystemKeyboardTitle(payload.TitleText || "");
      setSystemKeyboardDescription(payload.DescriptionText || "");
      setSystemKeyboardText(payload.DefaultText || "");
      setSystemKeyboardInputScope(payload.InputScope ?? 0);
      setSystemKeyboardMaxLength(
        typeof payload.MaxLength === "number" && payload.MaxLength > 0
          ? payload.MaxLength
          : undefined
      );
      systemKeyboardTransactionRef.current = {
        id: event.id,
        isTransaction: event.isTransaction,
        completion: event.completion,
      };
      if (
        event.isTransaction &&
        event.completion &&
        typeof event.completion.setOnRemoteCancellation === "function"
      ) {
        const transactionId = event.id;
        event.completion.setOnRemoteCancellation(() => {
          if (systemKeyboardTransactionRef.current?.id === transactionId) {
            closeSystemKeyboardModal();
          }
        });
      }
      setShowSystemKeyboardModal(true);
      return true;
    }

    return false;
  }, [closeSystemKeyboardModal, xPlayer]);

  const handleStreamingMessage = useCallback((event) => {
    if (!event || typeof event.target !== "string") {
      return false;
    }

    if (!event.target.startsWith(STREAMING_TOUCHCONTROLS_SCOPE)) {
      return false;
    }

    if (
      event.isTransaction &&
      event.completion &&
      typeof event.completion.cancel === "function"
    ) {
      event.completion.cancel();
    }

    return true;
  }, []);

  useEffect(() => {
    const gamepadKernel = resolveGamepadKernel({
      gamepad_kernel: settings?.gamepad_kernel,
      gamepad_kernal: settings?.gamepad_kernal,
      coop: settings?.coop,
    });

    if (gamepadKernel !== "Native") {
      window.gpState = undefined;
      return;
    }

    let active = true;
    const pollingRate = Number(settings?.polling_rate) || 250;
    const pollingIntervalMs = Math.max(16, Math.round(1000 / pollingRate));

    window.gpState = createEmptyNativeGamepadState();

    const refreshNativeGamepadState = async (action: "start" | "refresh") => {
      try {
        const result =
          action === "start"
            ? await Ipc.send("app", "startNativeGamepadTestSession")
            : await Ipc.send("app", "getNativeGamepadTestSnapshot");

        if (!active) {
          return;
        }

        const snapshot = normalizeNativeGamepadSnapshot(result);
        window.gpState = nativeControllerToGamepadState(selectNativeController(snapshot));
      } catch {
        if (active) {
          window.gpState = createEmptyNativeGamepadState();
        }
      }
    };

    void refreshNativeGamepadState("start");
    const pollTimer = setInterval(() => {
      void refreshNativeGamepadState("refresh");
    }, pollingIntervalMs);

    return () => {
      active = false;
      if (pollTimer) {
        clearInterval(pollTimer);
      }
      window.gpState = createEmptyNativeGamepadState();
      void Ipc.send("app", "stopNativeGamepadTestSession").catch(() => undefined);
    };
  }, [settings?.coop, settings?.gamepad_kernel, settings?.gamepad_kernal, settings?.polling_rate]);

  useEffect(() => {
    let streamType = "home";
    let serverId = router.query.serverid as string;

    const localFontSize = localStorage.getItem('fontSize');
    if (localFontSize && localFontSize !== '16') {
      document.documentElement.style.fontSize = localFontSize + 'px';
    }

    if (serverId.startsWith(XCLOUD_PREFIX)) {
      streamType = "cloud";
      serverId = serverId.split("_")[1];
    }

    setConsoleId(serverId)

    setStreamingType(streamType)

    let lastMovement = 0;
    const mouseEvent = () => {
      lastMovement = Date.now();
    };
    window.addEventListener("mousemove", mouseEvent);
    window.addEventListener("mousedown", mouseEvent);

    window.addEventListener("touchstart", mouseEvent);
    window.addEventListener("touchmove", mouseEvent);

    const escEvent = (event) => {
      if (event.key === 'Escape') {
        Ipc.send('app', 'exitFullscreen')
      }
    }
    window.addEventListener('keydown', escEvent)

    const mouseInterval = setInterval(() => {
      if (Date.now() - lastMovement >= 5000) {
        setShowActionbar(false)
      } else {
        setShowActionbar(true)
      }
    }, 100);

    if (xPlayer !== undefined) {
      const tap = window.videoEffects?.compressedVideo;
      const direct = tap && !settings.force_software_decode && settings.frame_generation === "lsfg" && !settings.fsr && !settings.video_format &&
        [0, 2, 3, 4].includes(Number(settings.metal_factor)) &&
        "createEncodedStreams" in RTCRtpReceiver.prototype && "createEncodedStreams" in RTCRtpSender.prototype;
      if (direct) xPlayer._webrtcConfiguration.encodedInsertableStreams = true;
      const server_url: any = router.query.server_url;
      const server_username: any = router.query.server_username;
      const server_credential: any = router.query.server_credential;
      if (server_url && server_username && server_credential) {
        // Init with TURN server
        xPlayer.bind({
          turnServer: {
            url: server_url,
            username: server_username,
            credential: server_credential
          }
        });
      } else {
        xPlayer.bind();
      }

      if (direct) {
        let initial = true;
        window.videoEffects.prepareVideo();
        const pc = xPlayer._webrtcClient;
        const forwardToBrowser = createVideoRoute(tap, () => xPlayer.getChannelProcessor("control")?.requestKeyframeRequest());
        resumeDirect.current = () => {
          // Keep the first buffered GOP. Subsequent starts need a fresh IDR.
          if (initial) { initial = false; return; }
          window.videoEffects.prepareVideo();
          forwardToBrowser.resume();
          xPlayer.getChannelProcessor("control")?.requestKeyframeRequest();
        };
        for (const endpoint of [...pc.getReceivers(), ...pc.getSenders()]) {
          const {readable, writable} = (endpoint as any).createEncodedStreams();
          const stream = endpoint instanceof RTCRtpReceiver && endpoint.track.kind === 'video'
            ? readable.pipeThrough(new TransformStream({
                transform(frame, controller) {
                  if (forwardToBrowser(frame)) controller.enqueue(frame);
                }
              })) : readable;
          stream.pipeTo(writable).catch(() => {});
        }
      }
      console.log("streamType:", streamType);
      console.log("serverId:", serverId);
      console.log("settings:", settings);
      console.log("sessionId:", sessionId);

      xPlayer.setVideoFormat(settings.video_format || "");

      configureDimensions(
        xPlayer.getChannelProcessor("message"),
        Number(settings.resolution),
        streamType === "home" ? xPlayer.getChannelProcessor("control") : undefined,
      );

      // The codec preference reorders the existing offer, retaining fallbacks.
      if (settings.codec?.startsWith("video/H264-")) {
        const [mimeType, profile] = settings.codec.split("-");
        xPlayer.setCodecPreferences(mimeType, { profiles: [profile] });
      }

      // Set gamepad kernal
      const gamepadKernel = resolveGamepadKernel(settings);
      xPlayer.setGamepadKernal(gamepadKernel);

      // Set gamepad mix
      xPlayer.setGamepadMix(gamepadKernel === "Web" && settings.gamepad_mix)

      // Set gamepad index
      xPlayer.setGamepadIndex(settings.gamepad_index);

      // Set vibration
      xPlayer.setVibration(settings.vibration);
      xPlayer.setVibrationMode(gamepadKernel === "Native" ? "Native" : "Webview");
      (xPlayer as any).setSwapTriggerRumble?.(!!settings.swap_trigger_rumble);

      // Set deadzone
      xPlayer.setGamepadDeadZone(settings.dead_zone);

      xPlayer.setFsrSharpness(getSharpness());

      // Set gamepad maping
      if (settings.gamepad_maping) {
        xPlayer.setGamepadMaping(settings.gamepad_maping)
      }

      if (settings.force_trigger_rumble) {
        xPlayer.setForceTriggerRumble(settings.force_trigger_rumble)
      }

      // Set bitrate
      if (streamType === "cloud") {
        if (
          settings.xcloud_bitrate_mode === "Custom" &&
          settings.xcloud_bitrate !== 0
        ) {
          console.log(
            "setVideoBitrate xcloud:",
            settings.xcloud_bitrate + "Mb/s"
          );
          xPlayer.setVideoBitrate(settings.xcloud_bitrate);
        }
      } else {
        if (
          settings.xhome_bitrate_mode === "Custom" &&
          settings.xhome_bitrate !== 0
        ) {
          console.log(
            "setVideoBitrate xhome:",
            settings.xhome_bitrate + "Mb/s"
          );
          xPlayer.setVideoBitrate(settings.xhome_bitrate);
        }
      }

      // Set audio bitrate
      if (
        settings.audio_bitrate_mode === "Custom" &&
        settings.audio_bitrate !== 0
      ) {
        console.log(
          "setAudioBitrate:",
          settings.audio_bitrate + "Mb/s"
        );
        xPlayer.setAudioBitrate(settings.audio_bitrate);
      }

      // Set audio control
      if (settings.enable_audio_control) {
        xPlayer.setAudioControl(true)
      }

      // Set audio rumble
      if (settings.enable_audio_rumble) {
        xPlayer.setAudioRumble(settings.enable_audio_rumble, settings.audio_rumble_threshold)
      }

      // Set polling rate
      if (settings.polling_rate) {
        xPlayer.setPollRate(settings.polling_rate)
      }

      // Set co-op mode
      if (settings.coop) {
        xPlayer.setCoOpMode(true)
      }

      xPlayer.setConnectFailHandler(() => {
        // The player restarts ICE before invoking this callback. During an
        // active stream, let that recovery run instead of treating a
        // transient ICE failure as an initial NAT traversal failure.
        if (connectedSessionRef.current === sessionId) {
          console.warn("ICE connection failed after streaming started; waiting for recovery");
          return;
        }
        reportConnectError(
          t(
            "NAT failed. If you are trying to stream remotely, please ensure that you have a public IPV4/6 address and that your router has port forwarding enabled for ports 9002/3074."
          )
        );
      });

      xPlayer.setSdpHandler((client, offer) => {
        Ipc.send("streaming", "sendChatSdp", {
          sessionId: sessionId,
          sdp: offer.sdp,
        })
          .then((sdpResponse) => {
            xPlayer.setRemoteOffer(sdpResponse.sdp);
          })
          .catch((error) => {
            console.log("ChatSDP Exchange error:", error);
            if (connectStateRef.current === "connected") {
              // The stream is already running, a chat renegotiation failure
              // should not tear it down.
              alert("ChatSDP Exchange error:" + JSON.stringify(error));
            } else {
              reportConnectError(
                "ChatSDP Exchange error: " + JSON.stringify(error)
              );
            }
          });
      });
      xPlayer.setSystemUiHandler(handleSystemUiEvent);
      xPlayer.setMessageHandler(handleStreamingMessage);

      xPlayer.createOffer().then((offer: any) => {
        console.log("offer:", offer);
        setLoadingText(t("Configuration obtained successfully, initiating offer..."));
        Ipc.send("streaming", "sendSdp", {
          sessionId: sessionId,
          sdp: offer.sdp,
        })
          .then((sdpResult: any) => {
            setLoadingText(t("Remote offer retrieved successfully..."));
            console.log("sdpResult:", sdpResult);
            xPlayer.setRemoteOffer(sdpResult.sdp);

            // Gather candidates
            const iceCandidates = xPlayer.getIceCandidates();
            const candidates = [];
            for (const candidate in iceCandidates) {
              candidates.push({
                candidate: iceCandidates[candidate].candidate,
                sdpMLineIndex: iceCandidates[candidate].sdpMLineIndex,
                sdpMid: iceCandidates[candidate].sdpMid,
              });
            }

            setLoadingText(t("Ready to send ICE..."));
            Ipc.send("streaming", "sendIce", {
              sessionId: sessionId,
              ice: candidates,
            })
              .then((iceResult: any) => {
                setLoadingText(t("Exchange ICE successfully..."));
                console.log("iceResult:", iceResult);

                // A higher ICE priority alone cannot prevent a reflexive pair
                // being nominated first on hosts with several interfaces.
                const pc = xPlayer._webrtcClient as RTCPeerConnection;
                if (iceResult[0]?.preferLan && pc && iceResult.length > 2) {
                  xPlayer.setIceCandidates([iceResult[0]]);
                  const fallback = () => {
                    if (pc === xPlayer._webrtcClient && pc.signalingState !== "closed") {
                      xPlayer.setIceCandidates(iceResult.slice(1));
                    }
                  };
                  setTimeout(() => {
                    if (pc.connectionState !== "connected") {
                      fallback();
                      return;
                    }
                    pc.getStats().then(stats => {
                      let video = false;
                      stats.forEach(r => {
                        if (r.type === "inbound-rtp" && r.kind === "video" && r.bytesReceived > 0) video = true;
                      });
                      if (!video) fallback();
                    }).catch(fallback);
                  }, 3500);
                } else {
                  xPlayer.setIceCandidates(iceResult);
                }

                // All done. Waiting for the event 'connectionstate' to be triggered
              })
              .catch((error) => {
                console.log("ICE Exchange error:", error);
                // alert("ICE Exchange error:" + JSON.stringify(error));
              });
          })
          .catch((error) => {
            console.log("SDP Exchange error:", error);
            reportConnectError("SDP Exchange error: " + JSON.stringify(error));
          });
      })
        .catch((error) => {
          console.log("Create offer error:", error);
          reportConnectError(
            "Failed to create offer. Error details:\n" + JSON.stringify(error)
          );
        });

      xPlayer.getEventBus().on("connectionstate", (event) => {
        console.log("connectionstate changed:", event);

        // Toggle microphone
        if (connectStateRef.current === "connected" && (event.state === "new" || event.state === "connecting")) {
          return;
        }

        setConnectState(event.state);
        connectStateRef.current = event.state;

        if (event.state === "connected") {
          connectedSessionRef.current = sessionId;
          setLoadingText(t("Connected"));

          if (settings.fsr && (!window.videoEffects || !frameGenerator(settings.frame_generation))) {
            setTimeout(() => {
              xPlayer && xPlayer.startFSR(() => {
                const videoHolder = document.getElementById('videoHolder');
                const canvasContainer = document.getElementById('canvas-container');
                if (!videoHolder || !canvasContainer) return;
                videoHolder.style.visibility = 'hidden';
                canvasContainer.style.visibility = 'visible';
                addToast({
                    title: t('FSR started'),
                    color: 'success'
                  });
              });

            }, 3000)
          }

          setTimeout(() => {
            setLoading(false);

            if (settings.video_format && settings.video_format.indexOf(':') > -1) {
              resizePlayer(settings.video_format)
            }

            // Start keepalive loop
            if (!keepaliveInterval.current) {
              keepaliveInterval.current = setInterval(() => {
                console.log("sendKeepalive sessionId:", sessionId);
                Ipc.send("streaming", "sendKeepalive", {
                  sessionId,
                })
                  .then((result) => {
                    console.log("StartStream keepalive:", result);
                  })
                  .catch((error) => {
                    console.error(
                      "Failed to send keepalive. Error details:\n" +
                        JSON.stringify(error)
                    );
                  });
              }, 30 * 1000);
            }

            // Refresh video player
            if (!settings.fsr) {
              setTimeout(() => {
                const _displayOptions = window.localStorage.getItem(DISPLAY_KEY);

                let displayOptions: any = DEFAULT_OPTIONS;
                if (_displayOptions) {
                  try {
                    displayOptions = JSON.parse(_displayOptions);
                  } catch {
                    displayOptions = DEFAULT_OPTIONS;
                  }
                }

                refreshPlayer(displayOptions);
              }, 1000);
            }

            // const xboxTitleId = window._xboxTitleId || ''
            // // inputConfigs
            // Ipc.send("streaming", "inputConfigs", {
            //   xboxTitleId,
            // })
          }, 500);
        } else if (event.state === "closed") {
          console.log(":: We are disconnected!");
        }
      });
    } else if (sessionId === "") {
      setLoadingText(t("Connecting..."));

      const gameNameParam = router.query.gameName
        ? decodeURIComponent(router.query.gameName as string)
        : '';
      const gameImageUrlParam = router.query.gameImageUrl
        ? decodeURIComponent(router.query.gameImageUrl as string)
        : '';

      Ipc.send("streaming", "startStream", {
        type: streamType,
        target: serverId,
        gameName: gameNameParam,
        gameImageUrl: gameImageUrlParam,
      })
        .then((result: string) => {
          console.log("StartStream sessionId:", result);
          setSessionId(result);
        })
        .catch((error) => {
          reportConnectError(
            "Failed to start new stream. Error details:\n" +
              JSON.stringify(error)
          );
        });
    } else {
      if (!streamStateInterval.current) {
        streamStateInterval.current = setInterval(() => {
          Ipc.send("streaming", "getPlayerState", {
            sessionId: sessionId,
          })
            .then((session: {
              errorDetails?: any
              id: string,
              target: string,
              path: string,
              type: string,
              playerState: "pending"|"started"|"failed"|"queued",
              state: string,
              waitingTimes: {
                  estimatedProvisioningTimeInSeconds: number,
                  estimatedAllocationTimeInSeconds: number,
                  estimatedTotalWaitTimeInSeconds: number
              }
          }) => {
              console.log("Player state:", session);
              const formatQueueData = () => {
                const currentDate = new Date()
                currentDate.setSeconds(session.waitingTimes.estimatedTotalWaitTimeInSeconds)
                return format(t("YouConnect", {defaultValue: "You connect in %s"}), moment(currentDate.toISOString()).local().format(t('dateFormat', {defaultValue: 'YYYY/MM/DD HH:mm'})))
              }

              switch (session.playerState) {
                case "pending":
                  // Waiting for console to start
                  break;

                case "started":
                  // Console is ready
                  clearInterval(streamStateInterval.current);

                  // Start xPlayer interface
                  setxPlayer(
                    new xStreamingPlayer("videoHolder", {
                      input_touch: false, // 支持原生触摸, PC端禁用
                      ui_touchenabled: false,
                      input_mousekeyboard: settings.enable_native_mouse_keyboard, // 支持原生键鼠操作
                      input_legacykeyboard: true, // Keep keyboard input
                      // @ts-ignore
                      input_mousekeyboard_config: settings.input_mousekeyboard_maping
                    })
                  );
                  break;

                case "failed": {
                  // Error
                  clearInterval(streamStateInterval.current);
                  streamStateInterval.current = null;

                  const errorMessage = session.errorDetails?.message || "";
                  let errorContent = "";

                  if (errorMessage.includes("WaitingForServerToRegister")) {
                    // Detected the "WaitingForServerToRegister" error. This means the console is not connected to the xbox servers
                    errorContent = t("WaitingForServerToRegister") + "\n";
                  } else if (errorMessage.includes("xboxstreaminghelper.cpp")) {
                    errorContent = t("XboxstreaminghelperErr") + "\n";
                  }

                  errorContent +=
                    "Stream error result: " +
                    session.state +
                    "\nDetails: [" +
                    session.errorDetails?.code +
                    "] " +
                    errorMessage;

                  console.log("Full stream error:", session.errorDetails);
                  reportConnectError(errorContent);
                  break;
                }

                case "queued":
                  setLoadingText(formatQueueData())
                  break;
              }
            })
            .catch((error) => {
              if (streamStateInterval.current) {
                clearInterval(streamStateInterval.current);
                streamStateInterval.current = null;
              }
              reportConnectError(
                "Failed to get player state. Error details:\n" +
                  JSON.stringify(error)
              );
            });
        }, 1000);
      }
    }

    return () => {
      if (xPlayer !== undefined) {
        resumeDirect.current = null;
        xPlayer.close();
        setxPlayer(null);
      }

      if (keepaliveInterval.current) {
        clearInterval(keepaliveInterval.current);
      }

      if (streamStateInterval.current) {
        clearInterval(streamStateInterval.current);
      }

      if (mouseInterval) clearInterval(mouseInterval);

      window.removeEventListener("mousemove", mouseEvent);
      window.removeEventListener("mousedown", mouseEvent);
      window.removeEventListener('keydown', escEvent)
    };
  }, [
    xPlayer,
    sessionId,
    t,
    router.query,
    settings,
    handleSystemUiEvent,
    handleStreamingMessage,
    reportConnectError,
  ]);

  useEffect(() => {
    const clearResolutionGuard = () => {
      if (resolutionGuardIntervalRef.current) {
        clearInterval(resolutionGuardIntervalRef.current);
        resolutionGuardIntervalRef.current = null;
      }
      resolutionGuardSamplingRef.current = false;
    };

    const resetResolutionGuard = () => {
      clearResolutionGuard();
      resolutionGuardStartedAtRef.current = 0;
      resolutionGuardLastFrameAtRef.current = 0;
      resolutionGuardLastFramesReceivedRef.current = null;
      resolutionGuardFallbackSentRef.current = false;
      resolutionGuardEffectiveAliasRef.current = "1440";
    };

    const eligible =
      streamingType === "home" &&
      Number(settings.resolution) === 1440 &&
      connectState === "connected" &&
      !!xPlayer?._webrtcClient;

    if (!eligible) {
      resetResolutionGuard();
      return;
    }

    const now = performance.now();
    resolutionGuardStartedAtRef.current = now;
    resolutionGuardLastFrameAtRef.current = now;
    console.info(
      "ResolutionGuard armed preferred=1440 effective=1440 framesReceived=0",
    );

    const sampleVideoHealth = async () => {
      if (
        resolutionGuardSamplingRef.current ||
        document.hidden ||
        connectStateRef.current !== "connected"
      ) {
        if (document.hidden) {
          const pausedAt = performance.now();
          resolutionGuardStartedAtRef.current = pausedAt;
          resolutionGuardLastFrameAtRef.current = pausedAt;
        }
        return;
      }

      resolutionGuardSamplingRef.current = true;
      try {
        const stats = await xPlayer._webrtcClient.getStats();
        const videoHealth = {
          framesReceived: 0,
          framesDecoded: 0,
          frameWidth: 0,
          frameHeight: 0,
          bytesReceived: 0,
        };
        let statsAvailable = false;
        stats.forEach(report => {
          if (
            report.type === "inbound-rtp" &&
            report.kind === "video" &&
            typeof report.framesReceived === "number"
          ) {
            statsAvailable = true;
            videoHealth.framesReceived += Number(report.framesReceived);
            videoHealth.framesDecoded += Number(report.framesDecoded) || 0;
            videoHealth.frameWidth = Math.max(
              videoHealth.frameWidth,
              Number(report.frameWidth) || 0,
            );
            videoHealth.frameHeight = Math.max(
              videoHealth.frameHeight,
              Number(report.frameHeight) || 0,
            );
            videoHealth.bytesReceived += Number(report.bytesReceived) || 0;
          }
        });

        if (!statsAvailable) return;

        const sampledAt = performance.now();
        const { framesReceived } = videoHealth;
        const previousFrames = resolutionGuardLastFramesReceivedRef.current;

        if (previousFrames === null || framesReceived < previousFrames) {
          resolutionGuardLastFramesReceivedRef.current = framesReceived;
          resolutionGuardStartedAtRef.current = sampledAt;
          resolutionGuardLastFrameAtRef.current = sampledAt;
          return;
        }

        if (framesReceived > previousFrames) {
          resolutionGuardLastFramesReceivedRef.current = framesReceived;
          resolutionGuardLastFrameAtRef.current = sampledAt;
          if (resolutionGuardFallbackSentRef.current) {
            console.info(
              `ResolutionGuard recovered effective=${resolutionGuardEffectiveAliasRef.current} framesReceived=${framesReceived} framesDecoded=${videoHealth.framesDecoded} size=${videoHealth.frameWidth}x${videoHealth.frameHeight} bytesReceived=${videoHealth.bytesReceived}`,
            );
            clearResolutionGuard();
          }
          return;
        }

        if (
          !resolutionGuardFallbackSentRef.current &&
          sampledAt - resolutionGuardStartedAtRef.current >=
            RESOLUTION_GUARD_NO_FRAME_TIMEOUT_MS &&
          sampledAt - resolutionGuardLastFrameAtRef.current >=
            RESOLUTION_GUARD_NO_FRAME_TIMEOUT_MS
        ) {
          const noFrameMs = Math.round(
            sampledAt - resolutionGuardLastFrameAtRef.current,
          );
          const sent = sendResolutionUpdate(
            xPlayer.getChannelProcessor("control"),
            "1080HQ",
          );
          console.info(
            `ResolutionGuard fallback from=1440 to=1080HQ noFrameMs=${noFrameMs} sent=${sent} framesReceived=${framesReceived} framesDecoded=${videoHealth.framesDecoded} size=${videoHealth.frameWidth}x${videoHealth.frameHeight} bytesReceived=${videoHealth.bytesReceived}`,
          );
          if (!sent) return;

          resolutionGuardFallbackSentRef.current = true;
          resolutionGuardEffectiveAliasRef.current = "1080HQ";
          addToast({
            title: t(
              "No 1440p video received. Switched to 1080p automatically.",
            ),
            color: "warning",
          });
        }
      } catch (error) {
        console.warn("ResolutionGuard failed to read video stats:", error);
      } finally {
        resolutionGuardSamplingRef.current = false;
      }
    };

    void sampleVideoHealth();
    resolutionGuardIntervalRef.current = setInterval(
      sampleVideoHealth,
      RESOLUTION_GUARD_SAMPLE_INTERVAL_MS,
    );

    return resetResolutionGuard;
  }, [connectState, settings.resolution, streamingType, t, xPlayer]);

  useEffect(() => {
    const mode = settings.frame_generation;
    const generator = frameGenerator(mode);
    if (connectState !== "connected" || !generator || !window.videoEffects) return;
    resumeDirect.current?.();
    window.videoEffects.start({
      mode, fps, flow, lsfgModel: model, lsfgFactor: factor,
      lsfgBackend: settings.lsfg_backend,
      fsr: settings.fsr, sharpness: getSharpness(),
    }, (status, models, current, multiplier) => {
      if (mode === "lsfg") setAvailable({models, current, multiplier});
      const engine = generator.label;
      const files = mode === 'lsfg' ? (window.videoEffects.metal ? 'Lossless.dll' : 'Lossless.dll / lsfg-vk.dll') : 'libxess_fg.dll + libxell.dll';
      addToast({
        title: t(`fg_${status}`, { engine, files }),
        color: status === "active" ? "success" : "warning",
      });
    });
    return () => window.videoEffects.stop();
  }, [connectState, settings.frame_generation, fps, flow, model, factor, settings.lsfg_backend, settings.fsr, t]);

  const resizePlayer = (prefRatio) => {
    let targetWidth = '';
    let targetHeight = '';
    let targetObjectFit = '';
    const tmp = prefRatio.split(':');
    const videoRatio = parseFloat(tmp[0]) / parseFloat(tmp[1]);

    let width = 0;
    let height = 0;

    const $video = document.getElementsByTagName('video')[0];

    // Get window's ratio
    const winWidth = document.documentElement.clientWidth;
    const winHeight = document.documentElement.clientHeight;
    const parentRatio = winWidth / winHeight;

    // Get target width & height
    if (parentRatio > videoRatio) {
      height = winHeight;
      width = height * videoRatio;
    } else {
      width = winWidth;
      height = width / videoRatio;
    }

    // Prevent floating points
    width = Math.ceil(Math.min(winWidth, width));
    height = Math.ceil(Math.min(winHeight, height));

    $video.dataset.width = width.toString();
    $video.dataset.height = height.toString();

    targetWidth = `${width}px`;
    targetHeight = `${height}px`;
    targetObjectFit = prefRatio === '16:9' ? 'contain' : 'fill';

    $video.style.width = targetWidth;
    $video.style.height = targetHeight;
    $video.style.objectFit = targetObjectFit;
  }

  const onDisconnectPowerOff = () => {
    xPlayer && xPlayer.close();
    setLoading(true);
    setLoadingText(t("Disconnecting..."));
    Ipc.send("consoles", "powerOff", consoleId).then(res => {
      console.log('poweroff result:', res)
      onDisconnect();
    }).catch(() => {
      onDisconnect();
    });
  }

  const handleSendText = (text: string) => {
    Ipc.send("consoles", "sendText", {
      consoleId,
      text
    });
  }

  const onDisconnect = () => {
    setLoading(true);
    setShowPerformance(false);
    setLoadingText(t("Disconnecting..."));
    xPlayer && xPlayer.close();

    const videoHolder = document.getElementById("videoHolder");
    const canvasContainer = document.getElementById("canvas-container");
    videoHolder.style.visibility = 'visible';
    canvasContainer.style.visibility = 'hidden';

    if (streamStateInterval.current) {
      clearInterval(streamStateInterval.current);
    }

    if (keepaliveInterval.current) {
      clearInterval(keepaliveInterval.current);
    }

    setTimeout(() => {
      console.log("stopStream:", sessionId);
      const timer = setTimeout(() => {
        setLoading(false);
          router.back();
      }, 20 * 1000);

      Ipc.send("streaming", "stopStream", {
        sessionId: sessionId,
      })
        .then((result) => {
          console.log("Stream stopped:", result);
          clearTimeout(timer)
          setLoading(false);
          router.back();
        })
        .catch((e) => {
          console.log(e);
          clearTimeout(timer)
          setLoading(false);
          router.back();
        });
    }, 1000);
  };

  const handlePressNexus = () => {
    if (xPlayer && xPlayer.getChannelProcessor("input")) {
      xPlayer.getChannelProcessor("input").pressButtonStart("Nexus");
      setTimeout(() => {
        xPlayer.getChannelProcessor("input").pressButtonEnd("Nexus");
      }, 150);
    }
  };

  const handleLongPressNexus = () => {
    if (xPlayer && xPlayer.getChannelProcessor("input")) {
      xPlayer.getChannelProcessor("input").pressButtonStart("Nexus");
      setTimeout(() => {
        xPlayer.getChannelProcessor("input").pressButtonEnd("Nexus");
      }, 1000);
    }
  };

  const handleToggleMic = () => {
    if (!xPlayer) return
    if(xPlayer.getChannelProcessor('chat').isPaused === true){
      xPlayer.getChannelProcessor('chat').startMic();
      setOpenMicro(true);
    } else {
      xPlayer.getChannelProcessor('chat').stopMic();
      setOpenMicro(false);
    }
  };

  let videoHolderStyle = {}

  if (settings.video_format) {
    if (settings.video_format.indexOf(':') > -1) {
      videoHolderStyle = {
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center'
      }
    }
  }

  return (
    <>
      {
        (showActionbar || drawerOpen) && (
          <ActionBar
            lsfg={settings.frame_generation === "lsfg" ? {
              models: available?.models, model: model ?? available?.current, setModel, fps, setInputRate,
              flow, setFlow: window.videoEffects?.vulkan ? setFlow : undefined,
              factor, setFactor: available?.multiplier ? setFactor : undefined,
            } : undefined}
            drawerOpen={drawerOpen}
            setDrawerOpen={setDrawerOpen}
            connectState={connectState}
            type={streamingType}
            openMicro={openMicro}
            onDisconnect={onDisconnect}
            onDisconnectPowerOff={onDisconnectPowerOff}
            onTogglePerformance={() => {
              setShowPerformance(!showPerformance);
            }}
            onDisplay={() => {
              if (settings.fsr) {
                setShowFSRDisplay(true)
              } else {
                setShowDisplay(true)
              }
            }}
            onAudio={() => setShowAudio(true)}
            onMic={handleToggleMic}
            onText={() => {
              xPlayer.setKeyboardInput(false)
              setShowTextModal(true)
            }}
            onPressNexus={handlePressNexus}
            onLongPressNexus={handleLongPressNexus}
          />
        )
      }

      <FailedModal
        show={showConnectError}
        content={connectErrorContent}
        confirmText={t("Confirm")}
        onCancel={leaveStreamOnError}
      />

      <WarningModal
        show={showWarning}
        onConfirm={() => {
          setShowWarning(false);
          // handleExit('exit')
        }}
        onCancel={() => {
          setShowWarning(false);
        }}
      />
      {showPerformance && (
        <Perform xPlayer={xPlayer} connectState={connectState} />
      )}

      {showDisplay && (
        <Display
          onClose={() => setShowDisplay(false)}
          onValueChange={(options) => {
            refreshPlayer(options);
          }}
        />
      )}

      {
        showFSRDisplay && (
          <FSRDisplay
            onClose={() => setShowFSRDisplay(false)}
            onValueChange={(options) => {
              const { sharpness } = options
              window.videoEffects?.setSharpness(sharpness)
              xPlayer && xPlayer.setFsrSharpnessDynamic(sharpness)
            }}
          />
        )
      }

      {
        showTextModal && (
          <TextModal 
            onClose={() => {
              setShowTextModal(false);
              xPlayer.setKeyboardInput(true);
            }}
            onConfirm={value => {
              let text = value.trim();
              if (!text) return
              if (text.length > 150) {
                text = text.substring(0, 150);
              }
              handleSendText(text);
            }}
          />
        )
      }

      {showSystemMessageModal && (
        <Modal isOpen={showSystemMessageModal} onClose={cancelSystemMessage}>
          <ModalContent>
            <>
              {systemMessageTitle !== "" && (
                <ModalHeader className="flex flex-col gap-1">
                  {systemMessageTitle}
                </ModalHeader>
              )}
              <ModalBody>
                {systemMessageContent !== "" && <p>{systemMessageContent}</p>}
              </ModalBody>
              <ModalFooter className="flex flex-wrap justify-end gap-2">
                {systemMessageButtons.length > 0 ? (
                  systemMessageButtons.map(button => (
                    <Button
                      key={`system-message-btn-${button.index}`}
                      color="primary"
                      onPress={() => {
                        completeSystemMessage(button.index);
                      }}
                    >
                      {button.label}
                    </Button>
                  ))
                ) : (
                  <Button
                    color="primary"
                    onPress={() => {
                      const { defaultIndex } = systemMessageActionRef.current;
                      completeSystemMessage(
                        typeof defaultIndex === "number" ? defaultIndex : 0
                      );
                    }}
                  >
                    {t("Confirm")}
                  </Button>
                )}
              </ModalFooter>
            </>
          </ModalContent>
        </Modal>
      )}

      {showSystemKeyboardModal && (
        <Modal isOpen={showSystemKeyboardModal} onClose={cancelSystemKeyboard}>
          <ModalContent>
            <>
              {systemKeyboardTitle !== "" && (
                <ModalHeader className="flex flex-col gap-1">
                  {systemKeyboardTitle}
                </ModalHeader>
              )}
              <ModalBody>
                {systemKeyboardDescription !== "" && (
                  <p>{systemKeyboardDescription}</p>
                )}
                <Input
                  label={t("Text")}
                  value={systemKeyboardText}
                  onValueChange={value => setSystemKeyboardText(value)}
                  maxLength={systemKeyboardMaxLength}
                  type={resolveSystemKeyboardProps().type}
                  inputMode={resolveSystemKeyboardProps().inputMode}
                />
              </ModalBody>
              <ModalFooter>
                <Button color="default" onPress={cancelSystemKeyboard}>
                  {t("Cancel")}
                </Button>
                <Button color="primary" onPress={completeSystemKeyboard}>
                  {t("Confirm")}
                </Button>
              </ModalFooter>
            </>
          </ModalContent>
        </Modal>
      )}

      {showAudio && (
        <Audio
          volume={volume}
          onClose={() => setShowAudio(false)}
          onValueChange={value => {
            setVolume(value)
            if (xPlayer) {
              xPlayer.setAudioVolumeDirect(value)
            }
          }}
        />
      )}

      {loading && <Loading loadingText={loadingText} />}

      <div id="videoHolder" style={videoHolderStyle}>
        {/* <video src="https://www.w3schools.com/html/mov_bbb.mp4" autoPlay muted loop playsInline></video> */}
      </div>
      
      <div id="canvas-container">
        <canvas id="canvas"></canvas>
      </div>
      

      <svg id="video-filters" style={{ display: "none" }}>
        <defs>
          <filter id="filter-usm">
            <feConvolveMatrix
              id="filter-usm-matrix"
              order="3"
            ></feConvolveMatrix>
          </filter>
        </defs>
      </svg>
    </>
  );
}

export default Stream;

// eslint-disable-next-line react-refresh/only-export-components
export const getStaticProps = makeStaticProperties(["common", "cloud", "settings"]);

// eslint-disable-next-line react-refresh/only-export-components
export { getStaticPaths };
