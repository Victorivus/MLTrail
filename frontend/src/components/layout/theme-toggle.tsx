import { MonitorIcon, MoonIcon, SunIcon, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { THEME_PREFERENCES, useTheme, type ThemePreference } from "@/lib/theme/theme";
import { cn } from "@/lib/utils";

const THEME_ICONS: Record<ThemePreference, LucideIcon> = {
  light: SunIcon,
  dark: MoonIcon,
  system: MonitorIcon,
};

function isPreference(value: string): value is ThemePreference {
  return (THEME_PREFERENCES as readonly string[]).includes(value);
}

/** Light / Dark / System as radio items, for use inside any dropdown menu. */
export function ThemeRadioItems() {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  return (
    <>
      <DropdownMenuLabel>{t("theme.label")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={preference}
        onValueChange={(value) => {
          if (isPreference(value)) setPreference(value);
        }}
      >
        {THEME_PREFERENCES.map((option) => {
          const Icon = THEME_ICONS[option];
          return (
            <DropdownMenuRadioItem
              key={option}
              value={option}
              onSelect={(event) => event.preventDefault()}
            >
              <Icon aria-hidden />
              {t(`theme.${option}`)}
            </DropdownMenuRadioItem>
          );
        })}
      </DropdownMenuRadioGroup>
    </>
  );
}

/** A segmented Light / Dark / System control (for the mobile menu). */
export function ThemeSegmented() {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label={t("theme.label")}
      className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
    >
      {THEME_PREFERENCES.map((option) => {
        const Icon = THEME_ICONS[option];
        const checked = preference === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => setPreference(option)}
            className={cn(
              "flex h-9 items-center justify-center gap-1.5 rounded-md text-[0.8125rem] font-medium transition-colors",
              checked
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {t(`theme.${option}`)}
          </button>
        );
      })}
    </div>
  );
}
