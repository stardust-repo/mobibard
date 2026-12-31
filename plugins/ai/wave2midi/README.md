# Wave2MIDI 공용 모듈

음원(오디오 파일)을 브라우저 안에서 악기별 MIDI로 변환하는 공용 모듈입니다. 파일은 서버로 업로드되지 않습니다.
Editor `파일 > 불러오기`에서 오디오 파일을 고르면 사용되며(오디오 · AI 변환), 다른 제품도 같은 API로 불러 쓸 수 있습니다.

## 구성

```text
plugins/ai/wave2midi/
  wave2midi.js            메인 스레드 API (classic script, window.MobibardWave2Midi)
  worker.js               추론 Worker: ONNX Runtime 로드, 창 분할 추론, 디코딩(auto 기본), velocity, MIDI 생성
  infer-worker.js         CPU 보조 추론 Worker (같은 w16 모델, 여러 세션으로 창을 나눠 실행)
  lib/dsp.mjs             frontend 특징 추출 (w2m/dsp.py 1:1 포팅)
  lib/w2m_web.mjs         v2.1 web export: 확률 맵·노트 레이어 -> 노트(state Viterbi 디코더, 드럼 피크, 악기), 6초 창 / 1초 겹침,
                          창 파이프라이닝(predictSong). MobiBard 변경: 동시 실행(concurrency), 필요한 출력만 받기(keys), 진행 콜백
  lib/automatic.mjs       자동(auto) 디코더: peak 후보를 state 결과와 대조해 노트를 고름 (업스트림 Auto22 패치 파일 그대로)
  lib/feature_worker.mjs  창별 frontend 특징 계산 (중첩 Web Worker, worker.js가 여러 개 띄움)
  lib/velocity.mjs        onset spectral flux 기반 velocity (w2m/velocity.py)
  lib/midi.mjs            표준 MIDI 작성기 (w2m/midi.py)
  lib/tempo.mjs           노트로부터 템포 맵 추정 (w2m/tempo.py, 기본 사용)
  lib/model-cache.mjs     모델 영구 저장(IndexedDB) + SHA-256 무결성 검사
  model/wave2mid_v2_2_w16.onnx  모델 v2.2 (40 MB): 가중치 16비트 저장 / 32비트 연산. GPU(WebGPU)와 CPU(WebAssembly) 모두 이 파일 하나로 실행
  model/meta.json         학습 export 메타데이터 (모델 v2.2, 전처리, 임계값, decode, 19개 악기 클래스, velocity 설정)
  model/manifest.json     모델 이름·버전·제작자·라이선스, 파일명·크기·sha256(models.w16), fallback
  model/LICENSE           모델 라이선스 (CC BY-NC 4.0, stardust-io)
  (ONNX Runtime 사본은 공용 모듈 `plugins/vendor/onnxruntime-web/`에 있습니다. 모든 환경이 `1.31.1`을 씁니다. 폰(CPU 전용)은 1.31.1의 CPU 전용 빌드입니다. 없으면 jsDelivr의 같은 버전을 사용합니다)
```

`lib/*.mjs` 중 dsp·velocity는 학습 저장소의 web export와 동일한 파일입니다. midi·tempo는 정수 BPM과 못갖춘마디 처리를 더한 것입니다. `w2m_web.mjs`는 export에 MobiBard 변경(창 동시 실행, 출력 선택, 진행 콜백)을 얹은 것이라 학습 쪽에서 갱신되면 그 변경을 다시 적용하세요. 노트당 악기 1개 정책은 `meta.json`의 `thresholds.multi = 1.01`로 유지합니다.

## 라이선스

Wave2MIDI 모델(`model/wave2mid_v2_2_w16.onnx`, `model/meta.json`)은 **stardust-io**가 제작했으며 **CC BY-NC 4.0 (CC-BY-NC-4.0)**으로 배포합니다. 학습 데이터에 비상업 라이선스(CC-BY-NC-4.0) 자료가 포함되어 있어 **비상업적 이용만** 허용되며, 안내문은 `model/LICENSE`에 있습니다.
모델을 다른 곳에 복사하거나 재배포할 때는 `model/LICENSE`를 함께 포함하고, 저작자 표시와 비상업 조건을 지켜야 합니다.

