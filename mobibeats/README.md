# MobiBeats 구현 스펙 스냅샷

마지막 갱신: 2026-12-21 KST (4단계: 연결 · 다국어)  
출시 기준: 이 README와 현재 배포 소스

## 목적

MML 또는 MIDI 연주 정보를 받아 4키·5키·6키 리듬 차트를 자동으로 만들고 브라우저에서 플레이하는 정적 웹 리듬게임입니다. 화면 이름은 `모비비츠`입니다.

## 입력과 차트

- 시작 화면 · 연주 정보 창의 `파일 열기`, 또는 화면에 끌어다 놓기로 곡 파일을 엽니다(`js/source-loader.js`, `window.MobiBeatsSource`).
  - MML 텍스트(.txt): 파일 안의 첫 `MML@ … ;`를 씁니다.
  - 3MLE(.mml/.3mle) · MabiIcco(.mmi): Player와 같은 읽기 규칙입니다. MabiIcco의 tempo= 줄과 트랙 시작 위치를 MML 안으로 옮기고, 트랙 악기(program)를 모비바드 악기로 바꿉니다. 3MLE도 파일에 적힌 채널 악기를 씁니다.
  - 모비바드 프로젝트(.mmlproj.json): 저장된 MML 원문(sourceMml)이 있으면 그 MML과 채널 악기를 씁니다. 없으면 MIDI로 바꿔 아래 규칙을 따릅니다.
  - MIDI와 공용 형식(MusicXML · MuseScore · Guitar Pro · 보컬 편집기 · 콘솔 시퀀스 등, `music-format-core.js`): MIDI로 바꾼 뒤 Simple과 같은 채널 정리 엔진(`MabiMidi.arrangeMidiToMml`, 6채널 = 주 3 + 보조 3, 64분 격자)으로 MML과 채널 악기를 만듭니다. 파일에 드럼이 있으면 보조 채널 끝자리를 북(가죽) · 심벌즈(금속) 채널로 씁니다.
  - 6채널을 넘는 MML · MabiIcco · 3MLE 채널은 앞 6개만 쓰고, 뺀 수를 알립니다.
- MML 문자열 또는 최대 6개 MML 파트 배열을 메시지 · API로도 받습니다. MML은 공용 MML 파서(`MabiMml`)와 시간 모듈(`MabiTime`)로 읽으므로 셋잇단 길이(L3·6·12·24·48)와 `&` 슬러를 다른 제품과 같게 해석합니다.
- `midiBytes`, `midiBuffer`, `midiData`로 전달된 MIDI/KAR 바이트도 위 MIDI 규칙으로 MML이 됩니다.
- 채널 악기는 기본 음원의 모비바드 악기 id(`piano` · `flute` · `drum` · `metal` 등 15종, `default-instrument-map.js`)입니다. 예전 값(`"0:12"` 같은 기본 음원 프리셋 번호, GM 번호)도 받아서 맞춥니다.
- 제목, 키 수, 난이도, 노트 오프셋을 함께 받을 수 있습니다.
- 4키 `D F J K`, 5키 `D F SPACE J K`, 6키 `S D F J K L`을 지원합니다.
- EASY / NORMAL / HARD와 노트 접근 배속을 지원합니다.

## 차트 만들기

- 채널마다 `노트`를 켜고 끌 수 있습니다(연주 정보 창 · `chartParts` 6개 참거짓). 끈 채널은 노트 없이 배경 연주만 합니다. 기본은 모두 켬이며, 곡과 함께 저장됩니다.
- 음높이 노트는 곡의 음역에 맞춰 낮은 음을 왼쪽, 높은 음을 오른쪽 레인에 놓고, 같은 채널의 오르내림을 따라갑니다.
- 북(`drum`) · 심벌즈(`metal`) 채널은 음높이가 없으므로 북은 왼쪽 절반, 심벌즈는 오른쪽 절반 레인에 놓고, 그 안에서는 가장 오래 쉰 레인을 골라 같은 키 연타를 줄입니다. 모두 단노트입니다.
- 2박 이상인 음은 장노트입니다. 마비노기는 모든 음을 3초 뒤에 놓으므로(`MabiUtils.MABI_MAX_SUSTAIN_SECONDS`) 장노트 끝도 3초까지이고, 소리가 0.45초보다 짧으면 단노트로 둡니다. 게임 소리도 3초에서 끊습니다.
- 난이도는 목표 밀도로 맞춥니다. NORMAL은 1초 창에 입력 4번 · 묶음 간격 0.13초 이상 · 동시 2개까지, EASY는 2번 · 0.2초 · 1개까지입니다. 정박 · 긴 음 · 큰 소리 묶음부터 남기므로 성긴 곡은 거의 그대로이고 빽빽한 구간만 덜어 냅니다. HARD는 레인이 허락하는 노트를 모두 씁니다.
- 시작 화면에 곡 전체 채보 미리보기(레인별 노트 · 장노트 막대 · 북 · 심벌즈 점)를 보여 줍니다.

## 설정 · 기록

