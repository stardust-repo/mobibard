# 모비바드 v6.5

마지막 갱신: 2026-12-19 KST


모비바드는 브라우저에서 실행되는 음악 파일 변환·MML 생성·피아노롤 편집·연주 영상·리듬게임 도구 모음입니다. 이 문서는 저장소 전체에 공통으로 적용되는 구조와 규칙을 요약합니다. 각 제품의 현재 구현 상태는 해당 폴더의 `README.md`를 기준으로 확인합니다.

## 제품

| 제품 | 폴더 | 한 줄 설명 |
|---|---|---|
| Simple (MML 간편 생성기) | `simple/` | 연주 파일을 복잡한 설정 없이 1~6채널 MML로 자동 변환 |
| Player (MML 생성기) | `player/` | 채널 배정·세부 옵션·피아노롤·미리듣기를 갖춘 상세 생성기. 병렬 악보로 최대 12채널 |
| Editor (MML 편집기) | `editor/` | MML·MIDI를 피아노롤에서 편집하고 채널·템포·참조 오디오를 프로젝트로 관리 |
| AI 키트 | `agent/` | AI에게 건네면 마비노기 MML과 연주 파일을 요청대로 점검·수정·변환하게 해 주는 문서·스크립트 묶음 |
| MobiTheater (모비시어터) | `mobitheater/` | MML·MIDI 노트를 건반·3D 무대로 연주하듯 보여 주고 MP4 영상으로 만듦 |
| MobiBeats (모비비츠) | `mobibeats/` | MML · MIDI · MabiIcco · 3MLE · 프로젝트 · 악보 파일에서 4·5·6키 리듬 차트를 만들고 바로 플레이 |
| RollScriptor | `rollscriptor/` | 피아노 롤 영상의 건반 색 변화를 분석해 MIDI로 복원 |
| VeloScriptor | `veloscriptor/` | MIDI와 같은 연주의 오디오를 비교해 Note On Velocity를 다시 계산 |

## 마비노기 MML 공통 규칙

Simple·Player·Editor·MobiTheater·MobiBeats는 같은 공용 MML 파서(`plugins/common/mml-parser.js`, `MabiMml`)와 공용 시간 모듈(`plugins/common/mml-time.js`, `MabiTime`)을 씁니다.

- **길이 격자**: 내부 길이는 온음표 192칸입니다. 일반 길이(1·2·4·8·16·32·64와 점음표)와 셋잇단 길이(L3·6·12·24·48)를 모두 읽고 씁니다. 한 길이로 쓸 수 없는 음은 같은 음 이름을 `&`로 잇습니다.
- **MML 규칙**: `마비노기`와 `스탠다드` 두 가지가 있습니다. 마비노기 규칙은 게임의 `&` 동작을 따릅니다. 같은 음 이름은 타이, 다른 음은 슬러이고, 이어진 음의 음높이는 첫 음 기준 E~D#(12반음) 창 안에서 정합니다. 모비바드가 만드는 MML은 슬러를 같은 옥타브의 C~D# 또는 E~B 구역 안에서만 이어, 두 규칙의 해석이 같게 나옵니다.
- **지속 시간**: 마비노기 규칙에서는 한 번 친 음(슬러로 이은 묶음 포함)이 3초를 넘으면 끊고 새로 칩니다.
- **음역**: 소리는 O1 E~O7 E 범위에서 납니다. 플루트·샬루모는 O2 E, 고양이의 하모니카는 O4 G가 아래 끝입니다. 범위 밖의 음은 같은 음 이름으로 옮겨서 재생합니다.
- **글자 수**: 채널마다 따로 셉니다. Simple·Player·Editor는 채널당 2,400자를 기준으로 악보를 페이지(파트)로 나누며, 모든 채널을 같은 지점(공통 쉼표 우선, 공용 `plugins/common/split-search.js`)에서 자릅니다. 게임은 2,400자를 넘는 채널을 잘라 내므로, 긴 곡은 나눈 악보를 페이지별로 넣어야 합니다.
- **병렬 악보**: Player는 악보 A(채널 1~6)와 악보 B(채널 7~12)를 함께 다룰 수 있습니다. A와 B는 같은 지점에서 나뉘며 각자 첫 채널에 템포를 가집니다. MobiTheater·MobiBeats로는 악보 A만 넘깁니다.

## MIDI → MML 변환 공통 규칙