- `meta.json`: `author`, `license.spdx`, `license.copyright`, `license.file`
- `wave2mid_v2_2_w16.onnx` 안의 metadata: `name`, `version`(모델 자체 버전 2.2.0), `author`, `copyright`, `license`, `license_url`, `usage`. 설명(`doc_string`)에도 같은 내용이 한 줄로 있습니다.
- `manifest.json`: `name`, `version`, `author`, `license`, `licenseFile`
- API: `MobibardWave2Midi.getModelInfo()`는 `{ name, version, author, license, licenseUrl }`를 돌려줍니다(모델은 내려받지 않음). `transcribe()` 결과의 `result.model`에도 `author`, `license`가 들어 있습니다.
- Editor는 오디오 AI 변환 중 진행 패널에 `Wave2MIDI v2.2.1 · stardust-io · CC BY-NC 4.0`를 표시하고 `model/LICENSE`로 연결합니다.

## 사용법

```html
<script src="../plugins/ai/wave2midi/wave2midi.js"></script>
```

```js
const result = await MobibardWave2Midi.transcribe(file, {
  velocity: true,              // true: 자동 추정, false: 100 고정, 숫자(1~127): 그 값으로 고정
  velocityRange: [35, 120],    // 자동 추정 때 세기 범위(기본값은 meta.velocity.min/max, 에디터는 V3~V15에 해당하는 [11, 127] 사용)
  tempo: true,                 // 기본: 노트로 템포 맵 추정. false면 120 BPM 고정, 숫자면 그 BPM으로 고정
  tempoChanges: true,          // 자동 추정 때 곡 중간 템포 변화 반영 여부
  stateBias: 0,                // state 전용. 노트 시작 편향 -1~1 (기본 0). 클수록 작은 노트까지, 작을수록 확실한 노트만
  drumThreshold: 0.13,         // 드럼 검출 기준 0.05~0.4 (기본 0.13). 낮을수록 약한 타격까지
  noteGate: 0,                 // 가짜 노트 걸러내기 0~0.95 (기본 0 = 끔). 모델의 노트 레이어가 "진짜 노트일 가능성"을 이 값보다 낮게 본 노트 시작을 뺌 (peak/state만)
  decoderMode: "auto",         // "auto"(기본, 조절값 없음), "peak", "state"(비교용). peak는 peakOnset(0.25)/peakFrame(0.4)/peakOffset(0.5)/peakMinFrames(2)를 직접 지정
  onProgress: ({ stage, done, total }) => {},
  signal: abortController.signal,
});
const midiFile = MobibardWave2Midi.toMidiFile(result, file.name); // File("곡.mid")
```

- `result.notes`: `[pitch, program, onset초, offset초, confidence]` 배열. program 128은 드럼(MIDI 채널 10)입니다.
- `result.midi`: 480 PPQ 표준 MIDI(Uint8Array). 추정한 템포 변화와 박자표가 들어가며(`result.tempo`), program별 트랙, 드럼은 채널 10입니다.
  - 템포는 정수 BPM만 씁니다(에디터·MML이 정수 BPM만 지원). 곡에서 잡은 박 간격이 121.3BPM처럼 소수점이면 정수 하나로는 표현할 수 없어 곡이 진행될수록 재생 시각이 밀리므로(180초에 약 450ms), 8박마다 바로 아래/위 정수 템포(121, 122)를 골라 누적 오차를 15ms 안으로 묶습니다(`lib/tempo.mjs`의 `integerTempoPath`, 설정 `integer_block_beats`·`integer_tolerance`). 템포가 정수에 가까운 곡은 템포 변경 없이 하나로 남고, 소수점이 있는 곡은 템포 변경이 곡 전체에 여러 개 생깁니다. 템포 맵을 만들 때는 노트의 시간을 건드리지 않습니다(그 뒤 박자 맞춤이 켜지면 노트 시작을 최대 40ms 옮깁니다). 가상 곡으로만 시험했고 실제 곡에서는 확인하지 못했습니다.
