import { createContext, useContext, useEffect, useState } from "react";
import en from "./en";
import te from "./te";
import { setDateLocale } from "../services/labels";

const LanguageContext = createContext(null);
// Feature modules (translations/modules/*.js) export { en: {...}, te: {...} } and are merged into the main dictionaries
const modules = import.meta.glob("./modules/*.js", { eager: true });
Object.keys(modules).forEach(function (k) {
  const m = modules[k].default || {};
  Object.assign(en, m.en || {});
  Object.assign(te, m.te || {});
});
const dictionaries = { en: en, te: te };
export const LANGUAGES = [{ code: "en", label: "English" }, { code: "te", label: "తెలుగు" }];

function dateLocaleFor(lang) { return lang === "te" ? "te-IN" : "en-IN"; }

function initialLanguage() {
  const saved = localStorage.getItem("ad_lang");
  const lang = dictionaries[saved] ? saved : "en";
  setDateLocale(dateLocaleFor(lang));
  return lang;
}

export function LanguageProvider(props) {
  const [language, setLanguage] = useState(initialLanguage);

  useEffect(function () {
    document.documentElement.lang = language;
  }, [language]);

  function changeLanguage(lang) {
    if (!dictionaries[lang]) return;
    // The date locale must change before the re-render, otherwise dates render in the previous language
    setDateLocale(dateLocaleFor(lang));
    setLanguage(lang);
    localStorage.setItem("ad_lang", lang);
  }

  // t("key", { name: "x" }) returns translated text with {name} replaced.
  // Falls back to English, then to the key itself, so a missing translation is visible but never blank.
  function t(key, vars) {
    let text = dictionaries[language][key];
    if (text === undefined) text = en[key];
    if (text === undefined) return key;
    if (vars) Object.keys(vars).forEach(function (k) { text = text.split("{" + k + "}").join(vars[k]); });
    return text;
  }
  // tv("st", "IN_PROGRESS") -> t("st.IN_PROGRESS") or a readable fallback for stored codes without a translation
  function tv(prefix, value) {
    if (value === null || value === undefined || value === "") return "-";
    const key = prefix + "." + value;
    const text = dictionaries[language][key] || en[key];
    return text || String(value).replace(/_/g, " ");
  }

  return <LanguageContext.Provider value={{ language: language, changeLanguage: changeLanguage, t: t, tv: tv }}>{props.children}</LanguageContext.Provider>;
}
export function useLang() { return useContext(LanguageContext); }
