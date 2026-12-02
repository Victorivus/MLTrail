import { XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import type { MyResult } from "@/lib/api/schema";

import { ManualResultForm } from "./manual-result-form";

/** Edits a result the user added by hand (it has no race page to go to). */
export function ManualResultDialog({
  result,
  open,
  onOpenChange,
  onDelete,
}: {
  result: MyResult;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Closes the form and asks to confirm the deletion. */
  onDelete: () => void;
}) {
  const { t } = useTranslation("me");
  const close = () => onOpenChange(false);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-stone-950/45 backdrop-blur-[2px] duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed inset-x-0 top-0 z-50 mx-auto flex max-h-dvh w-full max-w-xl flex-col bg-background shadow-2xl duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 sm:top-[6vh] sm:max-h-[88vh] sm:rounded-2xl sm:border">
          <div className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-6">
            <div className="space-y-1">
              <Dialog.Title className="font-display text-2xl font-bold">
                {t("results.manual.editTitle")}
              </Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">
                {t("results.manual.editDescription")}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("results.manual.cancel")}
              >
                <XIcon aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-5 sm:px-6">
            <ManualResultForm
              result={result}
              onSaved={close}
              onCancel={close}
              onDelete={() => {
                close();
                onDelete();
              }}
            />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