- 진행 단계 `stage`: `decode` → `runtime` → `model-check` → (`model-download` → `model-store`) → `model-init` → `analyze`(done/total 창) → `velocity` → `midi`
- 오류 `error.code`: `unsupported`, `decode-failed`, `too-long`, `runtime-unavailable`, `model-unavailable`, `model-corrupt`, `model-init-failed`, `out-of-memory`, `aborted`
- 기본 최대 길이는 30분입니다(`maxSeconds`). 곡 전체 확률 맵(onset·frame·offset·drum 4 + state 3 + inst 19채널 × 88음높이 × 100프레임/초, float32)이 오디오 1분당 약 55 MB라서 30분이면 이 맵만 약 1.65 GB입니다(메모리가 모자라면 `out-of-memory` 오류).
- 실행 환경 판별(모든 제품 공통, Worker 안에서 자동):
  1. 휴대폰(iPhone, Android 폰)은 WebGPU가 있어도 항상 CPU로 실행합니다. 아이패드·안드로이드 태블릿·데스크톱은 WebGPU 어댑터가 있으면 GPU로 먼저 실행합니다. GPU 세션을 만들지 못하면 같은 모델을 CPU(WebAssembly)로 실행합니다.
  2. GPU 세션은 만들어졌지만 변환 도중 실패(장치 유실 등)하면 처음부터 CPU로 다시 실행합니다.
  - 실행 순서: GPU(WebGPU) → GPU를 못 쓰거나 안 쓰면 NPU(WebNN, `ort.all.min.js`) → CPU(WebAssembly).
  - GPU를 쓰지 않으려면 `executionProvider: "wasm"`(NPU가 있으면 NPU, 없으면 CPU), CPU만 쓰려면 `"cpu"`를 넘기세요.
  - 주파수 특징(frontend) 계산은 중첩 Web Worker(`lib/feature_worker.mjs`) 여러 개(최대 `코어 수 - 2`, 8개 이하)가 앞선 창들을 미리 병렬로 계산합니다. 중첩 Worker를 쓸 수 없으면 Worker 안에서 직접 계산합니다.
  - 다음 창의 신경망 실행을 이전 창의 결과 합산 전에 먼저 시작해 GPU/CPU가 쉬지 않게 합니다(`lib/w2m_web.mjs`).
  - 교차 출처 격리 페이지의 WebAssembly 스레드 수는 `min(8, 코어 수 - 2)`입니다.
  - `MobibardWave2Midi.getCapabilities()`는 모델을 받지 않고 `{ webgpu, adapter, f16, webnn, npu, variant }`를 돌려줍니다. `transcribe()` 결과의 `result.provider`("webgpu", "webnn-npu" 또는 "wasm")와 `result.variant`("w16")에 실제 실행 위치·모델이 들어 있습니다. `result.decoder`는 자동이면 `{ mode: "auto" }`입니다.
- Worker는 마지막 사용 뒤 3분이 지나면 종료되어 메모리를 돌려줍니다. 다음 호출 때 모델은 IndexedDB에서 다시 불러옵니다.

### 후처리 다시 적용

- `postprocess({ stateBias, drumThreshold, noteGate, decoderMode, peakOnset, peakFrame, peakOffset, peakMinFrames, velocity, velocityRange, tempo, tempoChanges })`: 마지막 변환의 모델 출력으로 노트·세기·템포·MIDI만 다시 계산합니다(모델을 다시 돌리지 않음). auto와 peak는 서로 바꿔도 다시 돌리지 않습니다. `state`로 변환한 결과를 auto나 peak로 바꾸면 `no-job`입니다. Worker가 해제된 뒤에는 `error.code === "no-job"`으로 실패하므로 `transcribe()`를 다시 호출하세요.
- `getPostprocessDefaults()`: `model/meta.json`의 기본값 `{ stateBias, stateBiasMin, stateBiasMax, drumThreshold, drumMin, drumMax, noteGate, peakOnset, peakFrame, peakOffset, peakMinFrames, velocity, velocityMin, velocityMax, tempoChanges, tempoMin, tempoMax }` (모델은 내려받지 않음).

### UI 보조 함수 (1.0.4)

- `isAudioFile(fileOrName, mimeType)`: AI 변환 대상 오디오인지 판별(MIDI/KAR 제외).
- `progressText(event, tr)` / `progressFraction(event)`: 진행 이벤트를 문구·비율로 변환. `tr`은 `preparing`, `downloading`, `analyzing` 이름을 받는 번역 함수입니다.
- `errorText(error, tr, { maxMinutes })`: 오류 코드를 `err_*`/`no_notes`/`failed` 문구로 변환.
- `showProgressNotice(text, fraction)` / `hideProgressNotice()`: 화면 하단 가운데 진행 표시줄(Simple·Player에서 사용).

## 모델 영구 저장

