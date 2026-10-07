import { useTranslation } from "react-i18next";

import type { EventOut } from "@/lib/api/schema";

interface Named {
  name: string | null;
  surname: string | null;
}

/** "Victor GARCIA", as results sheets print it (given name, then surname). */
export function runnerName({ name, surname }: Named): string {
  return [name, surname].filter(Boolean).join(" ") || "—";
}

/** "UTMB Mont-Blanc 2024". */
export function useEventLabel() {
  const { t } = useTranslation("me");
  return (event: Pick<EventOut, "name" | "year">) =>
    t("eventYear", { event: event.name, year: event.year });
}