- 오른쪽 위 ⚙ 설정에서 4 · 5 · 6키마다 레인 키를 바꿉니다(`mobibeats-key-bindings-v1`). 같은 구성 안에서 이미 쓰는 키를 고르면 두 레인을 맞바꾸고, `Esc`는 일시정지 키라 쓸 수 없습니다. `기본 키로`로 되돌립니다.
- 놓친 노트 소리(기본 켬, `mobibeats-settings-v1`): Miss가 난 노트(장노트를 일찍 뗀 것 포함)의 남은 소리를 0.06초 안에 줄입니다. 이미 울린 앞부분은 그대로입니다.
- 최고 기록(`mobibeats-records-v1`): 곡(MML + 노트 채널 설정) · 키 수 · 난이도마다 최고 점수 · 랭크 · 정확도 · FULL COMBO 여부를 저장해 시작 화면에 보이고, 결과 화면에 NEW RECORD를 알립니다. 곡은 최근 200개까지 둡니다.
- 최근 곡(`mobibeats-recent-v1`): 파일 · 연주 정보 · 메시지 · API로 연 곡 8개를 MML · 악기 · 노트 채널 설정과 함께 저장합니다. 시작 화면의 `최근 곡`에서 다시 엽니다. 저장 공간이 모자라면 오래된 곡부터 뺍니다.
- 오프셋 제안: 한 곡을 마치면 맞힌 노트(16개 이상)의 입력 시점 가운데값을 보고, 10ms 이상 어긋났으면 결과 화면에 맞출 노트 오프셋을 보여 줍니다. `오프셋에 반영`으로 바로 적용합니다.

## 판정과 재생

- Perfect / Great / Good / Miss, 콤보, 점수, 진행률, 곡 시간을 표시합니다.
- 장노트, 키보드, 포인터·터치, 일시정지·재시작·전체 화면을 지원합니다.
- 소리는 공용 SoundBank 계층과 사운드폰트 목록(`soundbank-stack.js`)을 씁니다. 채널 악기의 모비바드 프리셋(0~14)을 사운드폰트 목록에 먼저 묻고, 없으면 내장 음원(`assets/default_sf3.js`)을 씁니다. 시작 즉시 재생하므로 내장 음원을 처음부터 불러오며, 실패하면 Web Audio 간이 신시사이저로 대체합니다.

## 화면

- 왼쪽 위 사이트 맵(공용 `site-navigation.js`)으로 다른 제품에 갈 수 있습니다. iframe 안에서는 숨깁니다.
- 한국어 · 日本語 · English · 简体中文 · 繁體中文을 지원합니다(`js/i18n.js`). 언어는 다른 제품과 같은 규칙(주소 `?lang=` → 저장값 `mobibard.player.language` → 브라우저 언어 → 영어)으로 정하고, ⚙ 설정의 언어에서 바꾸면 페이지를 다시 엽니다. 한국어 문구를 키로 쓰며, 태그가 섞인 문단은 `data-i18n-html`로 통째로 바꿉니다.

## 다른 제품에서 열기

- Simple · Player의 저장 왼쪽 `이동` 메뉴에 있는 `모비비츠`, Editor 파일 메뉴의 `모비비츠로 열기`가 공용 `plugins/common/mobibeats-link.js`로 새 창을 엽니다.
- 넘기는 값: `{ title, mml, instruments, chartParts?, sourceLabel? }`. 같은 출처면 localStorage(`mobibard.mobibeats.handoff`, 10분 안 · 같은 id만)로, 아니면 `mobibeats:ready` → `mobibeats:song` 메시지로 받습니다. 주소에는 `#handoff=id`와 화면 언어(`?lang=`)가 붙습니다.
- 받은 곡은 최근 곡에 남습니다.

## 부모 페이지 연동

다른 페이지가 전체 화면 iframe으로 MobiBeats를 열고 메시지로 곡을 넘길 수도 있습니다(예전 방식, Simple · Player에 코드가 남아 있지만 지금은 위의 새 창 방식을 씁니다).

수신:

```text
MML_RHYTHM_LOAD
LOAD_RHYTHM_SCORE
MML_RHYTHM_SCORE
MML_RHYTHM_OPEN
```

송신:

```text
MML_RHYTHM_READY
MML_RHYTHM_LOADED
MML_RHYTHM_ERROR
MML_RHYTHM_RESULT
MML_RHYTHM_CLOSE
```

## 직접 호출 API

```text
window.MobiBeats.loadScore(data)
window.MobiBeats.loadMidi(bytes, options)
window.MobiBeats.parseMidi(bytes, options)
window.MobiBeats.loadSoundBank(source, options)
window.MobiBeats.start()
window.MobiBeats.pause()
window.MobiBeats.resume()
window.MobiBeats.getChartInfo()
window.MobiBeats.getScoreData()
```

## 저장

- 마지막으로 연 곡의 MML(파일에서 바꾼 MML 포함)과 악기·키·난이도 설정을 localStorage에 저장합니다.
- 원본 파일 바이트는 저장하지 않습니다.
- 판정 오프셋은 별도 환경 설정으로 저장합니다.

## 주요 구현 파일

```text
mobibeats/index.html
mobibeats/styles.css
mobibeats/js/runtime.js
mobibeats/js/i18n.js
mobibeats/js/source-loader.js
mobibeats/js/game.js
plugins/common/mml-time.js  plugins/common/mml-parser.js  plugins/common/soundbank-stack.js
plugins/common/midi-to-mml.js  plugins/common/mml-arranger.js  plugins/common/default-instrument-map.js
plugins/common/supported-files-ui.js  plugins/common/site-navigation.js
plugins/formats/music-format-core.js  plugins/formats/**  plugins/formats/mmi/format-mmi.js  plugins/formats/3mle/format-3mle.js
plugins/formats/midi/midi-parser.js  plugins/formats/soundbank/soundbank.js
assets/default_sf3.js
```
