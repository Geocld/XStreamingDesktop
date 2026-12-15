import { useState, useEffect } from "react";
import { useTranslation } from "next-i18next";
import { useSettings } from "../context/userContext";

type FrameRates = { engine: string, input: number, output: number, display: number, detected?: number }

function frameRates(): FrameRates | undefined {
  const raw = document.getElementById("video-effects")?.dataset.rates;
  return raw ? JSON.parse(raw) : undefined;
}

async function negotiatedVideo(peer?: RTCPeerConnection) {
  const stats = await peer?.getStats();
  let codec = "", resolution = "";
  stats?.forEach((report) => {
    if (report.type !== "inbound-rtp" || report.kind !== "video") return;
    if (report.frameWidth && report.frameHeight) resolution = report.frameWidth + " × " + report.frameHeight;
    const format = stats.get(report.codecId);
    codec = format?.mimeType?.replace(/^video\//i, "") || "";
    const profile = format?.sdpFmtpLine?.match(/profile-level-id=([0-9a-f]{4})/i)?.[1]?.toLowerCase();
    if (codec.toUpperCase() === "H264" && profile) {
      const name = { "64": "High", "4d": "Main", "42": (parseInt(profile.slice(2), 16) & 0x40)
        ? "Constrained Baseline" : "Baseline" }[profile.slice(0, 2)];
      if (name) codec = "H.264 " + name;
    }
  });
  return { codec, resolution };
}

function Perform({ xPlayer, connectState }) {
  const { t } = useTranslation('cloud');
  const { settings } = useSettings();
  const [performance, setPerformance] = useState<any>({});
  const [isLight, setIslight] = useState(false);

  useEffect(() => {
    const localTheme = localStorage.getItem('theme');
    if (localTheme === 'xbox-light') {
      setIslight(true)
    }

    if (!xPlayer?.getStreamState || connectState !== "connected") return;
    let disposed = false;
    const update = async () => {
      const [perf, video] = await Promise.all([
        xPlayer.getStreamState(),
        negotiatedVideo(xPlayer._webrtcClient).catch(() => undefined),
      ]);
      if (!disposed) setPerformance({
        ...perf, effects: frameRates(), effectState: document.documentElement.dataset.frameGeneration,
        codec: video?.codec, resolution: video?.resolution || perf.resolution,
      });
    };
    const refresh = () => update().catch(() => { /* peer disconnected */ });
    refresh();
    const perfInterval = setInterval(refresh, 2000);
    return () => {
      disposed = true;
      clearInterval(perfInterval);
    };
  }, [xPlayer, connectState]);

  let resolutionText = '';
  if (performance.resolution) {
    resolutionText = performance.resolution;
    if (settings.resolution === 1081) {
      resolutionText = resolutionText + '(HQ)';
    }
  }

  const rates: FrameRates = performance.effects;
  const details = [
    Number(settings.resolution) === 1440 && t("resolution_target", { height: 1440 }),
    performance.codec,
    t("fg_stream") + " " + (performance.fps ?? "--"),
    !rates && performance.effectState === 'waiting' && t('fg_waiting'),
    !rates && performance.effectState === 'fallback' && t('fg_fallback'),
    ...(rates ? [
      rates.engine,
      rates.detected !== undefined && t("fg_detected", { fps: rates.detected || '…' }),
      t("fg_input") + " " + rates.input,
      t("fg_output") + " " + rates.output,
      t("fg_display") + " " + rates.display,
    ] : []),
  ].filter(Boolean);

  return (
    <>
      {
        settings.performance_style ? (
          <div id="performances-x" className="flex flex-row justify-center w-full">
            <span className={isLight ? "performance-x-wrap-light" : "performance-x-wrap"}>
              <span className="text-xs">
                {resolutionText || "--"} | &nbsp;
              </span>
              <span className="text-xs">
                {t("RTT")}: {performance.rtt || "--"} | &nbsp;
              </span>
              <span className="text-xs">
                {t("JIT")}: {performance.jit || "--"} | &nbsp;
              </span>
              {details.map(line => <span key={line} className="text-xs whitespace-nowrap">{line} | &nbsp;</span>)}
              <span className="text-xs">
                {t("FD")}: {performance.fl || "--"} | &nbsp;
              </span>
              <span className="text-xs">
                {t("PL")}: {performance.pl || "--"} | &nbsp;
              </span>
              <span className="text-xs">
                {t("Bitrate")}: {performance.br || "--"} | &nbsp;
              </span>
              <span className="text-xs">
                {t("DT")}: {performance.decode || "--"}
              </span>
            </span>
          </div>
        ) : (
          <div id="performances">
            <div className="px-1 text-sm">
              {t("Resolution")}: {resolutionText || "--"}
            </div>
            <div className="px-1 text-sm">
              {t("RTT")}: {performance.rtt || "--"}
            </div>
            <div className="px-1 text-sm">
              {t("JIT")}: {performance.jit || "--"}
            </div>
            {details.map(line => <div key={line} className="px-1 text-sm">{line}</div>)}
            <div className="px-1 text-sm">
              {t("FD")}: {performance.fl || "--"}
            </div>
            <div className="px-1 text-sm">
              {t("PL")}: {performance.pl || "--"}
            </div>
            <div className="px-1 text-sm">
              {t("Bitrate")}: {performance.br || "--"}
            </div>
            <div className="px-1 text-sm">
              {t("DT")}: {performance.decode || "--"}
            </div>
          </div>
        )
      }
    </>
  );
}

export default Perform;
