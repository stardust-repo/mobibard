/*
 * 3MLE(.mml) 형식 플러그인 — 내용 판별 + 채널 정보(악기 · 이름) 읽기 (모든 제품 공용)
 *
 * [ChannelN] 섹션의 MML 은 각 제품이 읽고, 이 파일은 [3MLE EXTENSION] 섹션에 압축되어 있는 채널 정보를 맡습니다.
 *
 *   MabiThreeMle.isThreeMleText(text)    확장자와 관계없이 내용이 3MLE 인가(.mmi 로 저장된 3MLE 파일도 있음)
 *   MabiThreeMle.readChannelInfo(text)   → Map(채널 번호(1부터) → { program, name, target })
 *     program: GM 번호(0~127), target: 모비바드 악기 id. 모든 채널이 기본값(0번)이면 악기를 고르지 않은 파일이라 target 은 "".
 *     정보가 없거나 읽지 못하면 빈 Map(악보 읽기는 그대로 계속한다).
 *   MabiThreeMle.splitChannelParts(code) 줄을 이은 채널 MML 에서 연주 기호(*2 …)를 걷고 오타 · 템포를 바로잡은, 쉼표로 나눈 성부 목록
 *
 * 저장 구조: d= 줄(base64)을 이으면 12바이트 머리말 + bzip2. 풀면 [종류 1바이트][길이 4바이트 LE][내용] 기록이 이어진다.
 *   종류 2: [채널(0부터)][볼륨][팬][미디 채널][-1][뱅크][프로그램]…   종류 3: [채널][이름(파일의 Encoding), 0으로 끝남]
 */