- 첫 사용 때 그 환경에 맞는 빌드 하나만 내려받아 IndexedDB `mobibard-ai-models`에 저장하고, `navigator.storage.persist()`로 영구 저장소를 요청합니다. 허용되면 브라우저가 저장 공간 부족 등을 이유로 자동 삭제하지 않습니다. 사용자가 사이트 데이터를 직접 지우면 삭제됩니다.
- 불러올 때마다 크기와 SHA-256을 확인합니다. 손상되었거나 `manifest.json`의 sha256과 다르면 다시 내려받습니다.
- 같은 사이트의 모든 제품이 저장된 모델을 같이 씁니다. 저장 키는 `mobibard_m2m`입니다. 이전(v1, v2.0) 모델이 저장돼 있던 사용자는 sha256이 달라 다음 사용 때 v2.1 모델을 새로 받습니다.
- `meta.json`(버전 표기, 임계값 등)은 모델 파일과 별개로 매번 새로 받아 저장본을 갱신합니다. 모델 파일이 같으면 다시 내려받지 않습니다.
- 오프라인이어서 `manifest.json`을 못 받아도 저장된 모델과 메타가 있으면 그대로 사용합니다.
- `MobibardWave2Midi.getCacheStatus()`로 상태를 확인하고, `clearCache()`로 삭제할 수 있습니다.

## 모델 교체

1. `model/`에 새 onnx와 `meta.json`을 넣습니다.
2. onnx의 metadata에 버전·제작자·라이선스를 넣고(위 라이선스 항목과 같은 키), `model/LICENSE`의 파일 이름을 맞춥니다.
3. `manifest.json`의 `models.w16`의 `file`, `bytes`, `sha256`을 갱신합니다. `fallback`은 `w16`을 가리킵니다.

```bash
stat -c %s model/wave2mid_v2_2_w16.onnx
sha256sum model/wave2mid_v2_2_w16.onnx
```

sha256이 바뀌면 사용자 브라우저에 있던 이전 모델은 다음 사용 때 새 모델로 교체됩니다. `meta.json`만 고친 경우에는 manifest를 바꿀 필요가 없습니다.

`lib/*.mjs`나 `worker.js`를 고치면 `wave2midi.js`의 `VERSION`을 올려 브라우저 캐시를 무효화하세요.

## v2.2.1 자동(auto) 디코더 (2026-12-31)

모델 파일은 v2.2.0 그대로이고(onnx 안의 `version`도 2.2.0) 노트를 고르는 방식만 바뀌었습니다. 학습 쪽에서 `v2.2.1`로 부르는 재학습 실험과는 다른 것입니다. 예전 자동은 state 디코더 단독이라 v2.2의 onset 보정이 노트에 반영되지 않았습니다.

- **auto** (기본, Editor의 "자동", Player·Simple): onset 0.12부터 후보를 모은 뒤 state 디코더와 대조합니다. state도 같은 음을 ±50 ms 안에서 시작하면 0.25, 시작은 없지만 울리는 중이면 0.40, 둘 다 아니면 0.45 이상만 남깁니다. state에만 있는 음은 더하지 않습니다.
- auto에는 `stateBias`, `noteGate`, `peak*`를 적용하지 않습니다. 드럼 기준, 세기, 템포 옵션은 그대로 적용됩니다.
- **peak** (Editor의 "메뉴얼"): 바뀌지 않았습니다. **state**: API에만 비교용으로 남겼습니다.
- 학습 쪽 보고(67곡 종합): state 66.86, peak 68.48, auto 68.57. auto와 peak의 차이는 오차 범위 안입니다.
- 업스트림과 다른 점: 업스트림 auto는 박자 맞춤(`quantize`)을 끄지만 MobiBard는 켜 둡니다. MML로 옮길 때 음 시작이 16분음표나 셋잇단 격자에 맞아야 코드가 단순해지기 때문입니다. 한 음에 악기 1개(`multi` 1.01)도 그대로입니다.

## v2.2 모델

모델 파일이 `wave2mid_v2_2_w16.onnx`로 바뀌었습니다. 웹 코드(`lib/*.mjs`, `worker.js`)는 v2.1.3 그대로입니다.

