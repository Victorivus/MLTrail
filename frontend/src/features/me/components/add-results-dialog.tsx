import { PenLineIcon, SearchIcon, XIcon } from "lucide-react";
import { Dialog, Tabs } from "radix-ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { ManualResultForm } from "./manual-result-form";
import { ResultSearch, type ResultSearchProps } from "./result-search";

type Mode = "search" | "manual";

const TAB =
  "inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs [&_svg]:size-4";

/** "Add results": the name search, or a form for a race MLTrail doesn't import. */
export function AddResultsDialog({
  open,
  onOpenChange,
  ...search
}: ResultSearchProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("me");
  const [mode, setMode] = useState<Mode>("search");

  function setOpen(next: boolean) {
    // Each opening starts on the search.
    if (!next) setMode("search");
    onOpenChange(next);
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-stone-950/45 backdrop-blur-[2px] duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed inset-x-0 top-0 z-50 mx-auto flex max-h-dvh w-full max-w-2xl flex-col bg-background shadow-2xl duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 sm:top-[6vh] sm:max-h-[88vh] sm:rounded-2xl sm:border">
          <Tabs.Root
            value={mode}
            onValueChange={(value) => setMode(value as Mode)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-6">
              <div className="space-y-1">
                <Dialog.Title className="font-display text-2xl font-bold">
                  {t("results.dialog.title")}
                </Dialog.Title>
                <Dialog.Description className="text-sm text-muted-foreground">
                  {mode === "search"
                    ? t("results.dialog.description")
                    : t("results.dialog.manualDescription")}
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
            <Tabs.List
              aria-label={t("results.dialog.modes")}
              className="mx-5 mt-4 flex gap-1 rounded-lg bg-muted p-1 sm:mx-6"
            >
              <Tabs.Trigger value="search" className={TAB}>
                <SearchIcon aria-hidden />
                {t("results.dialog.searchTab")}
              </Tabs.Trigger>
              <Tabs.Trigger value="manual" className={TAB}>
                <PenLineIcon aria-hidden />
                {t("results.dialog.manualTab")}
              </Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content
              value="search"
              className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-4 focus-visible:outline-none sm:px-6"
            >
              <ResultSearch {...search} framed={false} />
              <p className="mt-6 border-t pt-4 text-center text-sm text-muted-foreground">
                {t("results.dialog.cantFind")}{" "}
                <Button
                  type="button"
                  variant="link"
                  className="text-sm"
                  onClick={() => setMode("manual")}
                >
                  {t("results.dialog.addManually")}
                </Button>
              </p>
            </Tabs.Content>
            <Tabs.Content
              value="manual"
              className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-5 focus-visible:outline-none sm:px-6"
            >
              <ManualResultForm onSaved={() => setOpen(false)} onCancel={() => setOpen(false)} />
            </Tabs.Content>
            {/* The form has its own buttons. */}
            {mode === "search" ? (
              <div className="flex justify-end border-t px-5 py-3 sm:px-6">
                <Dialog.Close asChild>
                  <Button type="button">{t("results.dialog.done")}</Button>
                </Dialog.Close>
              </div>
            ) : null}
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
