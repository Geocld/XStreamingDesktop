import { useCallback, useEffect, useState } from "react";
import { Button, Card, CardBody, addToast } from "@heroui/react";
import { useTranslation } from "next-i18next";
import type { Engine, RuntimeInfo } from "../../main/videoRuntimes";

function RuntimeRow({ engine, label }: { engine: Engine, label: string }) {
  const { t } = useTranslation("settings");
  const [info, setInfo] = useState<RuntimeInfo>();
  const [busy, setBusy] = useState(false);
  const files = engine === "lsfg" ? "Lossless.dll" : "libxess_fg.dll + libxell.dll";

  const update = useCallback(async (action: "check" | "choose" | "reset") => {
    setBusy(true);
    try {
      const result = await window.videoEffects.runtime(action, engine);
      setInfo(result);
      if (result.rejected) addToast({ title: t(window.videoEffects.metal ? "fg_metal_desc" : "runtime_rejected", { files }), color: "warning" });
    } catch {
      addToast({ title: t("runtime_error"), color: "warning" });
    } finally {
      setBusy(false);
    }
  }, [engine, files, t]);

  useEffect(() => { void update("check"); }, [update]);

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-divider py-3">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{label}</span>
          <span role="status" className={info?.status === "ready" ? "text-success text-sm" : "text-warning text-sm"}>
            {info && t("runtime_" + info.status)}
          </span>
        </div>
        <div className="text-sm text-default-500 break-all select-text">{files}</div>
        {info?.path && <div className="text-xs text-default-500 break-all select-text">{info.path}</div>}
      </div>
      <div className="flex flex-wrap gap-1">
        {info?.custom && <Button size="sm" variant="light" isDisabled={busy}
          onPress={() => update("reset")}>{t("runtime_reset")}</Button>}
        <Button size="sm" variant="flat" isLoading={busy} onPress={() => update("check")}>
          {t("runtime_check")}
        </Button>
        <Button size="sm" variant="flat" color="primary" isDisabled={busy}
          onPress={() => update("choose")}>{t(engine === "lsfg" ? "runtime_file" : "runtime_folder")}</Button>
      </div>
    </div>
  );
}

export default function VideoRuntimes() {
  const { t } = useTranslation("settings");
  return (
    <Card>
      <CardBody className="p-5">
        <details>
          <summary tabIndex={0} className="cursor-pointer font-semibold">{t("runtime_title")}</summary>
          <div className="mt-4">
            {!window.videoEffects.metal && <RuntimeRow engine="intel" label="Intel XeFG 2×" />}
            <RuntimeRow engine="lsfg" label="Lossless Scaling · LSFG 2×" />
            {!window.videoEffects.metal && <RuntimeRow engine="cuda" label="CUDA XeMFG 2× / 4× / 6×" />}
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
