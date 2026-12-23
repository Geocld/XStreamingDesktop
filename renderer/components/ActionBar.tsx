import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next";
import {
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
} from "@heroui/react";
import Ipc from "../lib/ipc";
import { useSettings } from "../context/userContext";

const CONNECTED = 'connected';

function Options<T extends string | number>({ label, values, current, select, format, disabled }: {
  label: string;
  values: T[];
  current: T;
  select: (value: T) => void;
  format: (value: T) => string;
  disabled?: (value: T) => boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="font-medium">{label}</span>
      <div className="flex gap-1" role="group" aria-label={label}>
        {values.map(value => (
          <Button key={value} size="sm" className="flex-1 min-w-0 px-1"
            color={current === value ? "primary" : "default"}
            aria-pressed={current === value} isDisabled={disabled?.(value)}
            onPress={() => { if (current !== value) select(value); }}>
            {format(value)}
          </Button>
        ))}
      </div>
    </div>
  );
}

function ActionBar(props) {
  const { t } = useTranslation('cloud');
  const { drawerOpen, setDrawerOpen, lsfg } = props;
  const { t: setting } = useTranslation("settings");

  const { settings } = useSettings();
  const isConnected = props.connectState === CONNECTED;
  const [picture, setPicture] = useState(false);
  const inPicture = picture && isConnected && !!lsfg;
  useEffect(() => {
    if (!drawerOpen || !isConnected) setPicture(false);
  }, [drawerOpen, isConnected]);

  const closeDrawer = () => {
    setDrawerOpen(false);
  };

  const runAndClose = (callback?: () => void) => {
    closeDrawer();
    callback && callback();
  };

  const handleDisconnect = () => {
    runAndClose(props.onDisconnect);
  };

  const handleDisconnectAndPoweroff = () => {
    runAndClose(props.onDisconnectPowerOff);
  }

  const handleTogglePerformance = () => {
    runAndClose(props.onTogglePerformance);
  };

  const handleDisplay = () => {
    runAndClose(props.onDisplay);
  };

  const handleAudio = () => {
    runAndClose(props.onAudio);
  };

  const handleMic = () => {
    runAndClose(props.onMic);
  };

  const handleText = () => {
    runAndClose(props.onText);
  };

  const handlePressNexus = () => {
    runAndClose(props.onPressNexus);
  };

  const handleLongPressNexus = () => {
    runAndClose(props.onLongPressNexus);
  };

  const handleToggleFullscreen = () => {
    runAndClose(() => {
      Ipc.send('app', 'toggleFullscreen')
    });
  }

  return (
    <div id="actionBar" hidden={drawerOpen}>
      <Button
        variant="bordered"
        size="sm"
        style={{ color: '#fff' }}
        onPress={() => setDrawerOpen(true)}
      >
        {t("Menu")}
      </Button>

      <Drawer
        isOpen={drawerOpen}
        onOpenChange={setDrawerOpen}
        placement="right"
        size="xs"
        classNames={{ wrapper: "z-[110]", backdrop: "z-[110]", base: "z-[110]" }}
      >
        <DrawerContent className="h-[100dvh] max-h-[100dvh] overflow-hidden text-sm">
          <>
            <DrawerBody className="h-full min-h-0 overflow-hidden p-0">
              <div data-stream-menu="right" className="flex h-full min-h-0 flex-col">
                {inPicture && (
                  <div className="flex shrink-0 items-center gap-3 border-b border-divider p-3">
                    <Button size="sm" variant="flat" onPress={() => setPicture(false)}>
                      <span aria-hidden="true">‹</span>{t("common:Back")}
                    </Button>
                    <span className="font-semibold">{t("Display settings")}</span>
                  </div>
                )}
                <div key={inPicture ? "picture" : "menu"} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3">
                  {inPicture ? (
                    <div className="flex flex-col gap-5 pb-3">
                      {!!lsfg.models?.length && (
                        <Options label="LSFG" values={["3.1", "4.0"]} current={lsfg.model}
                          select={lsfg.setModel} format={String}
                          disabled={version => !lsfg.models.includes(version)} />
                      )}
                      {lsfg.setFactor && (
                        <Options label={setting("fg_multiplier")} values={[0, 2, 3, 4]}
                          current={lsfg.factor} select={lsfg.setFactor}
                          format={n => n ? n + "×" : setting("Auto")} />
                      )}
                      <Options label={setting("fg_rate")} values={[0, 30, 60]}
                        current={lsfg.fps} select={lsfg.setInputRate}
                        format={n => n ? n + " FPS" : setting("Auto")} />
                      {lsfg.setFlow && (
                        <Options label={setting("fg_flow")} values={[0, 75, 100]}
                          current={lsfg.flow} select={lsfg.setFlow}
                          format={n => n ? n + "%" : setting("Auto")} />
                      )}
                      <Button size="sm" variant="flat" onPress={handleDisplay}>
                        {t("Picture adjustments")}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 pb-3">
                      {
                        isConnected && (
                          <Button size="sm" variant="flat" className="justify-center" onPress={handleTogglePerformance}>
                            {t("Toggle Performance")}
                          </Button>
                        )
                      }

                      {isConnected && (
                        <Button size="sm" variant="flat" onPress={lsfg ? () => setPicture(true) : handleDisplay}>
                          {t("Display settings")}{lsfg && <span aria-hidden="true">›</span>}
                        </Button>
                      )}

                      {
                        isConnected && settings.enable_audio_control && (
                          <Button size="sm" variant="flat" className="justify-center" onPress={handleAudio}>
                            {t("Audio settings")}
                          </Button>
                        )
                      }

                      {
                        isConnected && (
                          <Button size="sm" variant="flat" className="justify-center" onPress={handleMic}>
                            {props.openMicro ? t("Close Mic") : t("Open Mic")}
                          </Button>
                        )
                      }

                      {
                        (isConnected && props.type !== 'cloud') && (
                          <Button size="sm" variant="flat" className="justify-center" onPress={handleText}>
                            {t("Send text")}
                          </Button>
                        )
                      }

                      {
                        isConnected && (
                          <Button size="sm" variant="flat" className="justify-center" onPress={handlePressNexus}>
                            {t("Press Nexus")}
                          </Button>
                        )
                      }

                      {
                        (isConnected && props.type !== 'cloud') && (
                          <Button size="sm" variant="flat" className="justify-center" onPress={handleLongPressNexus}>
                            {t("Long press Nexus")}
                          </Button>
                        )
                      }

                      <Button size="sm" variant="flat" className="justify-center" onPress={handleToggleFullscreen}>
                        {t("Toggle fullscreen")}
                      </Button>
                    </div>
                  )}
                </div>

                <div
                  className="shrink-0 border-t border-default-200 bg-content1 p-3"
                  style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}
                >
                  <div className="flex flex-col gap-3">
                    {
                      (isConnected && settings.power_on && props.type !== 'cloud') && (
                        <Button
                          size="sm"
                          color="danger"
                          variant="flat"
                          className="justify-center"
                          onPress={handleDisconnectAndPoweroff}
                        >
                          {t("Disconnect and power off")}
                        </Button>
                      )
                    }

                    <Button
                      size="sm"
                      color="danger"
                      className="justify-center"
                      onPress={handleDisconnect}
                    >
                      {t("Disconnect")}
                    </Button>
                  </div>
                </div>
              </div>
            </DrawerBody>
          </>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

export default ActionBar;