- 변환 진입점은 `plugins/common/midi-to-mml.js`(`MabiMidi`)이고, 채널 정리 엔진은 `plugins/common/mml-arranger.js`(`MabiArranger`)입니다. Simple의 자동 변환과 Player의 자동 정리·추천 선택이 같은 엔진을 씁니다.
- **주자와 악기**: 메인 주자와 나머지 주자마다 마비노기 악기를 고르거나 `자동`으로 둡니다. 판단 기준은 `악기`(악기 단위 일치 중시) · `균형` · `문맥`(전체 선율 흐름 중시)입니다. 원본 악기 파트를 마비노기 악기 단위로 묶고, 정확히 같은 악기 > 같은 계열(건반: 피아노·축음기 / 발현: 하프·류트·포크 기타·만돌린 / 찰현: 바이올린 / 관: 플루트·샬루모·하모니카·고양이의 하모니카 / 말렛: 실로폰·오르골) > 같은 지속 방식 순의 대체 악기 점수로 배분합니다. 보컬(합창·목소리) 파트는 따로 묶어 나누되 바이올린으로 배정하고, 고양이의 하모니카는 직접 고를 때만 씁니다. 자동으로 고른 악기와 직접 고른 악기는 같은 경로로 처리합니다.
- **빈 마디 채우기**: 악기를 정한 주자는 원본 파트가 쉬는 마디를 비슷한 악기 파트로, 메인 주자는 그 마디의 선율로 채웁니다.
- **드럼**: MIDI 10번 채널 타악기는 북(Skin) · 심벌즈(Metal) · 기타(Other) 세 그룹으로 나눕니다(공용 `MabiMidi.drumGroupOf`, `plugins/common/default-instrument-map.js`의 목록). 팀파니·태고 같은 북 계열은 북 · 심벌즈 정리에 들어가고, 음높이가 있는 타악기는 일반 악기로 다룹니다. `드럼 변환`은 북 · 심벌즈(기본) 또는 원본 그대로를 고르며, `드럼 간소화`는 타악기 채널의 옥타브 코드를 지워 글자 수를 줄입니다.
- **곡 시작점**: 원곡에서 가장 먼저 나오는 노트(배정하지 않은 악기여도)와 그 앞의 공백을 기준으로 시작 위치를 맞춥니다.
- **연주 조작**: 파일에 기록된 피치벤드·포르타멘토·레가토는 슬러로, 서스테인 페달은 음 길이로 옮깁니다. 리버브(CC91, 기본값 40을 넘는 만큼)와 코러스(CC93) 기록이 있으면 에코·코러스 효과 음을 같은 악기 채널의 빈 자리(Player) 또는 그룹마다(Editor) 만듭니다. 기록이 없으면 해당 옵션은 잠깁니다.
- **겹침 판정**: Simple·Player·Editor는 같은 공용 1/64 겹침 규칙을 씁니다. 서로 다른 시작점의 순차 노트가 64분음표 1개 이하만 겹치고, 선행 노트를 잘라도 최소 1/64 길이가 남을 때만 비겹침으로 봅니다.
- **노트 배분**: Editor의 노트 모으기·불러오기 채널 수 제한은 Player와 같은 공용 `assignNotesToVoices`를 씁니다.
- **최적화**: 공용 MML 최적화기(`plugins/common/mml-optimizer.js`)가 템포 간소화(직전 템포와 차이 4 BPM 이하 생략), 볼륨 간소화(변화량 1 이하 생략, 채널 최저·최고 볼륨 보존), 쉼표 정리, 슬러 규칙 적용, 시작 공백을 맡습니다.

## 파일 형식

