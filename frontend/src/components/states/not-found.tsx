import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { TopoPattern } from "@/components/brand/topo-pattern";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** 404. `fullPage` for unknown URLs; inline inside the app shell otherwise. */
export function NotFound({ fullPage = false }: { fullPage?: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "relative isolate flex flex-col items-center justify-center overflow-hidden px-6 text-center",
        fullPage ? "min-h-dvh" : "rounded-2xl border border-dashed py-20",
      )}
    >
      <TopoPattern className="absolute inset-0 -z-10 size-full text-topo opacity-[0.09]" />
      <p className="num text-sm font-semibold tracking-[0.2em] text-terracotta">
        {t("states.notFound.code")}
      </p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">
        {t("states.notFound.title")}
      </h1>
      <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
        {t("states.notFound.description")}
      </p>
      <Button asChild className="mt-8">
        <Link to="/">
          <ArrowLeftIcon aria-hidden />
          {t("actions.goHome")}
        </Link>
      </Button>
    </div>
  );
}