- v2.1 네트워크(가중치 그대로)에 "후보 재판정" 분기 236,697개 파라미터가 더해졌습니다(총 19,814,289개). 노트 시작 후보 512개를 주변 ±150 ms와 화성 위치의 확률까지 보고 다시 판정해 onset 출력과 악기 출력을 보정합니다.
- 보정이 모델 안에서 끝나므로 디코더(state / peak)와 템포 처리는 그대로이고, 입력·출력 이름과 모양, 임계값, 악기 클래스도 v2.1.3과 같습니다.
- 학습 쪽 보고(PyTorch, 67곡): 종합 67.32 → 68.48, 정밀도 74.00 → 77.25, 재현율 68.24 → 68.14.
- 그래프에 ScatterElements 연산이 1개 들어갔습니다. WebGPU가 이 연산을 지원하지 않으면 그 노드만 CPU로 넘어갑니다. 휴대폰은 전과 같이 항상 CPU(WebAssembly)로 실행합니다.
- CPU 속도(onnxruntime 데스크톱, 6초 창 하나): v2.1 2.06초, v2.2 2.12초.

업스트림 패치와 다른 점(파일을 교체할 때 유지하세요):

- 패치의 모델 파일 이름은 `wave2mid_v2_w16.onnx`(v2.0 파일과 같은 이름)라서 `wave2mid_v2_2_w16.onnx`로 바꿔 넣었습니다.
- 패치의 onnx에는 metadata가 비어 있어 `name`, `version`(2.2.0), `author`, `copyright`, `license`, `license_url`, `usage`와 설명(`doc_string`)을 넣었습니다. 계산 결과는 패치 파일과 같습니다.
- 패치의 `meta.json`에는 `author`, `license`, `decode`, `tempo`, `velocity`가 없어 v2.1.3의 값을 그대로 두고 나머지만 옮겼습니다. 이 다섯 항목이 빠지면 제작자·라이선스 표기와 템포·세기 설정이 사라집니다.

## v2.1.3 템포 맵

모델과 디코더는 v2.1.2와 같고, `lib/tempo.mjs`에 템포를 찾는 방법이 하나 늘었습니다.

- 기존 방식으로 만든 템포 맵이 노트와 잘 맞지 않을 때(적합도 0.85 미만)만, 2초 단위로 노트 시작이 가장 잘 놓이는 16분음표 격자를 따라가 구간별 템포를 다시 정합니다(`gridLinesMap`). 몇 마디마다 템포가 바뀌는 곡과 255 BPM을 넘는 곡(절반 템포로 적음)을 위한 것입니다.
- 새 맵은 적합도가 `grid_min_fit`(0.55) 이상이고 기존보다 `grid_margin`(0.08)보다 더 높으며, 단순한 2배/절반 관계가 아닐 때만 씁니다. 그 외에는 v2.1.2와 결과가 같습니다. 새 맵에는 `method: "grid_lines"`가 붙습니다.
- 끄기: `tempo.grid_lines`를 `false`로. 템포 변경을 끄면(`changes: false`) 이 방법도 쓰지 않습니다. 기본값은 `DEFAULT_TEMPO`에 있고 `meta.json`의 `tempo`로 덮어쓸 수 있습니다.

업스트림 패치와 다른 점(파일을 교체할 때 유지하세요):

- 정수 BPM 묶음(`integerTempoPath`)을 새 맵의 템포가 바뀌는 박에서 끊습니다. 8박 묶음이 두 템포에 걸치면 템포가 섞입니다.
- 새 맵을 쓸지는 실제 박 위치로 잰 적합도로 정합니다. `grid_fit`은 못갖춘마디 길이를 1/16박으로 반올림한 격자로 재서, 잘 맞는 맵도 낮게 나올 수 있습니다.
- 패치의 `meta.json`은 v2.0 정보라 버전 표기만 옮겼습니다.

## v2.1.2 마무리 규칙

모델은 v2.1과 같고, 디코더 뒤의 정리 단계가 늘었습니다. 값은 `meta.json`의 `thresholds`와 `tempo`에 있습니다.

- **화음 시작 맞춤** `chord_snap` 0.03 (두 디코더): 30 ms 안에 잇따라 시작하는 음들의 시작 시각을 하나로 맞춥니다(확신도 가중 평균). 0이면 끕니다.
- **최소 음 길이** `min_note` 0.06 (두 디코더): 60 ms보다 짧은 음을 늘립니다. 같은 음높이의 다음 시작은 넘지 않습니다. 0이면 끕니다.
- **박자 맞춤** `tempo.quantize` (두 디코더, 자동 템포일 때): 음 시작을 16분음표나 8분 셋잇단 격자 중 가까운 쪽으로 옮깁니다. `quantize_max_ms`(40)보다 먼 음은 그대로 두고, 템포 맵 적합도(`grid_fit`)가 `quantize_min_fit`(0.7)보다 낮으면 곡 전체를 건드리지 않습니다. 옮긴 음의 시각은 원곡과 최대 40 ms 다를 수 있습니다.
- **두 디코더 합의 완화** `state_agree` 2 (peak 디코더): state 디코더가 그 음높이를 울리는 중으로 본 곳에서 다시 치는 음도 남깁니다. 1이면 v2.1.1 규칙입니다.
- state 디코더 결과에는 `worker.js`가 `finishNotes()`를 불러 적용합니다. peak 디코더(`decodeNotes`)는 안에서 적용합니다.