- `.mid`, `.midi`, `.kar`는 하나의 공용 MIDI 포맷으로 처리하며 KAR의 가사·텍스트 메타 이벤트도 보존합니다.
- PlayStation 계열은 PS1 `.seq`·`.sep`, PS2 `.sq`·`.bq`와 PSF1/PSF2 xSF 컨테이너를 공용 MIDI로 정규화합니다. Sony SEQ/SQ의 전용 Bank Select는 Bank 0으로, 채널 10의 비표준 타악기 Key는 GM 타악기 영역으로 재배치합니다. PSF 컨테이너 안의 표준 MIDI·Sony SEQ·PS2 SQ·SquareSoft AKAO v1.0/v2를 탐색하며, AKAO의 12개 드럼 슬롯도 GM 타악기로 바꿉니다. MiniPSF의 외부 라이브러리나 게임 고유 드라이버가 필요한 경우에는 단독 파일만으로 변환이 제한될 수 있습니다.
- Nintendo 계열은 DS `.sseq`·`.ssar`·`.sdat`, Wii `.brseq`·`.rseq`·`.brsar`, 3DS `.bcseq`·`.cseq`·`.bcsar`, Wii U/Switch `.bfseq`·`.fseq`·`.bfsar`와 DS xSF `.2sf`·`.ncsf` 계열을 처리합니다. SDAT은 SSEQ↔SBNK 연결을 따라 Drumset·PSG Wave·PSG Noise를 GM으로 정규화하며, 악기 Bank를 얻을 수 없으면 원본 Program 번호를 GM Bank 0의 대체 음색으로 씁니다.
- Sega Saturn SEQ, Mega Drive/Genesis XGM/XGM2, VGM/VGZ, GYM, S98 사운드칩 로그와 XMI·HMP·HMI, Tracker(MOD/S3M/XM/IT)를 공용 MIDI로 바꿉니다.
- MusicXML·MXL·MNX·Finale(MUS/MUSX)·MuseScore(MSCZ/MSCX)·Guitar Pro 3/5·VOCALOID(VSQ/VSQX/VPR)·UTAU(UST)·OpenUtau(USTX)·Synthesizer V(SVP/S5P)·CeVIO(CCS)는 표준 MIDI로 정규화된 뒤 같은 공용 MIDI 파서를 씁니다. 고급 기보와 레이아웃은 단순화됩니다.
- 3MLE(`.mml`)·MabiIcco(`.mmi`)·MML 텍스트(`.txt`)와 Editor 프로젝트(`.mmlproj.json`)를 읽습니다.
- 3MLE·MabiIcco의 음 길이는 192칸 시간 격자로 바꿔 셋잇단(L3·6·12·24·48)을 그대로 두고, 32~255 밖의 템포는 범위 안으로 맞춥니다. 확장자가 `.mmi`여도 내용이 3MLE이면 3MLE로 읽으며, 한 채널에 쉼표로 붙여 넣은 성부는 채널로 나누며, 3MLE의 채널 악기는 파일 끝 `[3MLE EXTENSION]`에서 읽습니다(`plugins/formats/3mle/format-3mle.js`).
- Classic Mac의 MacBinary 컨테이너(`.bin`·`.macbin`, 확장자 없는 파일 포함)는 공용 유틸리티가 Data Fork·Resource Fork·보조 헤더와 내부 시그니처로 실제 형식을 판별합니다.
- 포맷 정규화 정책은 `plugins/formats/NORMALIZATION_RULES.md`에 기록합니다. 원본에서 확실히 얻을 수 있는 Tempo·Velocity·Volume·Expression·Pan·Program/Bank·Drum 정보만 옮기며, 값과 의미를 알 수 없을 때만 Tempo 120 BPM, Velocity 96을 씁니다. Velocity·CC7·CC11은 MIDI 단계에서 분리해 보존하고 MML/Editor 단계에서 한 번만 합성합니다.
- 오디오(WAV/MP3/OGG/OPUS/M4A/AAC/FLAC/WEBM/AIFF)는 공용 Wave2MIDI(`plugins/ai/wave2midi/`, 모델 v2.2)로 악기별 MIDI를 만든 뒤 같은 변환 경로를 탑니다. 변환은 브라우저 Worker에서 하며 파일은 업로드하지 않습니다. 최대 30분입니다.
- 로컬 파일 선택은 공용 그룹형 파일 선택기(`plugins/common/supported-files-ui.js`)를 쓰고, 지원하지 않는 환경에서는 `accept` 기반 파일 입력으로 대체합니다. 지원 파일 팝업은 `표준 음악 · 악보`, `음악 편집기`, `콘솔`, `보컬 편집기`, `프로젝트 · MML`, `오디오`로 나눠 보여 줍니다.

## 저장과 내보내기

