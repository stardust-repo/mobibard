/* MobiBard → 모비비츠 연결
 * MobibardBeatsLink.open(payload) 로 모비비츠를 새 창으로 열고 지금 곡을 넘겨준다.
 * payload: { title, mml, instruments: [최대 6개], chartParts?: [6개 참거짓], sourceLabel? }
 *   instruments 값: 모비바드 악기 id("flute"), 기본 음원 프리셋 번호(0~14) 또는 "0:n",
 *                   사용자 사운드폰트의 GM 악기는 "gm:뱅크:프로그램"(모비비츠가 마비노기 악기로 바꾼다).
 * 같은 출처면 localStorage 로 바로 읽고, 그렇지 못하면(용량 초과 · file://) 새 창의 준비 신호를 받아 postMessage 로 보낸다.
 * 받는 쪽: mobibeats/js/game.js 의 readHandoff().
 */
(function () {
  "use strict";
  const KEY = "mobibard.mobibeats.handoff";

  // 지금 페이지의 언어(html lang)를 모비비츠에도 넘긴다.
  function pageLanguage() {
    const raw = String(document.documentElement.lang || "").toLowerCase();
    if (raw.startsWith("zh-hant") || raw === "zh-tw") return "zh-TW";
    if (raw.startsWith("zh")) return "zh-CN";
    return ["ko", "ja", "en"].find(code => raw === code || raw.startsWith(`${code}-`)) || "";
  }

  function beatsUrl() {
    const url = new URL("../mobibeats/", window.location.href);
    const lang = pageLanguage();
    if (lang) url.searchParams.set("lang", lang);
    return url.href;
  }

  function open(payload) {
    if (!payload || !String(payload.mml || "").trim()) return null;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    try { localStorage.setItem(KEY, JSON.stringify({ id, payload, at: Date.now() })); } catch (_) {}
    const win = window.open(`${beatsUrl()}#handoff=${id}`, "_blank");
    // 새 창이 막혀도 저장한 곡은 지우지 않는다(같은 탭에서 열리는 환경이 있다). 모비비츠는 같은 id만, 10분 안에만 읽는다.
    if (!win) return null;
    const targetOrigin = window.location.origin === "null" ? "*" : window.location.origin;
    const onMessage = event => {
      const data = event.data;
      if (!data || data.type !== "mobibeats:ready" || data.id !== id) return;
      if (event.source !== win) return;
      window.removeEventListener("message", onMessage);
      try { win.postMessage({ type: "mobibeats:song", id, payload }, targetOrigin); } catch (_) {}
    };
    window.addEventListener("message", onMessage);
    setTimeout(() => window.removeEventListener("message", onMessage), 60000);
    return win;
  }

  window.MobibardBeatsLink = Object.freeze({ open, url: beatsUrl, storageKey: KEY });
})();
