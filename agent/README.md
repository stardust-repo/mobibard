# 마비노기 MML AI 키트

마지막 갱신: 2026-12-20 KST

AI(ChatGPT · Claude · Gemini 등)에게 건네면, 그 AI가 **마비노기 모바일 연주용 MML과 연주 파일을 요청대로 점검 · 수정 · 변환**할 수 있게 만든 문서 · 스크립트 묶음입니다. 모비바드에 쌓인 MML 규칙과 변환 노하우를 프로그램 없이 읽을 수 있는 문서로 정리했습니다.

- 안내 페이지: https://stardust-repo.github.io/mobibard/agent/
- 한 번에 받기: [mabinogi-mml-ai-kit.zip](mabinogi-mml-ai-kit.zip)

## 사람이 쓰는 법

1. `mabinogi-mml-ai-kit.zip`을 받아 AI 대화에 첨부합니다. 압축을 풀어 파일 여러 개를 올려도 됩니다.
2. 이렇게 요청합니다. "첨부한 AI_GUIDE.md부터 읽고, 이 MML을 2키 올려 줘"
3. 코드를 실행할 수 있는 AI라면 `scripts/mabimml.py`로 직접 점검 · 변환해 결과 파일까지 돌려줍니다. 실행할 수 없는 AI도 문서만으로 규칙에 맞게 고칩니다.

## 구성

| 파일 | 내용 |
|---|---|
| `AI_GUIDE.md` | AI가 가장 먼저 읽는 작업 지침 |
| `docs/01-mml-spec.md` | 마비노기 MML 스펙(문법 · 해석 · `&` 규칙 · 음역 · 글자 수) |
| `docs/02-writing-and-editing.md` | 게임용으로 쓰는 법, 요청별 편집 방법, 문제 해결 |
| `docs/03-files-and-conversion.md` | MIDI · MabiIcco · 3MLE · 프로젝트 파일 변환 규칙 |
| `docs/04-mobibard-products.md` | 모비바드 웹 도구 안내(언제 무엇을, 링크와 사용 순서) |
| `scripts/mabimml.py` | 규칙을 구현한 Python 스크립트(3.8+, 표준 라이브러리만) |
| `index.html` | 사이트의 키트 안내 페이지 |
| `build_kit.py` | 압축 파일을 다시 만드는 스크립트(관리용) |

## 관리 규칙

- 규칙의 근거는 모비바드 공용 코드입니다.
  - MML 해석: `plugins/common/mml-parser.js` · `mml-time.js` · `utils.js`
  - MIDI 변환: `plugins/common/midi-to-mml.js` · `default-instrument-map.js`
  - 저장 형식: `plugins/formats/`
- 이 코드의 규칙이 바뀌면 `docs/`와 `scripts/mabimml.py`도 함께 고칩니다.
- 문서는 모비바드를 몰라도 읽을 수 있게 씁니다. 제품 이름과 화면 이야기는 `docs/04`에만 둡니다.
- 확인되지 않은 게임 동작은 `docs/01` 끝의 "확인되지 않은 것"에만 적습니다.
- 파일을 고친 뒤에는 `python agent/build_kit.py`로 압축 파일을 다시 만들고, `python agent/scripts/mabimml.py selftest`로 점검합니다.
