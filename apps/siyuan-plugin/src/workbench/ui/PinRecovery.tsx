import { useLocale } from "../../shared/i18n/react";
import { t } from "../../shared/i18n/runtime";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import type { WorkbenchState } from "../model/state";

export function PinRecovery({
  pinStatus,
  reloadPins,
}: Pick<WorkbenchState, "pinStatus" | "reloadPins">) {
  useLocale();
  if (pinStatus === "loading") return <span role="status">{t("pins.loading")}</span>;
  if (pinStatus !== "loadFailed" && pinStatus !== "saveFailed" && pinStatus !== "reloadFailed")
    return null;
  return (
    <>
      <span className="text-destructive" role="alert">
        {t(`pins.${pinStatus}`)}
      </span>
      {pinStatus === "loadFailed" ? (
        <Button variant="outline" size="sm" onClick={reloadPins}>
          {t("pins.retry")}
        </Button>
      ) : (
        <Dialog>
          <DialogTrigger render={<Button variant="outline" size="sm" />}>
            {t("pins.reload")}
          </DialogTrigger>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{t("pins.reloadTitle")}</DialogTitle>
              <DialogDescription>{t("pins.reloadDescription")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>{t("text.cancel")}</DialogClose>
              <Button variant="destructive" onClick={reloadPins}>
                {t("pins.confirmReload")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
