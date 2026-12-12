(() => {
  "use strict";

  const root = typeof window !== "undefined" ? window : globalThis;

  function clamp(value, min, max) {
    const number = Number(value);
    const lower = Number(min);
    const upper = Number(max);
    return Math.max(lower, Math.min(upper, Number.isFinite(number) ? number : lower));
  }

  function clampInt(value, min, max, fallback = min) {
    const number = Number(value);
    const safe = Number.isFinite(number) ? Math.round(number) : Math.round(Number(fallback));
    return Math.max(Number(min), Math.min(Number(max), safe));
  }

  function toFiniteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function sequentialOverlapAmount(previousEnd, nextStart) {
    const end = toFiniteNumber(previousEnd, 0);
    const start = toFiniteNumber(nextStart, 0);
    return Math.max(0, end - start);
  }

  function isIgnorableSequentialOverlap(previousEnd, nextStart, tolerance, epsilon = 1e-7) {
    const overlap = sequentialOverlapAmount(previousEnd, nextStart);
    const limit = Math.max(0, toFiniteNumber(tolerance, 0));
    const eps = Math.max(0, toFiniteNumber(epsilon, 1e-7));
    return overlap > eps && overlap <= limit + eps;
  }

  function getIgnorableSequentialOverlapTrim(previousStart, previousEnd, nextStart, tolerance, minimumDuration = tolerance, epsilon = 1e-7) {
    // 규칙 본체는 note-timing.js(MabiNoteTiming.overlapTrim)에 있다. 아직 불러오기 전이면 아래 사본을 쓴다.
    const shared = typeof window !== "undefined" ? window.MabiNoteTiming : null;
    if (shared?.overlapTrim) {
      const start0 = toFiniteNumber(previousStart, 0);
      const trim = shared.overlapTrim({ prevStart: start0, prevEnd: toFiniteNumber(previousEnd, start0), nextStart: toFiniteNumber(nextStart, start0), tolerance, minimumDuration: toFiniteNumber(minimumDuration, toFiniteNumber(tolerance, 0)) });
      return trim ? { overlap: trim.overlap, previousStart: start0, previousEnd: toFiniteNumber(previousEnd, start0), trimmedEnd: trim.trimmedEnd, trimmedDuration: trim.trimmedDuration } : null;
    }
    const start = toFiniteNumber(previousStart, 0);
    const end = toFiniteNumber(previousEnd, start);
    const incoming = toFiniteNumber(nextStart, start);
    const limit = Math.max(0, toFiniteNumber(tolerance, 0));
    const minDuration = Math.max(0, toFiniteNumber(minimumDuration, limit));
    const eps = Math.max(0, toFiniteNumber(epsilon, 1e-7));
    if (incoming <= start + eps) return null;
    const overlap = sequentialOverlapAmount(end, incoming);
    if (!(overlap > eps && overlap <= limit + eps)) return null;
    const trimmedDuration = incoming - start;
    if (trimmedDuration + eps < minDuration) return null;
    return {
      overlap,
      previousStart: start,
      previousEnd: end,
      trimmedEnd: incoming,
      trimmedDuration,
    };
  }

  function toUint8Array(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value == null) return new Uint8Array();
    return new Uint8Array(value);
  }

  function copyUint8Array(value) {
    return new Uint8Array(toUint8Array(value));
  }


  const MACBINARY_HEADER_SIZE = 128;

  function asciiAt(value, offset, text) {
    const bytes = toUint8Array(value);
    const expected = String(text || "");
    if (offset < 0 || offset + expected.length > bytes.length) return false;
    for (let index = 0; index < expected.length; index++) {
      if (bytes[offset + index] !== expected.charCodeAt(index)) return false;
    }
    return true;
  }

  function readUint16BE(bytes, offset) {
    const view = toUint8Array(bytes);
    if (offset < 0 || offset + 2 > view.length) return null;
    return ((view[offset] << 8) | view[offset + 1]) >>> 0;
  }

  function readUint32BE(bytes, offset) {
    const view = toUint8Array(bytes);
    if (offset < 0 || offset + 4 > view.length) return null;
    return (((view[offset] << 24) >>> 0)
      | (view[offset + 1] << 16)
      | (view[offset + 2] << 8)
      | view[offset + 3]) >>> 0;
  }

  function roundUp128(value) {
    const length = Math.max(0, Math.trunc(Number(value) || 0));
    return Math.ceil(length / 128) * 128;
  }

  function macBinaryCrc16(value, length = 124) {
    const bytes = toUint8Array(value);
    const end = Math.min(bytes.length, Math.max(0, Math.trunc(Number(length) || 0)));
    let crc = 0;
    for (let index = 0; index < end; index++) {
      crc ^= bytes[index] << 8;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
        crc &= 0xffff;
      }
    }
    return crc;
  }

  function inspectMacBinary(value) {
    const bytes = toUint8Array(value);
    if (bytes.length < MACBINARY_HEADER_SIZE || bytes[0] !== 0) return null;

    const fileNameLength = bytes[1] || 0;
    if (fileNameLength < 1 || fileNameLength > 63) return null;
    if (bytes[74] !== 0 || bytes[82] !== 0) return null;
    for (let index = 0; index < fileNameLength; index++) {
      const byte = bytes[2 + index];
      if (byte === 0 || byte < 0x20 || byte === 0x7f) return null;
    }

    const dataForkLength = readUint32BE(bytes, 83);
    const resourceForkLength = readUint32BE(bytes, 87);
    const secondaryHeaderLength = readUint16BE(bytes, 120) || 0;
    if (dataForkLength == null || resourceForkLength == null) return null;
    if (dataForkLength === 0 && resourceForkLength === 0) return null;

    const dataForkStart = MACBINARY_HEADER_SIZE + roundUp128(secondaryHeaderLength);
    const dataForkEnd = dataForkStart + dataForkLength;
    if (dataForkStart > bytes.length || dataForkEnd > bytes.length) return null;

    const resourceForkStart = dataForkStart + roundUp128(dataForkLength);
    const resourceForkEnd = resourceForkStart + resourceForkLength;
    if (resourceForkLength > 0 && resourceForkEnd > bytes.length) return null;

    const nameBytes = bytes.subarray(2, 2 + fileNameLength);
    const fileName = decodeText(nameBytes, ["macintosh", "windows-1252", "utf-8"]) || "Classic Mac file";
    const storedCrc = readUint16BE(bytes, 124);
    const calculatedCrc = macBinaryCrc16(bytes, 124);
    const version = bytes[122] || 0;
    const minimumVersion = bytes[123] || 0;

    return {
      bytes,
      fileName,
      fileType: Array.from(bytes.subarray(65, 69), byte => String.fromCharCode(byte)).join(""),
      creator: Array.from(bytes.subarray(69, 73), byte => String.fromCharCode(byte)).join(""),
      dataForkLength,
      resourceForkLength,
      secondaryHeaderLength,
      dataForkStart,
      dataForkEnd,
      resourceForkStart,
      resourceForkEnd,
      dataFork: bytes.subarray(dataForkStart, dataForkEnd),
      resourceFork: resourceForkLength > 0 ? bytes.subarray(resourceForkStart, resourceForkEnd) : new Uint8Array(),
      version,
      minimumVersion,
      headerCrc: storedCrc,
      headerCrcValid: storedCrc == null || storedCrc === 0 ? null : storedCrc === calculatedCrc,
    };
  }

  function looksLikeMacBinary(value) {
    return Boolean(inspectMacBinary(value));
  }

  function matchesByteSignature(value, signature) {
    const bytes = toUint8Array(value);
    if (signature == null || signature === "") return true;
    if (typeof signature === "function") return Boolean(signature(bytes));
    const signatures = Array.isArray(signature) ? signature : [signature];
    return signatures.some(item => {
      if (typeof item === "function") return Boolean(item(bytes));
      return asciiAt(bytes, 0, String(item || ""));
    });
  }

  function macBinaryForkCandidates(value, options = {}) {
    const source = toUint8Array(value);
    const info = inspectMacBinary(source);
    if (!info) {
      if (!matchesByteSignature(source, options.signature)) return [];
      return [{
        bytes: source,
        fork: "raw",
        metadata: {
          macBinary: false,
          selectedFork: "raw",
          dataForkLength: source.length,
          resourceForkLength: 0,
        },
      }];
    }

    const ordered = options.preferResource === true
      ? [["resource", info.resourceFork], ["data", info.dataFork]]
      : [["data", info.dataFork], ["resource", info.resourceFork]];
    const candidates = [];
    for (const [fork, forkBytes] of ordered) {
      if (!forkBytes.length || !matchesByteSignature(forkBytes, options.signature)) continue;
      candidates.push({
        bytes: forkBytes,
        fork,
        metadata: {
          macBinary: true,
          selectedFork: fork,
          fileName: info.fileName,
          fileType: info.fileType,
          creator: info.creator,
          dataForkLength: info.dataForkLength,
          resourceForkLength: info.resourceForkLength,
          secondaryHeaderLength: info.secondaryHeaderLength,
          version: info.version,
          minimumVersion: info.minimumVersion,
          headerCrcValid: info.headerCrcValid,
        },
      });
    }
    return candidates;
  }

  function unwrapMacBinary(value, options = {}) {
    const source = toUint8Array(value);
    const info = inspectMacBinary(source);
    if (!info) {
      return {
        bytes: source,
        metadata: {
          macBinary: false,
          selectedFork: "raw",
          dataForkLength: source.length,
          resourceForkLength: 0,
        },
      };
    }
    const candidate = macBinaryForkCandidates(source, options)[0];
    if (!candidate) {
      return {
        bytes: source,
        metadata: {
          macBinary: false,
          selectedFork: "raw",
          dataForkLength: source.length,
          resourceForkLength: 0,
        },
      };
    }
    return { bytes: candidate.bytes, metadata: candidate.metadata };
  }

  function extractMacBinaryDataFork(value, options = {}) {
    const info = inspectMacBinary(value);
    if (!info || !info.dataFork.length || !matchesByteSignature(info.dataFork, options.signature)) return null;
    return {
      bytes: info.dataFork,
      dataForkLength: info.dataForkLength,
      resourceForkLength: info.resourceForkLength,
      secondaryHeaderLength: info.secondaryHeaderLength,
      fileName: info.fileName,
      fileType: info.fileType,
      creator: info.creator,
      selectedFork: "data",
      headerCrcValid: info.headerCrcValid,
      macBinary: true,
    };
  }

  function extractMacBinaryResourceFork(value, options = {}) {
    const info = inspectMacBinary(value);
    if (!info || !info.resourceFork.length || !matchesByteSignature(info.resourceFork, options.signature)) return null;
    return {
      bytes: info.resourceFork,
      dataForkLength: info.dataForkLength,
      resourceForkLength: info.resourceForkLength,
      secondaryHeaderLength: info.secondaryHeaderLength,
      fileName: info.fileName,
      fileType: info.fileType,
      creator: info.creator,
      selectedFork: "resource",
      headerCrcValid: info.headerCrcValid,
      macBinary: true,
    };
  }

  function unique(values) {
    return [...new Set(values || [])];
  }

  function formatTime(seconds, fractionDigits = 2) {
    const safeSeconds = Math.max(0, Number(seconds) || 0);
    const digits = clampInt(fractionDigits, 0, 3);
    const scale = 10 ** digits;
    const totalUnits = Math.round(safeSeconds * scale);
    const minutes = Math.floor(totalUnits / (60 * scale));
    const wholeSeconds = Math.floor((totalUnits % (60 * scale)) / scale);
    if (!digits) return `${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}`;
    const fraction = totalUnits % scale;
    return `${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}.${String(fraction).padStart(digits, "0")}`;
  }

  function composeMml(parts, options = {}) {
    const raw = Array.from(parts || []).map(value => String(value || "").trim());
    const list = options.preserveEmpty
      ? raw.slice(0, options.partCount || raw.length || 0)
      : raw.filter(Boolean);
    return `MML@${list.join(",")};`;
  }

  function shortError(error, maxLength = 520) {
    const message = error?.message || String(error);
    const limit = Math.max(32, Number(maxLength) || 520);
    return message.length > limit ? `${message.slice(0, limit)}...` : message;
  }

  function base64ToUint8Array(base64) {
    const clean = String(base64 || "").replace(/\s+/g, "");
    const binary = atob(clean);
    const output = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) output[index] = binary.charCodeAt(index);
    return output;
  }

  function decodeText(value, encodings = ["utf-8", "shift_jis", "windows-1252"]) {
    const bytes = toUint8Array(value);
    if (!bytes.length) return "";
    let candidates = Array.isArray(encodings) ? encodings.slice() : [encodings];
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      candidates = ["utf-8", ...candidates];
    } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      candidates = ["utf-16le", ...candidates];
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      candidates = ["utf-16be", ...candidates];
    }
    candidates = unique(candidates.map(value => String(value || "").trim()).filter(Boolean));
    let best = "";
    let bestReplacement = Infinity;
    for (const encoding of candidates) {
      try {
        const text = new TextDecoder(encoding, { fatal: false }).decode(bytes).replace(/^\uFEFF/, "");
        const replacement = (text.match(/\uFFFD/g) || []).length;
        if (replacement < bestReplacement) {
          best = text;
          bestReplacement = replacement;
        }
        if (replacement === 0) break;
      } catch (_) {}
    }
    return best;
  }

  function decodeXml(value) {
    const bytes = toUint8Array(value);
    const asciiHead = Array.from(bytes.subarray(0, Math.min(320, bytes.length)), byte => String.fromCharCode(byte)).join("");
    const declared = /<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(asciiHead)?.[1];
    const encodings = declared
      ? [declared, "utf-8", "utf-16le", "utf-16be", "shift_jis", "windows-1252"]
      : ["utf-8", "utf-16le", "utf-16be", "shift_jis", "windows-1252"];
    return decodeText(bytes, encodings);
  }

  function parseXml(value, fileName = "XML") {
    const text = typeof value === "string" ? value : decodeXml(value);
    if (typeof DOMParser !== "function") throw new Error("XML 파서를 사용할 수 없는 실행 환경입니다.");
    const documentNode = new DOMParser().parseFromString(text, "application/xml");
    const errors = Array.from(documentNode.getElementsByTagName?.("parsererror") || []);
    if (errors.length) {
      const detail = String(errors[0].textContent || "").replace(/\s+/g, " ").trim().slice(0, 180);
      throw new Error(`${fileName} XML을 해석하지 못했습니다${detail ? `: ${detail}` : ""}.`);
    }
    return documentNode;
  }

  function localName(node) {
    return String(node?.localName || node?.nodeName || "").replace(/^.*:/, "").toLowerCase();
  }

  function descendantsByLocalName(rootNode, name) {
    const expected = String(name || "").toLowerCase();
    return Array.from(rootNode?.getElementsByTagName?.("*") || []).filter(node => localName(node) === expected);
  }

  function firstDescendantByLocalName(rootNode, name) {
    return descendantsByLocalName(rootNode, name)[0] || null;
  }

  function childrenByLocalName(rootNode, name) {
    const expected = String(name || "").toLowerCase();
    return Array.from(rootNode?.children || []).filter(node => localName(node) === expected);
  }

  function childByLocalName(rootNode, name) {
    return childrenByLocalName(rootNode, name)[0] || null;
  }

  function childText(rootNode, names, fallback = "") {
    for (const name of Array.isArray(names) ? names : [names]) {
      const child = childByLocalName(rootNode, name);
      const value = String(child?.textContent || "").trim();
      if (value !== "") return value;
    }
    return fallback;
  }

  function looksLikeZip(value) {
    const bytes = toUint8Array(value);
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
    const signature = bytes[2] | (bytes[3] << 8);
    return signature === 0x0403 || signature === 0x0605 || signature === 0x0807;
  }

  function readUint16LE(bytes, offset) {
    if (offset < 0 || offset + 2 > bytes.length) throw new Error("압축 파일의 16비트 값을 읽을 수 없습니다.");
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function readUint32LE(bytes, offset) {
    if (offset < 0 || offset + 4 > bytes.length) throw new Error("압축 파일의 32비트 값을 읽을 수 없습니다.");
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  }

  function requirePako(method) {
    const pako = root.pako;
    if (!pako || typeof pako[method] !== "function") {
      throw new Error(`압축 해제 모듈(pako.${method})을 불러오지 못했습니다.`);
    }
    return pako;
  }

  function inflateRaw(value) {
    return copyUint8Array(requirePako("inflateRaw").inflateRaw(toUint8Array(value)));
  }

  function inflate(value) {
    return copyUint8Array(requirePako("inflate").inflate(toUint8Array(value)));
  }

  function gunzip(value) {
    const pako = root.pako;
    if (pako?.ungzip) return copyUint8Array(pako.ungzip(toUint8Array(value)));
    return inflate(value);
  }

  function unzip(value) {
    const bytes = toUint8Array(value);
    if (!looksLikeZip(bytes)) throw new Error("ZIP 파일 헤더를 찾지 못했습니다.");
    let eocd = -1;
    const minimum = Math.max(0, bytes.length - 0xffff - 22);
    for (let offset = bytes.length - 22; offset >= minimum; offset--) {
      if (readUint32LE(bytes, offset) === 0x06054b50) {
        eocd = offset;
        break;
      }
    }
    if (eocd < 0) throw new Error("ZIP 중앙 디렉터리를 찾지 못했습니다.");
    const diskNumber = readUint16LE(bytes, eocd + 4);
    const directoryDisk = readUint16LE(bytes, eocd + 6);
    const entryCount = readUint16LE(bytes, eocd + 10);
    const directorySize = readUint32LE(bytes, eocd + 12);
    let cursor = readUint32LE(bytes, eocd + 16);
    if (diskNumber !== 0 || directoryDisk !== 0 || entryCount === 0xffff || directorySize === 0xffffffff || cursor === 0xffffffff) {
      throw new Error("분할 ZIP 또는 ZIP64 파일은 지원하지 않습니다.");
    }
    if (cursor + directorySize > bytes.length) throw new Error("ZIP 중앙 디렉터리 범위가 올바르지 않습니다.");

    const result = new Map();
    for (let index = 0; index < entryCount; index++) {
      if (cursor + 46 > bytes.length || readUint32LE(bytes, cursor) !== 0x02014b50) {
        throw new Error("ZIP 중앙 디렉터리가 손상되었습니다.");
      }
      const flags = readUint16LE(bytes, cursor + 8);
      const method = readUint16LE(bytes, cursor + 10);
      const compressedSize = readUint32LE(bytes, cursor + 20);
      const uncompressedSize = readUint32LE(bytes, cursor + 24);
      const nameLength = readUint16LE(bytes, cursor + 28);
      const extraLength = readUint16LE(bytes, cursor + 30);
      const commentLength = readUint16LE(bytes, cursor + 32);
      const localOffset = readUint32LE(bytes, cursor + 42);
      const headerEnd = cursor + 46 + nameLength + extraLength + commentLength;
      if (headerEnd > bytes.length) throw new Error("ZIP 항목 이름 범위가 올바르지 않습니다.");
      const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
      const encoding = (flags & 0x0800) ? "utf-8" : "utf-8";
      const name = decodeText(nameBytes, [encoding, "windows-1252"]).replace(/\\/g, "/").replace(/^\/+/, "");
      if (localOffset + 30 > bytes.length || readUint32LE(bytes, localOffset) !== 0x04034b50) {
        throw new Error(`ZIP 항목 ${name || index}의 로컬 헤더가 손상되었습니다.`);
      }
      const localNameLength = readUint16LE(bytes, localOffset + 26);
      const localExtraLength = readUint16LE(bytes, localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataStart < 0 || dataEnd > bytes.length) throw new Error(`ZIP 항목 ${name || index}의 데이터 범위가 올바르지 않습니다.`);
      const compressed = bytes.subarray(dataStart, dataEnd);
      let data;
      if (method === 0) data = copyUint8Array(compressed);
      else if (method === 8) data = inflateRaw(compressed);
      else throw new Error(`지원하지 않는 ZIP 압축 방식입니다: ${method}`);
      if (uncompressedSize !== 0 && data.length !== uncompressedSize) {
        throw new Error(`ZIP 항목 ${name || index}의 압축 해제 크기가 일치하지 않습니다.`);
      }
      result.set(name, data);
      cursor = headerEnd;
    }
    return result;
  }

  function findZipEntry(entries, names, fallback = null) {
    const list = Array.isArray(names) ? names : [names];
    for (const name of list) {
      if (!name) continue;
      const normalized = String(name).replace(/\\/g, "/").replace(/^\/+/, "");
      if (entries.has(normalized)) return { name: normalized, bytes: entries.get(normalized) };
      const lower = normalized.toLowerCase();
      for (const [entryName, bytes] of entries) {
        if (entryName.toLowerCase() === lower) return { name: entryName, bytes };
      }
    }
    if (typeof fallback === "function") {
      for (const [name, bytes] of entries) if (fallback(name, bytes)) return { name, bytes };
    }
    return null;
  }

  // 드래그 앤 드롭: 폴더는 지원하지 않으므로 항목 단위로 폴더를 걸러냅니다.
  // 드래그 중에는 파일 이름을 알 수 없어 webkitGetAsEntry로 폴더 여부만 확인합니다.
  function isDirectoryDataTransferItem(item) {
    try {
      const entry = item?.webkitGetAsEntry?.();
      return Boolean(entry && entry.isDirectory);
    } catch (_) {
      return false;
    }
  }

  function getDroppedFiles(dataTransfer) {
    const items = Array.from(dataTransfer?.items || []).filter(item => item.kind === "file");
    if (!items.length) return Array.from(dataTransfer?.files || []);
    return items.filter(item => !isDirectoryDataTransferItem(item)).map(item => item.getAsFile()).filter(Boolean);
  }

  function isFolderOnlyDrag(dataTransfer) {
    const items = Array.from(dataTransfer?.items || []).filter(item => item.kind === "file");
    return items.length > 0 && items.every(isDirectoryDataTransferItem);
  }

  // ---- 마비노기 N(음 번호) 코드 기준 -------------------------------------------------
  // 모든 제품의 MML 읽기/쓰기는 이 기준 하나를 쓴다. 내부 음높이는 MIDI 번호(o4 c = 60)이고,
  // N 코드는 "o4 c가 몇 번인가"만 정하면 나머지가 따라 바뀐다. 지금은 마비노기 규칙인 48로 고정한다.
  // 나중에 옵션으로 바꿀 때는 setNCodeC4Base(값)만 부르면 읽기·쓰기·분석이 모두 따라간다.
  const MIDI_C4 = 60;
  let nCodeC4Base = 48;
  function getNCodeC4Base() { return nCodeC4Base; }
  function setNCodeC4Base(value) {
    const next = Math.round(Number(value));
    if (Number.isFinite(next) && next >= 0 && next <= MIDI_C4 + 12) nCodeC4Base = next;
    return nCodeC4Base;
  }
  // N 코드 숫자 → 내부 MIDI 번호 (읽을 때)
  function nCodeToMidi(code) { return Number(code) + (MIDI_C4 - nCodeC4Base); }
  // 내부 MIDI 번호 → N 코드 숫자 (쓸 때)
  function midiToNCode(midi) { return Number(midi) - (MIDI_C4 - nCodeC4Base); }

  // SLUR_WINDOW_RULE (임시 규칙) ----------------------------------------------------------
  // 이 규칙은 현재 게임(마비노기)의 & 구현이 가진 버그/제약에 맞춘 것이다. 게임이 고쳐지거나 다른 플랫폼의 MML을
  // 지원하게 되면 필요 없어질 수 있다. 그때는 SLUR_WINDOW_RULE을 검색해 해당 부분을 함께 걷어낸다.
  //   - 파서(mml-parser / mml-optimizer / editor parseMmlPart): 이어진 음을 창으로 접고, 볼륨은 첫 음 것을 쓴다.
  //   - 내보내기(mml-optimizer / midi-to-mml / editor buildNoteVoiceMml): 창을 벗어나면 슬러를 끊고, 이어진 음에는 V·O를 쓰지 않는다.
  //   - 화면·재생(editor 피아노 롤 이음선, 실시간/오프라인 재생): 창을 벗어난 음은 이음선도 이어 치기도 하지 않는다.
  // 게임에서 확인한 동작: T·L은 이어진 도중에도 먹지만 V·O는 이어진 동안 무시되고 끝난 뒤 첫 음부터 적용된다.
  // ----------------------------------------------------------------------------------------
  // 슬러(&): 게임은 이어진 음의 옥타브를 따로 받지 않고, 첫 음 기준으로 E부터 한 옥타브 위 D#까지(12반음) 안에서
  // 음 이름만으로 음높이를 정한다. 그래서 D# 다음의 E는 한 옥타브 아래 E가, E 다음의 D#은 한 옥타브 위 D#이 된다.
  // startMidi: 슬러가 시작된 첫 음. 반환: 그 창 안으로 접은 음. 접은 값이 원래 음과 같을 때만 슬러로 이을 수 있다.
  // MML 규칙: 'mabinogi'(기본) = 위의 게임 규칙을 적용, 'standard' = 상식적인 규칙
  //   (같은 음이면 타이, 다른 음이면 슬러. O·V는 쓴 자리에서 바로 적용되고 이어진 음도 제 옥타브·볼륨을 가진다. 창 제한 없음)
  // Editor 설정에서만 바꿀 수 있고 Simple·Player는 항상 'mabinogi'로 동작한다.
  let mmlRule = "mabinogi";
  function getMmlRule() { return mmlRule; }
  function setMmlRule(value) { mmlRule = value === "standard" ? "standard" : "mabinogi"; return mmlRule; }
  function isMabinogiMmlRule() { return mmlRule === "mabinogi"; }
  // &로 이은 두 음이 타이(같은 음)인가: 마비노기는 음 이름만, 스탠다드는 정확한 음높이로 본다.
  function isTiePitch(prevMidi, midi) {
    if (mmlRule !== "mabinogi") return Number(prevMidi) === Number(midi);
    return ((Number(prevMidi) % 12) + 12) % 12 === ((Number(midi) % 12) + 12) % 12;
  }
  function slurFoldMidi(startMidi, midi) {
    if (mmlRule !== "mabinogi") return Number(midi);
    const start = Number(startMidi);
    const base = start - ((((start % 12) - 4) % 12 + 12) % 12);
    return base + ((((Number(midi) % 12) - 4) % 12 + 12) % 12);
  }
  // MABINOGI_SOUND_RANGE (임시 규칙, 마비노기 규칙에서만): 게임은 O1E(28)~O7E(100)까지만 소리를 낸다.
  // 그 밖의 음은 배치는 그대로 두되, 소리는 한 옥타브씩 옮겨 범위 안의 가장 가까운 같은 음 이름으로 낸다.
  // 예) O0C → O2C, O1D → O2D, O7F → O6F. 게임이 바뀌면 MABINOGI_SOUND_RANGE를 검색해 함께 걷어낸다.
  const MABINOGI_SOUND_MIN_MIDI = 28;
  const MABINOGI_SOUND_MAX_MIDI = 100;
  // MABI_MAX_SUSTAIN: 게임에서는 음원의 감쇠가 더 길어도 T120 기준 L1 + L2(점온음표, 3초) 지점에서 모든 악기가 release된다.
  // 그래서 분류기(채널 배정 · 병합)는 한 음을 이 길이까지만 살리고, 슬러(&)는 이어진 길이가 이 길이에 닿으면 더 잇지 않는다.
  const MABI_MAX_SUSTAIN_SECONDS = 3;
  // MABINOGI_INSTRUMENT_RANGE (임시 규칙, 마비노기 규칙에서만): 일부 악기는 소리가 더 높은 음부터 난다(게임에서 확인).
  //   플루트 · 샬루모: O2 E(40)부터, 고양이(하모니카): O4 G(67)부터. 위쪽 끝은 모두 O7 E(100).
  // 범위 밖 음은 공통 규칙대로 낮은 쪽은 맨 아래 12음, 높은 쪽은 맨 위 12음 안의 같은 음 이름으로 난다.
  // 키는 MobiBard 악기 id(default-instrument-map.js의 targets: chalumeau · flute · vocal(고양이)).
  const MABINOGI_INSTRUMENT_SOUND_MIN = Object.freeze({ chalumeau: 40, flute: 40, vocal: 67 });
  function mabinogiInstrumentSoundMin(instrumentId) {
    return MABINOGI_INSTRUMENT_SOUND_MIN[String(instrumentId || "")] ?? MABINOGI_SOUND_MIN_MIDI;
  }
  // soundMin: 악기별 아래 끝(없으면 공통 O1 E).
  function isMabinogiSoundRange(midi, soundMin = null) {
    const m = Number(midi);
    const min = Number.isFinite(Number(soundMin)) && soundMin != null ? Number(soundMin) : MABINOGI_SOUND_MIN_MIDI;
    return mmlRule !== "mabinogi" || (m >= min && m <= MABINOGI_SOUND_MAX_MIDI);
  }
  function mabinogiSoundMidi(midi, soundMin = null) {
    let m = Number(midi);
    if (mmlRule !== "mabinogi" || !Number.isFinite(m)) return midi;
    const min = Number.isFinite(Number(soundMin)) && soundMin != null ? Number(soundMin) : MABINOGI_SOUND_MIN_MIDI;
    while (m < min) m += 12;
    while (m > MABINOGI_SOUND_MAX_MIDI) m -= 12;
    return m;
  }
  // SLUR_SAME_OCTAVE (마비노기 규칙): 슬러는 첫 음과 같은 옥타브(O 숫자) 안에서만 잇는다.
  // 첫 음 기준 E~D# 창 안이면서 옥타브도 같아야 한다(첫 음이 E~B면 그 옥타브 E~B, C~D#이면 그 옥타브 C~D#).
  // 이렇게 하면 이어진 음을 음 이름만으로 써도 마비노기 해석(창으로 접기)과 스탠다드 해석(지금 옥타브)이 같은 음이 되고,
  // &를 지우거나 손으로 고쳐도 음높이가 바뀌지 않는다. 옥타브 경계(B↔C)를 넘는 진행은 끊고 새로 친다.
  function canSlurMidi(startMidi, midi) {
    if (mmlRule !== "mabinogi") return true;
    const start = Number(startMidi), m = Number(midi);
    return slurFoldMidi(start, m) === m && Math.floor(start / 12) === Math.floor(m / 12);
  }


  // DRUM_SIMPLIFY: 드럼 간소화(공용 · 플레이어와 에디터가 함께 쓴다).
  // 드럼 채널(MIDI 드럼, 마비노기 북 · 심벌즈)은 음높이와 상관없이 같은 소리가 나므로
  // 옥타브 코드(oN, <, >)를 모두 지우고 첫 음 앞에 o2 하나만 둔다. 음 이름 · 길이 · 쉼표 · 볼륨 · 템포는 그대로 둔다.
  // part는 MML 한 파트(쉼표로 나뉜 한 칸, "MML@"과 ";" 없이)다.
  const DRUM_SIMPLIFY_OCTAVE = 2;
  function countDrumOctaveCodes(part) {
    const text = String(part || "");
    return (text.match(/o\s*\d+/gi) || []).length + (text.match(/[<>]/g) || []).length;
  }
  function simplifyDrumPartMml(part, octave = DRUM_SIMPLIFY_OCTAVE) {
    const text = String(part || "");
    const stripped = text.replace(/o\s*\d+/gi, "").replace(/[<>]/g, "");
    const first = stripped.search(/[a-gn]/i);   // 첫 음(음 이름 또는 n 코드) 앞에 옥타브를 한 번만 둔다
    if (first < 0) return stripped;
    return `${stripped.slice(0, first)}o${Math.max(0, Math.min(8, Math.round(Number(octave) || 0)))}${stripped.slice(first)}`;
  }
  // 전체 MML("MML@a,b,c;")에서 drumMask[i]가 참인 파트만 간소화한다. 결과와 지운 옥타브 코드 수를 돌려준다.
  function simplifyDrumMml(mml, drumMask, octave = DRUM_SIMPLIFY_OCTAVE) {
    const source = String(mml || "");
    const mask = Array.from(drumMask || []);
    const match = source.match(/^(\s*MML\s*@)([\s\S]*?)(;?\s*)$/i);
    if (!match || !mask.some(Boolean)) return { mml: source, removed: 0 };
    let removed = 0;
    const parts = match[2].split(",").map((part, index) => {
      if (!mask[index]) return part;
      const before = countDrumOctaveCodes(part);
      const next = simplifyDrumPartMml(part, octave);
      removed += Math.max(0, before - countDrumOctaveCodes(next));
      return next;
    });
    return { mml: `${match[1]}${parts.join(",")}${match[3]}`, removed };
  }

  root.MabiUtils = Object.freeze({
    countDrumOctaveCodes,
    simplifyDrumPartMml,
    simplifyDrumMml,
    DRUM_SIMPLIFY_OCTAVE,
    getNCodeC4Base,
    slurFoldMidi,
    canSlurMidi,
    isTiePitch,
    isMabinogiSoundRange,
    mabinogiSoundMidi,
    mabinogiInstrumentSoundMin,
    MABINOGI_INSTRUMENT_SOUND_MIN,
    MABINOGI_SOUND_MIN_MIDI,
    MABINOGI_SOUND_MAX_MIDI,
    MABI_MAX_SUSTAIN_SECONDS,
    getMmlRule,
    setMmlRule,
    isMabinogiMmlRule,
    setNCodeC4Base,
    nCodeToMidi,
    midiToNCode,
    isDirectoryDataTransferItem,
    getDroppedFiles,
    isFolderOnlyDrag,
    version: "5.1.0",
    clamp,
    clampInt,
    toFiniteNumber,
    sequentialOverlapAmount,
    isIgnorableSequentialOverlap,
    getIgnorableSequentialOverlapTrim,
    toUint8Array,
    copyUint8Array,
    asciiAt,
    readUint16BE,
    readUint32BE,
    inspectMacBinary,
    looksLikeMacBinary,
    macBinaryForkCandidates,
    unwrapMacBinary,
    extractMacBinaryDataFork,
    extractMacBinaryResourceFork,
    unique,
    formatTime,
    composeMml,
    shortError,
    base64ToUint8Array,
    decodeText,
    decodeXml,
    parseXml,
    localName,
    descendantsByLocalName,
    firstDescendantByLocalName,
    childrenByLocalName,
    childByLocalName,
    childText,
    looksLikeZip,
    inflateRaw,
    inflate,
    gunzip,
    unzip,
    findZipEntry,
  });
})();
