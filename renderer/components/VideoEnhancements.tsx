import { useEffect, useState } from "react";
import { Button, addToast, Card, CardBody, Radio, RadioGroup, Select, SelectItem, Slider, Switch } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useSettings } from "../context/userContext";
import { frameGenerators } from "../../shared/frameGeneration";
import { defaultSharpness, getSharpness, saveSharpness } from "../common/fsrSettings";
import VideoRuntimes from "./VideoRuntimes";

function LsfgControl() {
  const { t } = useTranslation("settings");
  const { settings, setSettings } = useSettings();
  const [file, setFile] = useState("");
  const ready = !!file;
  const selectedFile = (result: { path: string, status: string, lsfg4?: boolean }) =>
    result.status === "ready" ? (result.lsfg4 ? "4.0 · " : "3.1 · ") + result.path.split(/[\\/]/).pop() : "";
  const [busy, setBusy] = useState(true);
  const enabled = settings.frame_generation === "lsfg";

  useEffect(() => {
    let active = true;
    window.videoEffects.runtime("check", "lsfg").then(result => {
      if (active) setFile(selectedFile(result));
    }).catch(() => {
      if (active) addToast({ title: t("runtime_error"), color: "warning" });
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [t]);

  const choose = async () => {
    setBusy(true);
    try {
      const result = await window.videoEffects.runtime("choose", "lsfg");
      if (result.rejected) {
        addToast({ title: t("runtime_rejected", { files: window.videoEffects.metal ? "Lossless.dll" : "Lossless.dll / lsfg-vk.dll" }), color: "warning" });
      } else if (!ready && result.status === "ready") {
        setSettings({ ...settings, frame_generation: "lsfg" });
      }
      setFile(selectedFile(result));
    } catch {
      addToast({ title: t("runtime_error"), color: "warning" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-3">
      {ready && window.videoEffects.vulkan && <span className="text-sm">{file}</span>}
      <Button color="primary" variant={ready ? "light" : "solid"} isLoading={busy} onPress={choose}>
        {t(ready ? "fg_metal_replace" : "fg_metal_import")}
      </Button>
      {ready && (
        <Switch aria-label={t("fg_title")} isSelected={enabled} isDisabled={busy}
          onValueChange={on => setSettings({ ...settings, frame_generation: on ? "lsfg" : "off" })} />
      )}
    </div>
  );
}

export default function VideoEnhancements() {
  const { t } = useTranslation("settings");
  const { settings, setSettings } = useSettings();
  const [sharpness, setSharpness] = useState(defaultSharpness);
  const [modern, setModern] = useState(false);
  const [hasGenerators, setHasGenerators] = useState(false);
  const metal = hasGenerators && window.videoEffects.metal;
  const vulkan = hasGenerators && window.videoEffects.vulkan;
  const lsfgOnly = metal || vulkan;
  const windowsVulkan = hasGenerators && window.videoEffects.windowsVulkan;
  const generator = frameGenerators.find(g => g.id === settings.frame_generation && (!lsfgOnly || g.id === "lsfg"));

  useEffect(() => {
    setHasGenerators(!!window.videoEffects);
    setSharpness(getSharpness());
  }, []);

  return (
    <div className="flex flex-col gap-4">
      {hasGenerators && (
        <Card>
          <CardBody className="gap-4 p-5">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex-1 basis-64">
                <h2 className="font-semibold">{vulkan ? "LSFG · Vulkan" : metal ? "LSFG 3.1 · Metal" : t("fg_title")}</h2>
                <p className="mt-1 text-sm text-default-500">{t(vulkan ? "fg_vulkan_desc" : metal ? "fg_metal_desc" : "fg_desc")}</p>
              </div>
              {lsfgOnly ? <LsfgControl /> : <Select
                aria-label={t("fg_title")}
                className="w-full sm:max-w-xs"
                variant="bordered"
                disallowEmptySelection
                items={[{ id: "off", label: t("Disable") }, ...frameGenerators]}
                selectedKeys={[generator?.id ?? "off"]}
                onSelectionChange={keys => {
                  const value = Array.from(keys)[0];
                  if (typeof value === "string") setSettings({ ...settings, frame_generation: value });
                }}
              >
                {item => <SelectItem key={item.id}>{item.label}</SelectItem>}
              </Select>}
            </div>
            {windowsVulkan && generator?.id === "lsfg" && (
              <div className="flex flex-wrap items-center gap-4 border-t border-divider pt-4">
                <div className="flex-1 basis-64">
                  <h3 className="text-sm font-medium">{t("fg_backend")}</h3>
                  <p className="mt-1 text-sm text-default-500">{t("fg_backend_desc")}</p>
                </div>
                <RadioGroup orientation="horizontal" size="sm" aria-label={t("fg_backend")}
                  isDisabled={modern} value={modern ? "vulkan" : settings.lsfg_backend || "auto"}
                  onValueChange={value => setSettings({ ...settings, lsfg_backend: value })}>
                  <Radio value="auto">{t("Auto")}</Radio>
                  <Radio value="vulkan">Vulkan</Radio>
                  <Radio value="d3d11">Direct3D 11 · 2×</Radio>
                </RadioGroup>
              </div>
            )}
            {generator?.id === "lsfg" && (lsfgOnly || (windowsVulkan && (modern || settings.lsfg_backend !== "d3d11"))) && (
              <div className="flex flex-wrap items-center gap-4 border-t border-divider pt-4">
                <div className="flex-1 basis-64">
                  <h3 className="text-sm font-medium">{t("fg_multiplier")}</h3>
                  <p className="mt-1 text-sm text-default-500">
                    {t(vulkan && window.videoEffects.compressedVideo ? "fg_multiplier_direct_desc" : "fg_multiplier_desc")}
                  </p>
                </div>
                <RadioGroup orientation="horizontal" size="sm" aria-label={t("fg_multiplier")}
                  value={settings.metal_factor || "0"}
                  onValueChange={value => setSettings({ ...settings, metal_factor: value })}>
                  <Radio value="0">{t("Auto")}</Radio>
                  <Radio value="2">2×</Radio>
                  <Radio value="3">3×</Radio>
                  <Radio value="4">4×</Radio>
                </RadioGroup>
              </div>
            )}
            {generator && (
              <div className="flex flex-wrap items-center gap-4 border-t border-divider pt-4">
                <div className="flex-1 basis-64">
                  <h3 className="text-sm font-medium">{t("fg_rate")}</h3>
                  <p className="mt-1 text-sm text-default-500">{t("fg_rate_desc")}</p>
                </div>
                <RadioGroup
                  orientation="horizontal"
                  aria-label={t("fg_rate")}
                  value={String(settings.frame_generation_fps)}
                  onValueChange={value => setSettings({ ...settings, frame_generation_fps: value })}
                  size="sm"
                >
                  <Radio value="0">{t("Auto")}</Radio>
                  <Radio value="30">30 FPS</Radio>
                  <Radio value="60">60 FPS</Radio>
                </RadioGroup>
              </div>
            )}
          </CardBody>
        </Card>
      )}
      <Card>
        <CardBody className="gap-4 p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">{t("FSR")}</h2>
              <p className="mt-1 text-sm text-default-500">{t("FSR_desc")}</p>
            </div>
            <Switch aria-label={t("FSR")} isSelected={settings.fsr}
              onValueChange={fsr => setSettings({ ...settings, fsr })} />
          </div>
          {settings.fsr && (
            <Slider label={t("fsr_sharpness_title")} className="max-w-md"
              size="sm" minValue={0} maxValue={10} step={1} value={sharpness}
              onChange={value => {
                if (typeof value === "number") {
                  setSharpness(value);
                  saveSharpness(value);
                }
              }} />
          )}
        </CardBody>
      </Card>
      {hasGenerators && !lsfgOnly && <VideoRuntimes onVulkanDll={setModern} />}
    </div>
  );
}