- **Editor 프로젝트**(`.mmlproj.json`, `mml-piano-roll-project` 형식): Editor의 저장 형식입니다. Simple·Player의 `로컬 저장`·`구글 저장`도 이 형식으로 저장합니다. 채널은 파트, 채널 악기는 재생 소리, 노트·템포는 저장하는 MML 그대로이며, MML 원문(`sourceMml`)을 함께 넣어 Simple·Player에서 다시 열면 같은 MML로 복원합니다. 읽기·쓰기는 공용 `plugins/formats/editor-project/format-editor-project.js`(`MabiEditorProject`)가 맡습니다.
- **MIDI 저장**: Simple·Player는 공용 `plugins/common/mml-midi.js`(공용 MML 파서 + `MabiMusicFormats.buildMidi`, 480 PPQ)를 씁니다. 볼륨 V1~V15는 다시 불러와도 같은 V가 되는 세기로 쓰고, V0 노트는 소리가 없으므로 저장하는 MIDI에는 넣지 않습니다. Player가 노트를 다시 배치할 때 쓰는 내부 MIDI에는 V0 표시와 함께 남깁니다(`keepSilent`). 기본 MobiBard 음원 프리셋은 Editor MIDI 내보내기와 같은 표로 GM 악기 번호로 바꿉니다(Piano 0, Chalumeau 71, Flute 73, Harp 46, Lute 24, Mandolin 15, Violin 40, Xylophone 13, MusicBox 10, Guitar 25, Harmonica 22, Cat 53, Gramophone 0). BigDrum·Cymbals는 GM 드럼 채널(10번)의 Bass Drum 1(36)·Crash Cymbal 1(49)로, 뱅크 128은 드럼 채널로 보냅니다.
- **오디오 저장**: Editor·Player·Simple 공통으로 48 kHz 스테레오 Ogg Vorbis입니다(`plugins/common/audio-export.js`).
- Simple·Player의 `저장` 메뉴(오디오 저장 · MIDI 저장 · 로컬 저장 · 구글 저장)는 공용 `plugins/common/save-menu.js`입니다. Google Drive 저장 폴더는 `MML_Mobibard`입니다.

## 소리

- SF2·SF3·DLS 해석과 샘플 준비는 공용 SoundBank 계층(`plugins/formats/soundbank/soundbank.js`)이 맡습니다.
- 내장 기본 음원은 자체 제작 `MobiBard_Instruments` v3.0(`assets/default_sf3.js`)이며, Piano·Chalumeau·Flute·Harp·Lute·Mandolin·Violin·Xylophone·MusicBox·Guitar·Harmonica·Cat Harmonica·BigDrum·Cymbals·Gramophone의 15개 프리셋(0~14)을 제공합니다. 페이지에 직접 넣지 않고 처음 필요할 때 `loadEmbeddedSoundBank()`가 불러오며(MobiBeats는 시작 즉시), 0.25초 넘게 걸리면 `mobibard:default-soundbank` 이벤트로 "내려받는 중" → "준비 완료" 토스트를 띄웁니다.
- **사운드폰트 목록**: 공용 `plugins/common/soundbank-stack.js`가 사용자 사운드폰트를 여러 개 쌓아 모든 제품이 함께 씁니다. 위에 있는 사운드폰트가 우선이고, 맞는 악기가 없으면 다음 사운드폰트를 찾으며, 내장 음원은 항상 맨 아래에 남습니다. MobiBard 호환 표식이 있는 사운드폰트는 마비노기 악기 배치로 연결합니다.
- 공개 다운로드는 버전이 파일명에 들어간 ZIP입니다: `assets/MobiBard_Instruments_v3.0_sf3.zip`·`assets/MobiBard_Instruments_v3.0_dls.zip`(이전 버전 `..._v2.0_*.zip`·`..._v1.0_*.zip` 유지). DLS가 원본이고 SF3는 이를 Ogg Vorbis(q8)로 변환한 파일로, 내장 기본 음원과 같습니다. MobiBard Instruments는 **stardust-io**가 제작했으며 **MIT License**로 배포합니다. 각 ZIP에 `LICENSE.txt`와 `README_KO.md`가 들어 있고, 전문은 `assets/MobiBard_Instruments_LICENSE.txt`에 있습니다.
- Wave2MIDI 모델(`plugins/ai/wave2midi/model/`)은 **stardust-io** 제작 **CC BY-NC 4.0 (비상업 이용 전용)**이며 안내문은 `plugins/ai/wave2midi/model/LICENSE`에 있습니다.
- **공간 사운드(3D)**: Player·Editor·MobiTheater는 공용 `plugins/common/spatial-audio.js`(HRTF 거리·방향, 돔·사각 방 잔향)와 `plugins/common/spatial-room.js`(스피커·캐릭터 배치 화면)를 씁니다. 채널마다 스피커를 두고, 캐릭터를 끌어 칸 단위로 옮기며 들을 수 있습니다(정면 고정, 스피커와 겹쳐 서서 연주자 자리에서도 들을 수 있음).

