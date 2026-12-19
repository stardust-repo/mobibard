# MobiBeats 구현 스펙 스냅샷

마지막 갱신: 2026-12-19 KST  
출시 기준: 이 README와 현재 배포 소스

## 목적

MML 또는 MIDI 연주 정보를 받아 4키·5키·6키 리듬 차트를 자동으로 만들고 브라우저에서 플레이하는 정적 웹 리듬게임입니다. 화면 이름은 `모비비트`입니다.

## 입력과 차트

- MML 문자열 또는 최대 6개 MML 파트 배열을 받습니다. MML은 공용 MML 파서(`MabiMml`)와 시간 모듈(`MabiTime`)로 읽으므로 셋잇단 길이(L3·6·12·24·48)와 `&` 슬러를 다른 제품과 같게 해석합니다.
- `midiBytes`, `midiBuffer`, `midiData`로 전달된 MIDI/KAR 바이트를 받습니다(공용 MIDI 파서).
- MIDI 악기 그룹이 6개를 넘으면 음표 수가 많은 그룹을 우선 유지하고 나머지는 부하가 적은 파트로 합칩니다.
- 제목, 악기 목록(채널별 프리셋), 키 수, 난이도, 노트 오프셋을 함께 받을 수 있습니다.
- 4키 `D F J K`, 5키 `D F SPACE J K`, 6키 `S D F J K L`을 지원합니다.
- EASY / NORMAL / HARD와 노트 접근 배속을 지원합니다.

## 판정과 재생

- Perfect / Great / Good / Miss, 콤보, 점수, 진행률, 곡 시간을 표시합니다.
- 장노트, 키보드, 포인터·터치, 일시정지·재시작·전체 화면을 지원합니다.
- 소리는 공용 SoundBank 계층과 사운드폰트 목록(`soundbank-stack.js`)을 씁니다. 시작 즉시 재생하므로 내장 음원(`assets/default_sf3.js`)을 처음부터 불러오며, 실패하면 Web Audio 간이 신시사이저로 대체합니다.

## 부모 페이지 연동

다른 페이지가 전체 화면 iframe으로 MobiBeats를 열고 메시지로 곡을 넘길 수 있습니다. Simple·Player에는 이 연결 코드(현재 MML 최대 6채널과 채널 악기 프리셋, 병렬 악보는 악보 A)가 남아 있지만, 지금 두 화면에는 MobiBeats를 여는 버튼이 없습니다. MobiBeats는 사이트 맵에서 직접 엽니다.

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

- MML 곡 정보와 악기·키·난이도 설정은 localStorage에 저장할 수 있습니다.
- MIDI 원본 바이트는 중복 저장하지 않습니다.
- 판정 오프셋은 별도 환경 설정으로 저장합니다.

## 주요 구현 파일

```text
mobibeats/index.html
mobibeats/styles.css
mobibeats/js/runtime.js
mobibeats/js/game.js
plugins/common/mml-time.js  plugins/common/mml-parser.js  plugins/common/soundbank-stack.js
plugins/formats/midi/midi-parser.js  plugins/formats/soundbank/soundbank.js
assets/default_sf3.js
```
