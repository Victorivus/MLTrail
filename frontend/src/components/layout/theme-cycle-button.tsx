import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { THEME_PREFERENCES, useTheme } from "@/lib/theme/theme";
import { cn } from "@/lib/utils";

const ICONS = { light: SunIcon, dark: MoonIcon, system: MonitorIcon } as const;

/**
 * One button that cycles Light → Dark → System. Used on the auth screens,
 * which have no user menu; deliberately free of Radix so /login stays light.
 */
export function ThemeCycleButton({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  const Icon = ICONS[preference];
  const next =
    THEME_PREFERENCES[(THEME_PREFERENCES.indexOf(preference) + 1) % THEME_PREFERENCES.length] ??
    "system";

  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn("text-muted-foreground", className)}
      onClick={() => setPreference(next)}
      aria-label={t("theme.cycle", { current: t(`theme.${preference}`) })}
      title={t("theme.cycle", { current: t(`theme.${preference}`) })}
    >
      <Icon className="size-[1.125rem]" aria-hidden />
    </Button>
  );
}
