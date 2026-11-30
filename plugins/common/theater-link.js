/* MobiBard → 모비시어터 연결
 * MobibardTheaterLink.open(payload) 로 모비시어터를 새 창으로 열고 지금 곡을 넘겨준다.
 * payload:
 *   { kind: "mml",  title, mml, instruments: [6개, 숫자(프리셋 0~14) 또는 "bank:preset"] }
 *   { kind: "song", title, song: { bpm, channels:[{name, preset}], notes:[[midi,start,dur,part,volume],...] } }
 * 같은 출처면 localStorage 로 바로 읽고, 그렇지 못하면(용량 초과·file://) 새 창의 준비 신호를 받아 postMessage 로 보낸다.
 */
(function () {
  "use strict";
  const KEY = "mobibard.theater.handoff";

  function theaterUrl() {
    return new URL("../mobitheater/", window.location.href).href;
  }

  function open(payload) {
    if (!payload) return null;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    try { localStorage.setItem(KEY, JSON.stringify({ id, payload, at: Date.now() })); } catch (_) {}
    const win = window.open(`${theaterUrl()}#handoff=${id}`, "_blank");
    if (!win) {
      try { localStorage.removeItem(KEY); } catch (_) {}
      return null;
    }
    const targetOrigin = window.location.origin === "null" ? "*" : window.location.origin;
    const onMessage = event => {
      const data = event.data;
      if (!data || data.type !== "mobitheater:ready" || data.id !== id) return;
      if (event.source !== win) return;
      window.removeEventListener("message", onMessage);
      try { win.postMessage({ type: "mobitheater:song", id, payload }, targetOrigin); } catch (_) {}
    };
    window.addEventListener("message", onMessage);
    setTimeout(() => window.removeEventListener("message", onMessage), 60000);
    return win;
  }

  window.MobibardTheaterLink = Object.freeze({ open, url: theaterUrl });
})();
