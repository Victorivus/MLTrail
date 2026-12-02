import i18next from "i18next";

/** A file size for upload messages: "840 kB", "12.4 MB". */
export function formatBytes(
  bytes: number,
  locale: string = i18next.resolvedLanguage ?? "en",
): string {
  const megabytes = bytes / (1024 * 1024);
  const [value, unit] = megabytes >= 1 ? [megabytes, "megabyte"] : [bytes / 1024, "kilobyte"];
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value);
}
