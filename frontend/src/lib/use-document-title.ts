import { useEffect } from "react";
import { useTranslation } from "react-i18next";

/** Sets the tab title to "<page> · MLTrail". */
export function useDocumentTitle(title: string | undefined): void {
  const { t } = useTranslation();
  const appName = t("appName");
  useEffect(() => {
    document.title = title ? `${title} · ${appName}` : appName;
  }, [title, appName]);
}
