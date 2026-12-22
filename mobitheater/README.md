# MobiTheater 구현 스펙 스냅샷

마지막 갱신: 2026-12-19 KST  
출시 기준: 이 README와 현재 배포 소스

## 목적

MML·MIDI 같은 곡을 사운드폰트로 재생하면서, 떨어지는 노트와 3D 건반·연주자·무대로 연주하듯 보여 주고 MP4 영상으로 만드는 페이지입니다. 화면 이름은 `모비시어터`입니다.

## 곡 불러오기

- 파일을 끌어다 놓거나 `파일 열기`로 엽니다. MML 텍스트, 3MLE(`.mml`), MabiIcco(`.mmi`), MIDI, Editor 프로젝트(`.mmlproj.json`)와 공용 포맷 계층의 음악 파일(MusicXML, Guitar Pro, 게임 음원 등)을 읽습니다. 변환기 부속 스크립트는 파일을 열 때만 불러옵니다(`js/sources.js`, Player와 같은 표).
- `MML 붙여넣기`로 MML을 바로 넣습니다.
- Simple·Player·Editor의 `모비시어터` 버튼으로 열면 그 화면의 곡을 받아 바로 엽니다(공용 `theater-link.js`, 같은 출처는 localStorage, 아니면 postMessage). Player의 병렬 악보는 악보 A만 넘어옵니다. Editor는 지금 들리는 채널(음소거·싱글 반영)만 넘깁니다.
- 채널마다 악기 프리셋(내장 음원 0~14 또는 `bank:preset`)을 함께 받으며, 사용자 사운드폰트 악기는 가까운 악기로 바꿉니다.
- MML은 `스탠다드` 규칙으로 읽고 소리 냅니다. 모비바드가 만든 MML은 슬러를 같은 옥타브 안에서만 쓰므로 마비노기 규칙과 해석이 같고, 마비노기 음역 접기 없이 원래 음높이로 들려줍니다.

## 재생

- 재생은 공용 SoundBank 계층과 사운드폰트 목록(`soundbank-stack.js`)을 씁니다. 상단 `사운드폰트`에서 목록을 관리합니다.
- 컨트롤: 재생·일시정지(`k`), 음소거(`m`), 전체 화면(`f`), ←/→ 5초 이동, 재생 위치, 볼륨, 공간 사운드(3D).
- **공간 사운드(3D)**: 공용 `spatial-audio.js`·`spatial-room.js`로 채널마다 스피커를 두고, 캐릭터를 끌어 칸 단위로 옮기며 듣습니다(정면 고정, 스피커와 겹쳐 설 수 있음). 켜 두면 MP4 영상에도 그대로 담깁니다.
- **이퀄라이저**: 기본 · 저음 강조 · 고음 강조 · 중음 강조 · 부드럽게 · 선명하게 · 라우드니스 프리셋과 대역별 사용자 정의를 제공하고, 내 프리셋으로 이름을 붙여 저장·삭제할 수 있습니다. 재생과 MP4 오디오에 함께 적용되며, 올린 대역이 있으면 소리가 깨지지 않도록 전체 볼륨을 자동으로 조금 낮춥니다.
- 슬러(`&`)로 이은 음은 새로 치지 않고 음높이만 바꿔 재생합니다.

## 플레이 방식

- `자동`, `피아노 건반`, `오케스트라 스테이지`, `1인칭 피아니스트`, `1인칭 기타리스트`, `스트릿 오르간`, `포토플레이어`, `엘렉톤` 중에서 고릅니다.
- 건반 눌림과 소리(빛)를 나눠 보여 주고, 서스테인 페달을 반영합니다. 악보형 곡에는 페달 계획을 세워 씁니다(`js/pedal-plan.js`).
- 1인칭 피아니스트는 손·다리·엄지 동작을 타건 규칙에 맞춰 움직이며 드럼 파트는 연주하지 않습니다. 1인칭 기타리스트는 프렛 자세와 일정한 박마다 휘두르는 응원봉을 보여 줍니다.
- **카메라 연출**: 고정 또는 자동 연출. **3D 시점**은 끌어서 회전하고 휠로 확대하며 `시점 초기화`로 되돌립니다.

## 설정

- 노트 속도(0.5~3배), 시작 공백(첫 노트 앞)·끝 공백(마지막 노트 뒤, 초 단위)
- 건반 범위: 자동(곡에 맞춤) / 전체(88건반)
- 화면 해상도: 자동(느리면 낮춤) / 원본(화면 그대로) / 4K / QHD / FHD / HD
- 언어(5개 언어, 다른 제품과 공유)

## 재생목록

- 파일을 여러 개 추가해 재생목록으로 이어 듣습니다. 재생 방식은 `1회 순차 / 셔플 반복 / 루프 반복`입니다.
- 이전 곡 `Shift+P`, 다음 곡 `Shift+N`. 항목 삭제와 모두 지우기를 지원합니다.

## MP4 영상 만들기

- 곡 처음부터 끝까지(시작·끝 공백 포함) 화면을 H.264 MP4로 만듭니다(`js/recorder.js`, `js/mp4-mux.js`). 최신 Chrome·Edge가 필요합니다.
- 선택지
  - 화면 비율: 가로형 / 세로형
  - 해상도: HD 720p / FHD 1080p(기본) / QHD 1440p / 4K 2160p
  - 프레임: 30fps / 60fps(기본)
  - 압축률: 고화질(파일 큼) / 표준(권장) / 작은 파일
  - 오디오: 포함(192kbps) / 고음질(320kbps) / 없음
  - 인트로: 없음 또는 몇 초 동안 커버 이미지·제목·설명(선택)을 보여 줌. 블러 배경색은 자동(커버 이미지 색) 또는 색상·톤으로 고름
- 예상 파일 크기와 길이를 미리 보여 주고, 만드는 동안 단계와 남은 시간을 표시합니다. 끝나면 파일을 저장하며 `다시 저장`할 수 있습니다.
- 기기가 해당 해상도·프레임의 H.264를 만들 수 없으면 낮은 설정을 권합니다. AAC를 만들 수 없는 브라우저는 Opus로, 오디오 인코딩을 못 하는 브라우저는 소리 없이 만듭니다.

## 주요 구현 파일

```text
mobitheater/index.html
mobitheater/theater.css
mobitheater/js/theater.js       앱 · 재생 · 설정 · 재생목록 · 이퀄라이저 · 영상 만들기 화면
mobitheater/js/sources.js       원본 파일 읽기(변환기 지연 로드, 3MLE · MMI)
mobitheater/js/renderer.js      떨어지는 노트 · 건반 화면(WebGL2)
mobitheater/js/stage.js         오케스트라 스테이지
mobitheater/js/pianist.js       1인칭 피아니스트
mobitheater/js/guitarist.js     1인칭 기타리스트
mobitheater/js/organ.js  organ-poster.js   스트릿 오르간
mobitheater/js/fotoplayer.js    포토플레이어
mobitheater/js/electone.js      엘렉톤
mobitheater/js/pedal-plan.js    서스테인 페달 계획
mobitheater/js/recorder.js  mp4-mux.js     MP4 영상 만들기
plugins/common/theater-link.js  plugins/common/spatial-audio.js  plugins/common/spatial-room.js
plugins/common/soundbank-stack.js  plugins/formats/
```
