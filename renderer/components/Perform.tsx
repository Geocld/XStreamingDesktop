import { useState, useEffect } from "react";
import { useTranslation } from "next-i18next";
import { streamSize } from "../lib/streamDimensions";
import { useSettings } from "../context/userContext";

type FrameRates = { engine: string, detected?: number, input: number, output: number, display: number,
  direct?: { width: number, height: number, decode: number, dropped: number } }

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
      const effects = frameRates();
      const va = effects?.direct;
      if (!disposed) setPerformance({
        ...perf, effects, effectState: document.documentElement.dataset.frameGeneration,
        codec: video?.codec, resolution: va ? va.width + " × " + va.height : video?.resolution || perf.resolution,
        ...(va ? { fps: Math.round(va.decode), fl: String(va.dropped), decode: "--" } : {}),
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

  const resolutionText = performance.resolution;
  const mode = Number(settings.resolution);
  const target = streamSize(mode);

  const rates: FrameRates = performance.effects;
  const details = [
    target && t('resolution_target', { height: target.height }) + (mode === 1081 ? ' (HQ)' : ''),
    performance.codec,
    rates ? t('fg_stream') + ' ' + (performance.fps ?? "--") : `FPS: ${performance.fps ?? "--"}`,
    ...(rates ? [
      rates.engine,
      rates.detected !== undefined && t('fg_detected', { fps: rates.detected || '…' }),
      t('fg_input') + ' ' + rates.input,
      t('fg_output') + ' ' + rates.output,
      t('fg_display') + ' ' + rates.display,
    ] : []),
    !rates && performance.effectState === 'waiting' && t('fg_waiting'),
    !rates && performance.effectState === 'fallback' && t('fg_fallback'),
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
