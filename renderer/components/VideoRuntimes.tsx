import { useCallback, useEffect, useState } from "react";
import { Button, Card, CardBody, addToast } from "@heroui/react";
import { useTranslation } from "next-i18next";
import type { Engine, RuntimeInfo } from "../../main/videoRuntimes";

type LsfgProps = { onVulkanDll?: (value: boolean) => void }

function RuntimeRow({ engine, label, onVulkanDll }: { engine: Engine, label: string } & LsfgProps) {
  const { t } = useTranslation("settings");
  const [info, setInfo] = useState<RuntimeInfo>();
  const [busy, setBusy] = useState(false);
  const files = engine === "lsfg" ? "Lossless.dll / lsfg-vk.dll" : "libxess_fg.dll + libxell.dll";

  const update = useCallback(async (action: "check" | "choose" | "reset") => {
    setBusy(true);
    try {
      const result = await window.videoEffects.runtime(action, engine);
      setInfo(result);
      onVulkanDll?.(!!result.lsfg4 || /lsfg-vk\.dll$/i.test(result.path));
      if (result.rejected) addToast({ title: t("runtime_rejected", { files }), color: "warning" });
    } catch {
      addToast({ title: t("runtime_error"), color: "warning" });
    } finally {
      setBusy(false);
    }
  }, [engine, files, t, onVulkanDll]);

  useEffect(() => { void update("check"); }, [update]);

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-divider py-3">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{label}{engine === "lsfg" && info?.status === "ready" && (info.lsfg4 ? " 4.0" : " 3.1")}</span>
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

export default function VideoRuntimes({ onVulkanDll }: LsfgProps) {
  const { t } = useTranslation("settings");
  return (
    <Card>
      <CardBody className="p-5">
        <details>
          <summary tabIndex={0} className="cursor-pointer font-semibold">{t("runtime_title")}</summary>
          <div className="mt-4">
            <RuntimeRow engine="intel" label="Intel XeFG 2×" />
            <RuntimeRow engine="lsfg" onVulkanDll={onVulkanDll} label="Lossless Scaling · LSFG" />
            <RuntimeRow engine="cuda" label="CUDA XeMFG 2× / 4× / 6×" />
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
