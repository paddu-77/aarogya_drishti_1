import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";
import Header from "./Header";
import OfflineBanner from "./OfflineBanner";
import PwaManager from "./PwaManager";
import { useLang } from "../translations/LanguageContext";
import "./Layout.css";

function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(function () { return localStorage.getItem("ad_sidebar") === "1"; });
  const [narrow, setNarrow] = useState(function () { return typeof window !== "undefined" && window.innerWidth <= 980; });
  const { t } = useLang();

  useEffect(function () {
    function onResize() { setNarrow(window.innerWidth <= 980); }
    window.addEventListener("resize", onResize);
    return function () { window.removeEventListener("resize", onResize); };
  }, []);

  useEffect(function () {
    localStorage.setItem("ad_sidebar", collapsed ? "1" : "0");
  }, [collapsed]);

  return (
    <div className={"shell" + (collapsed ? " is-collapsed" : "")}>
      <a className="sr-only" href="#main-content">{t("skipToContent")}</a>
      {menuOpen && <button type="button" className="shell-backdrop" aria-label={t("close")} onClick={function () { setMenuOpen(false); }}></button>}
      <Sidebar open={menuOpen} collapsed={collapsed && !narrow} onClose={function () { setMenuOpen(false); }} />
      <div className="shell-main">
        <Header
          menuOpen={menuOpen}
          collapsed={collapsed}
          onMenu={function () { setMenuOpen(!menuOpen); }}
          onCollapse={function () { setCollapsed(!collapsed); }}
        />
        <main id="main-content" className="layout-content">
          <OfflineBanner />
          <PwaManager />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
export default Layout;