업스트림 패치와 다른 점(파일을 교체할 때 유지하세요):

- `quantizeNotes`는 못갖춘마디(`pickup_beats`) 뒤부터 격자를 셉니다. MobiBard는 tick 0이 오디오 0초라 박 위가 아닐 수 있습니다.
- `gridFit`도 같은 기준으로 잽니다. 예전에는 못갖춘마디가 있는 곡의 적합도가 낮게 나와 맞는 템포가 다른 템포(예: 96 → 144 BPM)로 바뀌었습니다.
- `trimOverlaps`: 시작을 옮기면서 같은 악기 · 같은 음높이의 앞 음과 겹치면 앞 음의 끝을 새 음의 시작에 맞춥니다.

## v2.1.1 디코더

모델(`wave2mid_v2_1_w16.onnx`)은 v2.1과 같고, 확률 맵에서 노트를 뽑는 디코더(`lib/w2m_web.mjs`)만 바뀌었습니다. 값은 `meta.json`의 `thresholds`에 있습니다.

- **드럼 키 묶음** (두 디코더): 35 → 36, 40 → 38, 44 · 54(탬버린) · 69(카바사) · 70(마라카스) · 82(셰이커) → 42(클로즈 하이햇).
- **옥타브 유령음 제거** `ghost_ratio` 0.5 (두 디코더): 다른 음과 50 ms 안에 시작하는 ±12 · +19 · +24반음 음이 그 음 확신도의 절반 미만이면 뺍니다.
- **같은 음 다시 치기 합치기** `restrike_merge` 0.5 (peak 디코더): 아직 울리는 같은 음에 약하게 다시 시작된 음을 앞 음에 합칩니다.
- **두 디코더 합의** `state_agree` 1 (peak 디코더): state 디코더도 같은 음을 50 ms 안에서 찾은 음만 남깁니다(확신도 `state_agree_keep` 이상은 그대로). 그래서 peak 모드도 `state` 출력을 받습니다.
- 끄기: `ghost_ratio` · `restrike_merge` · `state_agree`를 0으로. 드럼 키 묶음은 끌 수 없습니다.
- 원본 패치는 업스트림 웹 export 파일이라, MobiBard 변경(`opts.concurrency`, `opts.keys`, 진행 콜백 인자)은 그대로 두고 디코더 부분만 옮겼습니다. 업스트림의 칸별 `role` 누적과 `noteRoles`는 쓰지 않아 옮기지 않았습니다.

## v2.1 노트 레이어

v2.1 모델은 칸별 확률 맵 외에 **노트 레이어**를 함께 냅니다. 창마다 노트 시작 후보 512개의 칸 번호(`nidx`), 악기 점수(`ninst`, 19개), 역할(`nrole`: 화음/멜로디/베이스), 동시 발음(`nmulti`), "진짜 노트일 가능성"(`nis`)입니다.

- 악기는 이 레이어가 노트마다 직접 정합니다. 예전에 후처리로 소리가 비슷한 음을 모으던 악기 지문(fingerprint) 보정은 모델 안으로 들어갔기 때문에 없앴습니다(옵션 `fingerprint`, `collectFingerprint`와 128차원 특징 출력 `fpi`/`fpv`/`fpc`도 없습니다).
- `noteGate`는 `nis`가 기준보다 낮은 노트 시작을 뺍니다. 레이어에 후보가 없는 칸은 그대로 둡니다.
- 노트 레이어가 없는 모델(v2.0 등)은 예전처럼 칸별 악기 점수로 악기를 고릅니다.
- 노트당 악기는 1개로 고정합니다(`worker.js`가 `multi`를 1.01로 둡니다). 모델 기본값(`meta.thresholds.multi` 0.5)을 쓰면 겹쳐 울리는 노트에 악기 2개가 붙습니다.
- 역할(`nrole`)은 노트 레이어에 합쳐 두기만 하고(`pr.nl.role`) 지금은 쓰지 않습니다. 칸별 `role` 출력은 받지 않습니다.