## 제품 연결

- **MobiBeats**: 시작 화면의 `파일 열기`나 끌어다 놓기로 곡을 직접 엽니다. MIDI와 공용 형식은 Simple과 같은 채널 정리 엔진(`MabiMidi.arrangeMidiToMml`)으로 6채널 MML이 되고, 드럼이 있으면 북 · 심벌즈 채널을 둡니다. 채널 악기는 기본 음원의 모비바드 악기(15종)입니다. Simple · Player(저장 왼쪽 `이동` 메뉴의 `모비비츠`) · Editor(파일 메뉴 `모비비츠로 열기`)는 공용 `plugins/common/mobibeats-link.js`로 MobiBeats를 새 창으로 열고 현재 MML(병렬 악보는 악보 A)과 채널 악기, 화면 언어를 넘깁니다. MobiBeats 화면은 5개 언어를 지원합니다.
- **MobiTheater**: Simple·Player·Editor의 `모비시어터` 버튼은 공용 `plugins/common/theater-link.js`로 새 창을 열어 지금 곡을 넘깁니다. 같은 출처면 localStorage로, 그렇지 않으면 postMessage로 전달합니다.

## 공통 화면과 다국어

- 한국어·일본어·영어·중국어 간체·번체를 지원합니다. 공용 다국어 규칙은 `plugins/common/I18N_SPEC.md`이며, Locale key는 짧은 영어 semantic key만 씁니다. 초기 언어 결정은 페이지 본문·Analytics보다 먼저 합니다. 언어 설정은 제품끼리 공유합니다.
- 상단 사이트 맵(`plugins/common/site-navigation.js`)으로 제품 사이를 이동합니다.
- 공용 재생 컨트롤 아이콘(`assets/icons/`)과 Guest 아이콘을 Simple·Player·Editor가 함께 씁니다.
- 검색 노출: 각 제품 페이지에 정적 `title`/`meta description`/canonical/Open Graph/JSON-LD를 두고 루트 `sitemap.xml`을 제공합니다. `plugins/common/seo-title.js`가 언어를 바꿔도 제품별 접미사를 유지합니다.
- 외부 브라우저 런타임 라이브러리는 `plugins/vendor/`에 버전 고정으로 관리하며 실행 중 외부 CDN을 쓰지 않습니다(Wave2MIDI의 ONNX Runtime은 사본이 없을 때만 같은 버전의 jsDelivr를 씁니다). 라이선스·출처는 `THIRD-PARTY-NOTICES.md`와 각 vendor 폴더에 보존합니다.

## 공용 플러그인 구조

```text
plugins/
  common/       여러 제품이 공유하는 일반 기능 (MML 파서·시간·최적화, MIDI→MML, 채널 정리, 저장 메뉴, 공간 사운드 …)
  formats/      MIDI, 게임 시퀀스, 악보 파일, Guitar Pro, 보컬, MMI, Editor 프로젝트, SF2·SF3·DLS 처리
  ai/           Wave2MIDI (오디오 → MIDI)
  google/       Google Drive, 로그인, Firebase 설정·분석
  vendor/       버전 고정 외부 라이브러리
```

제품 전용 코드는 다른 제품이 직접 참조하지 않습니다. 두 제품 이상에서 필요해지면 공용 계층으로 올린 뒤 함께 씁니다.

## 문서 운영 기준

- 제품 버전과 저장소 공통 사실은 이 루트 문서에서만 관리합니다.
- 각 제품 폴더의 README는 마지막 갱신 시점의 구현 스펙 스냅샷입니다. 누적 변경 이력이나 제품 버전 번호를 남기지 않습니다.
- 매 수정마다 버전을 올리지 않으므로 각 README의 마지막 갱신 날짜로 수정 전후를 구분합니다.
- `agent/`는 마비노기 MML AI 키트입니다. 모비바드를 모르는 AI도 MML을 규칙대로 점검·수정·변환할 수 있게 만든 독립 문서(`docs/`)와 Python 스크립트(`scripts/mabimml.py`)이며, 사이트의 `agent/` 안내 페이지와 첫 화면의 `AI 키트` 카드로 내려받습니다. 공용 MML·MIDI 규칙이 바뀌면 키트 문서와 스크립트도 함께 고칩니다(`agent/README.md`). 제품 README를 대신하지 않습니다.
