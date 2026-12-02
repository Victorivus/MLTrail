import i18next from "i18next";

const names = new Map<string, Intl.DisplayNames>();

/** "FR" → "France" in the active language; the code itself if unknown. */
export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  const locale = i18next.resolvedLanguage ?? "en";
  let display = names.get(locale);
  if (!display) {
    display = new Intl.DisplayNames([locale], { type: "region" });
    names.set(locale, display);
  }
  try {
    return display.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}
