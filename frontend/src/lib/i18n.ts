/**
 * i18next setup. Every user-facing string lives in src/locales/<lang>/*.json;
 * keys are type-checked (see src/types/i18next.d.ts). Adding Spanish, Catalan
 * or French means adding a folder here, not touching components.
 */
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import admin from "@/locales/en/admin.json";
import auth from "@/locales/en/auth.json";
import common from "@/locales/en/common.json";
import courses from "@/locales/en/courses.json";
import home from "@/locales/en/home.json";
import me from "@/locales/en/me.json";
import pages from "@/locales/en/pages.json";
import prediction from "@/locales/en/prediction.json";
import races from "@/locales/en/races.json";
import settings from "@/locales/en/settings.json";

export const defaultNS = "common";

export const resources = {
  en: { common, auth, home, pages, settings, races, me, admin, courses, prediction },
} as const;

void i18next.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  supportedLngs: ["en"],
  ns: Object.keys(resources.en),
  defaultNS,
  resources,
  interpolation: { escapeValue: false }, // React already escapes.
  returnNull: false,
  initAsync: false,
});

export default i18next;
