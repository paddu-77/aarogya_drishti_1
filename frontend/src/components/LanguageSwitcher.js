import { useLang, LANGUAGES } from "../translations/LanguageContext";
import Icon from "./Icon";
import "./LanguageSwitcher.css";

// English / Telugu selector used in every header. Switches instantly, no reload.
function LanguageSwitcher(props) {
  const { t, language, changeLanguage } = useLang();
  function select(code) {
    changeLanguage(code);
    if (props.onChange) props.onChange(code);
  }
  return (
    <div className={"lang-switch" + (props.light ? " lang-switch-light" : "")} role="group" aria-label={t("language")}>
      <Icon name="globe" size={16} className="lang-switch-icon" />
      {LANGUAGES.map(function (l) {
        return (
          <button key={l.code} type="button" lang={l.code} className={language === l.code ? "on" : ""} aria-pressed={language === l.code}
            onClick={function () { select(l.code); }}>
            {l.label}
          </button>
        );
      })}
    </div>
  );
}
export default LanguageSwitcher;
