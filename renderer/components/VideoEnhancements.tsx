import { useEffect, useState } from "react";
import { Card, CardBody, Radio, RadioGroup, Select, SelectItem, Slider, Switch } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useSettings } from "../context/userContext";
import { frameGenerators } from "../../shared/frameGeneration";
import { defaultSharpness, getSharpness, saveSharpness } from "../common/fsrSettings";
import VideoRuntimes from "./VideoRuntimes";

export default function VideoEnhancements() {
  const { t } = useTranslation("settings");
  const { settings, setSettings } = useSettings();
  const [sharpness, setSharpness] = useState(defaultSharpness);
  const [hasGenerators, setHasGenerators] = useState(false);
  const metal = hasGenerators && window.videoEffects.metal;
  const generators = metal ? frameGenerators.filter(g => g.id === "lsfg") : frameGenerators;
  const generator = generators.find(g => g.id === settings.frame_generation);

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
                <h2 className="font-semibold">{t("fg_title")}</h2>
                <p className="mt-1 text-sm text-default-500">{t(metal ? "fg_metal_desc" : "fg_desc")}</p>
              </div>
              <Select
                aria-label={t("fg_title")}
                className="w-full sm:max-w-xs"
                variant="bordered"
                disallowEmptySelection
                items={[{ id: "off", label: t("Disable") }, ...generators]}
                selectedKeys={[generator?.id ?? "off"]}
                onSelectionChange={keys => {
                  const value = Array.from(keys)[0];
                  if (typeof value === "string") setSettings({ ...settings, frame_generation: value });
                }}
              >
                {item => <SelectItem key={item.id}>{item.label}</SelectItem>}
              </Select>
            </div>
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
      {hasGenerators && <VideoRuntimes />}
    </div>
  );
}
