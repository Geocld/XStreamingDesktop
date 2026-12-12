import { useState, useEffect } from "react";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Button,
  Slider,
} from "@heroui/react";
import { useTranslation } from "next-i18next";
import { defaultSharpness, getSharpness, saveSharpness } from "../common/fsrSettings";

function FSRDisplay(props) {
  const { t } = useTranslation('cloud');

  const [sharpness, setSharpness] = useState(defaultSharpness);

  useEffect(() => { setSharpness(getSharpness()); }, []);

  const update = (value: number) => {
    setSharpness(value);
    props.onValueChange?.({ sharpness: value });
  };

  const handleClose = () => {
    props.onClose && props.onClose();
  };

  const handleReset = () => update(defaultSharpness);

  const handleConfirm = () => {
    saveSharpness(sharpness);
    props.onClose && props.onClose();
  };

  return (
    <Modal isOpen={true} className="z-100" onClose={handleClose}>
      <ModalContent>
        <>
          <ModalHeader className="flex flex-col gap-1">{t('Display')}</ModalHeader>
          <ModalBody>
            <Slider
              label={t("Sharpness")}
              step={1}
              maxValue={10}
              minValue={0}
              value={sharpness}
              className="max-w-md"
              onChange={value => { if (typeof value === "number") update(value); }}
            />

          </ModalBody>
          <ModalFooter>
            <Button color="default" onPress={handleReset}>
              {t("Reset")}
            </Button>
            <Button color="primary" onPress={handleConfirm}>
              {t("Confirm")}
            </Button>
          </ModalFooter>
        </>
      </ModalContent>
    </Modal>
  );
}

export default FSRDisplay;