(() => {
  "use strict";

  const MAX_OUTPUT = 4 * 1024 * 1024;   // 손상된 파일이 메모리를 다 쓰지 않도록

  // ───────────────────────── bzip2 풀기 ─────────────────────────
  function bunzip2(bytes) {
    let bitPos = 0;
    const totalBits = bytes.length * 8;
    const bits = (count) => {
      if (bitPos + count > totalBits) throw new Error("bzip2: unexpected end");
      let value = 0;
      for (let left = count; left > 0;) {
        const room = 8 - (bitPos & 7);
        const take = Math.min(room, left);
        value = value * (1 << take) + ((bytes[bitPos >> 3] >> (room - take)) & ((1 << take) - 1));
        bitPos += take;
        left -= take;
      }
      return value;
    };
    if (bits(24) !== 0x425a68) throw new Error("bzip2: bad header");
    const blockLimit = (bits(8) - 48) * 100000;
    if (!(blockLimit >= 100000 && blockLimit <= 900000)) throw new Error("bzip2: bad header");
    const out = [];

    for (;;) {
      const magic = bits(48);
      if (magic === 0x177245385090) break;                    // 끝
      if (magic !== 0x314159265359) throw new Error("bzip2: bad block");
      bits(32);                                               // CRC
      if (bits(1)) throw new Error("bzip2: randomised block");
      const origin = bits(24);

      const groups = bits(16);
      const symbols = [];
      for (let i = 0; i < 16; i += 1) {
        if (!(groups & (0x8000 >> i))) continue;
        const used = bits(16);
        for (let j = 0; j < 16; j += 1) if (used & (0x8000 >> j)) symbols.push(i * 16 + j);
      }
      const tableCount = bits(3);
      const selectorCount = bits(15);
      if (!symbols.length || tableCount < 2 || tableCount > 6 || !selectorCount) throw new Error("bzip2: bad tables");
      const order = Array.from({ length: tableCount }, (_, index) => index);
      const selectors = [];
      for (let i = 0; i < selectorCount; i += 1) {
        let index = 0;
        while (bits(1)) { index += 1; if (index >= tableCount) throw new Error("bzip2: bad selector"); }
        const [picked] = order.splice(index, 1);
        order.unshift(picked);
        selectors.push(picked);
      }

      const alphabet = symbols.length + 2;
      const tables = [];
      for (let t = 0; t < tableCount; t += 1) {
        const lengths = [];
        let length = bits(5);
        for (let i = 0; i < alphabet; i += 1) {
          for (;;) {
            if (length < 1 || length > 20) throw new Error("bzip2: bad code length");
            if (!bits(1)) break;
            length += bits(1) ? -1 : 1;
          }
          lengths.push(length);
        }
        // 정규 허프만: 짧은 부호부터, 같은 길이면 기호 순
        const table = new Map();
        let code = 0;
        for (let len = 1; len <= 20; len += 1) {
          for (let i = 0; i < alphabet; i += 1) if (lengths[i] === len) { table.set(len * 0x200000 + code, i); code += 1; }
          code *= 2;
        }
        tables.push(table);
      }

      const endSymbol = alphabet - 1;
      const recent = symbols.slice();
      const block = [];
      let selectorIndex = -1;
      let groupLeft = 0;
      let runLength = 0;
      let runWeight = 1;
      for (;;) {
        if (!groupLeft) { selectorIndex += 1; groupLeft = 50; if (selectorIndex >= selectors.length) throw new Error("bzip2: bad data"); }
        groupLeft -= 1;
        const table = tables[selectors[selectorIndex]];
        let code = 0;
        let symbol;
        for (let len = 1; len <= 20 && symbol === undefined; len += 1) {
          code = code * 2 + bits(1);
          symbol = table.get(len * 0x200000 + code);
        }
        if (symbol === undefined) throw new Error("bzip2: bad code");
        if (symbol <= 1) {                                    // 맨 앞 기호의 반복 횟수(2진 자리)
          runLength += runWeight << symbol;
          runWeight *= 2;
          if (runLength > blockLimit) throw new Error("bzip2: block too long");
          continue;
        }
        if (runLength) {
          for (let i = 0; i < runLength; i += 1) block.push(recent[0]);
          runLength = 0;
          runWeight = 1;
        }
        if (symbol === endSymbol) break;
        const [value] = recent.splice(symbol - 1, 1);
        recent.unshift(value);
        block.push(value);
        if (block.length > blockLimit) throw new Error("bzip2: block too long");
      }
      if (origin >= block.length) throw new Error("bzip2: bad origin");

      // 버로우즈-휠러 되돌리기
      const starts = new Array(257).fill(0);
      for (const value of block) starts[value + 1] += 1;
      for (let i = 0; i < 256; i += 1) starts[i + 1] += starts[i];
      const next = new Uint32Array(block.length);
      for (let i = 0; i < block.length; i += 1) { next[starts[block[i]]] = i; starts[block[i]] += 1; }
      let position = next[origin];
      let same = 0;
      let previous = -1;
      for (let i = 0; i < block.length; i += 1) {
        const value = block[position];
        position = next[position];
        if (same === 4) {                                     // 같은 값 4번 뒤에는 추가 반복 횟수가 온다
          if (out.length + value > MAX_OUTPUT) throw new Error("bzip2: output too long");
          for (let count = 0; count < value; count += 1) out.push(previous);
          same = 0;
          previous = -1;
          continue;
        }
        same = value === previous ? same + 1 : 1;
        previous = value;
        out.push(value);
      }
      if (out.length > MAX_OUTPUT) throw new Error("bzip2: output too long");
    }
    return Uint8Array.from(out);
  }

  // ───────────────────────── 읽기 ─────────────────────────

  function isThreeMleText(text) {
    const source = String(text || "").replace(/^\uFEFF/, "");
    return !/^\s*MML\s*@/i.test(source)
      && !/^\s*\[mml-score\]\s*$/im.test(source)
      && /^\s*\[Channel\s*\d+\]\s*$/im.test(source);
  }

  function extensionBytes(text) {
    const source = String(text || "");
    const header = /^\s*\[3MLE EXTENSION\]\s*$/im.exec(source);
    if (!header) return null;
    const encoded = [...source.slice(header.index + header[0].length).matchAll(/^\s*d=([A-Za-z0-9+/=]+)\s*$/gm)].map((match) => match[1]).join("");
    if (!encoded) return null;
    const binary = atob(encoded.replace(/=+$/, ""));
    const start = binary.indexOf("BZh");
    if (start < 0) return null;
    return bunzip2(Uint8Array.from(binary.slice(start), (character) => character.charCodeAt(0)));
  }

  function nameDecoder(text) {
    const encoding = (/^\s*Encoding\s*=\s*(\S+)/im.exec(String(text || ""))?.[1] || "").toLowerCase();
    const label = /shift|sjis|932/.test(encoding) ? "shift_jis" : /utf-?8/.test(encoding) ? "utf-8" : "euc-kr";
    return new TextDecoder(label);
  }

  // GM 번호 → 모비바드 악기 id. 팀파니 · 탐처럼 북으로 칠 악기와, 이름이 드럼인 채널은 북으로 보낸다.
  function targetOf(program, name) {
    if (/드럼|팀파|탐탐|큰북|작은북|drum(?!stick)|timpani/i.test(name) && !/스틸|steel/i.test(name)) return "drum";
    if (/심벌|cymbal/i.test(name) || program === 119) return "metal";
    if ([47, 116, 117, 118].includes(program)) return "drum";
    return window.MobibardDefaultInstrumentMap?.resolveProgram?.(program)?.id || "piano";
  }

  function readChannelInfo(text) {
    const channels = new Map();
    try {
      const data = extensionBytes(text);
      if (!data) return channels;
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const decoder = nameDecoder(text);
      const entry = (index) => {
        if (!channels.has(index + 1)) channels.set(index + 1, { program: 0, name: "", target: "" });
        return channels.get(index + 1);
      };
      for (let offset = 0; offset + 5 <= data.length;) {
        const type = data[offset];
        const length = view.getUint32(offset + 1, true);
        const start = offset + 5;
        if (start + length > data.length) break;
        if (type === 2 && length >= 16) {
          const program = view.getUint32(start + 12, true);
          entry(data[start]).program = program < 128 ? program : 0;
        } else if (type === 3 && length >= 1) {
          const raw = data.subarray(start + 1, start + length);
          const end = raw.indexOf(0);
          const name = decoder.decode(end >= 0 ? raw.subarray(0, end) : raw).trim();
          entry(data[start]).name = /^track\s*\d*$/i.test(name) ? "" : name;
        }
        offset = start + length;
      }
      if ([...channels.values()].some((channel) => channel.program > 0)) {
        for (const channel of channels.values()) channel.target = targetOf(channel.program, channel.name);
      }
    } catch (_) {
      channels.clear();
    }
    return channels;
  }

  // 줄을 모두 이은 채널 MML 마무리: 음 뒤의 연주 기호(d8*2 처럼 * 와 숫자)는 길이가 아니므로 버리고, 템포를 쓸 수 있는 범위로 맞춘다.
  // 3MLE 는 토큰 중간에서도 줄을 바꾸므로 줄마다가 아니라 다 이은 뒤에 불러야 한다.
  function finishChannelCode(code) {
    return window.MabiMmi.clampTempos(String(code || "").replace(/lEVENT/gi, "").replace(/\*\d*/g, ""));   // "MMLEVENT@" 머리말의 나머지
  }

  // 3MLE 가 그냥 넘기는 오타(짝 없는 숫자 · +, 숫자 없는 L · O)와, 쉼표에 붙거나 이을 음이 없는 & 를 버린다.
  // 그대로 두면 MML 파서가 거부해 채널 전체가 빠진다.
  function fixTypos(code) {
    const out = [];
    let afterNote = false;
    let tieAt = -1;
    for (const token of code.match(/[a-g][+#-]?\d*\.*|r\d*\.*|n\d+\.*|[lotv]\d+\.*|[<>&]/gi) || []) {
      const kind = token[0].toLowerCase();
      if (kind === "&") { tieAt = afterNote ? out.length : -1; continue; }
      if (/[a-gnr]/.test(kind)) {
        if (tieAt >= 0 && kind !== "r") out.splice(tieAt, 0, "&");
        tieAt = -1;
        afterNote = kind !== "r";
      }
      out.push(token);
    }
    return out.join("");
  }

  // 한 채널에 "MML@멜로디,화음1,화음2;" 를 통째로 붙여 넣은 파일도 있다. 쉼표로 나눈 성부마다 한 채널로 읽는다.
  function splitChannelParts(code) {
    return finishChannelCode(code).split(",").map(fixTypos).filter(Boolean);
  }

  window.MabiThreeMle = Object.freeze({ isThreeMleText, readChannelInfo, splitChannelParts });
})();
