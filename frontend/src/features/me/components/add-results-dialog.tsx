import { XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { ResultSearch, type ResultSearchProps } from "./result-search";

/** "Add results": the name search, in a dialog over the profile. */
export function AddResultsDialog({
  open,
  onOpenChange,
  ...search
}: ResultSearchProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("me");
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-stone-950/45 backdrop-blur-[2px] duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed inset-x-0 top-0 z-50 mx-auto flex max-h-dvh w-full max-w-2xl flex-col bg-background shadow-2xl duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 sm:top-[6vh] sm:max-h-[88vh] sm:rounded-2xl sm:border">
          <div className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-6">
            <div className="space-y-1">
              <Dialog.Title className="font-display text-2xl font-bold">
                {t("results.dialog.title")}
              </Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">
                {t("results.dialog.description")}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("results.dialog.done")}
              >
                <XIcon aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-4 sm:px-6">
            <ResultSearch {...search} framed={false} />
          </div>
          <div className="flex justify-end border-t px-5 py-3 sm:px-6">
            <Dialog.Close asChild>
              <Button type="button">{t("results.dialog.done")}</Button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
