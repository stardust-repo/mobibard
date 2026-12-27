// 모비시어터: 곡을 불러와 사운드폰트로 재생하면서 떨어지는 노트와 3D 건반으로 보여 준다.
// 재생 엔진은 Player와 같은 공용 사운드폰트(MabiSoundBank)를, 3D는 공용 공간 사운드(MobibardSpatialRoom)를 쓴다.
(() => {
  "use strict";

  // MML 규칙: 모비시어터는 스탠다드로 읽고 소리 낸다. 슬러는 같은 옥타브 안에서만 쓰이게 통일되어(SLUR_SAME_OCTAVE)
  // MobiBard가 만든 MML은 두 규칙의 해석이 같고, 마비노기 음역 접기(O1E~O7E, 악기별 범위) 없이 원래 음높이 그대로 들려준다.
  window.MabiUtils?.setMmlRule?.("standard");

  const LANG_KEY = "mobibard.player.language";
  const VOLUME_KEY = "mobibard.theater.volume";
  const SPATIAL_KEY = "mobibard.theater.spatialRoomV1";
  const SETTINGS_KEY = "mobibard.theater.settings";
  const MODE_KEY = "mobibard.theater.playMode";
  const CURRENT_KEY = "mobibard.theater.current";
  const BASE_LOOKAHEAD = 2.6;
  const NOTE_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  const SCHEDULE_AHEAD = 1.4, SCHEDULE_MS = 220, START_DELAY = 0.08, IDLE_MS = 2600;

  const TEXT = {
    ko: {
      language: "언어",
      soundfont: "사운드폰트", soundfontOpen: "설정",
      eq: "이퀄라이저", eqTitle: "이퀄라이저", eqPreset: "프리셋", eqOff: "기본", eqCustom: "사용자 정의", eqReset: "초기화", eqBass: "저음 강조", eqTreble: "고음 강조", eqVocal: "중음 강조", eqWarm: "부드럽게", eqClear: "선명하게", eqLoud: "라우드니스", eqNote: "재생과 MP4 영상 오디오에 함께 적용됩니다. 높이는 대역이 있으면 소리가 깨지지 않도록 전체 볼륨이 자동으로 조금 낮아집니다.", eqBand: "{0} 대역", eqName: "프리셋 이름", eqSave: "저장", eqDelete: "삭제", eqMine: "내 프리셋",
      aspectRatio: "화면 비율", landscape: "가로형", portrait: "세로형", estimate2: "{0} · 예상 크기 약 {1} · 길이 {2}", intro: "인트로", introNone: "없음", introSec: "{0}초 동안 보여 주기", introCover: "커버 이미지", introTitle: "제목", introDesc: "설명 (선택)", removeCover: "이미지 빼기", blurBg: "블러 배경색", blurHue: "색상", blurTone: "톤", hueNames: "흰색|빨강|노랑|초록|청록|파랑|자홍", toneNames: "아주 어둡게|어둡게|차분하게|산뜻하게|밝게", grayNames: "검정|진한 회색|회색|연한 회색|흰색", blurAuto: "자동 (커버 이미지 색)", record: "MP4 영상 만들기", recordTitle: "MP4 영상 만들기", resolution: "해상도", frameRate: "프레임", compression: "압축률", audio: "오디오", qualityHigh: "고화질 (파일 큼)", qualityStandard: "표준 (권장)", qualitySmall: "작은 파일", audioStandard: "포함 (192kbps)", audioHigh: "고음질 (320kbps)", audioNone: "없음", estimate: "예상 크기 약 {0} · 길이 {1}", recNote: "곡 처음부터 끝까지(시작·끝 공백 포함) 화면을 영상으로 만듭니다. 3D 공간 사운드가 켜져 있으면 그대로 담깁니다.", recStart: "만들기", recAudioStage: "오디오를 준비하는 중…", recAudioStage2: "오디오를 준비하는 중… {0}%", recVideoStage: "영상을 만드는 중… {0}% · 남은 시간 약 {1}", recDone: "완료했습니다. {0} ({1}) 파일을 저장했습니다.", recSaveAgain: "다시 저장", recCancelled: "영상 만들기를 취소했습니다.", recUnsupported: "이 브라우저에서는 MP4 만들기를 지원하지 않습니다. 최신 Chrome이나 Edge에서 열어 주세요.", recNoCodec: "이 기기에서는 이 해상도·프레임의 H.264 영상을 만들 수 없습니다. 더 낮은 해상도나 30fps를 골라 주세요.", recOpus: "이 브라우저는 AAC 오디오를 만들 수 없어 Opus로 담았습니다.", recNoAudio: "이 브라우저는 오디오 인코딩을 지원하지 않아 소리 없이 만들었습니다.", recFailed: "영상을 만들지 못했습니다: {0}", noSong: "먼저 곡을 불러와 주세요.",
      playStyle: "플레이 방식", styleAuto: "자동", styleKeys: "피아노 건반", styleStage: "오케스트라 스테이지", stylePianist: "1인칭 피아니스트", styleGuitarist: "1인칭 기타리스트", styleOrgan: "스트릿 오르간", styleFoto: "포토플레이어", styleElectone: "엘렉톤", camera: "카메라 연출", cameraFixed: "고정", cameraAuto: "자동 연출", view3d: "3D 시점", view3dHint: "끌어서 회전 · 휠로 확대", viewReset: "시점 초기화", resAuto: "자동 (느리면 낮춤)", resNative: "원본 (화면 그대로)", keyRange: "건반 범위", keyAuto: "자동 (곡에 맞춤)", keyFull: "전체 (88건반)", settings: "설정", noteSpeed: "노트 속도", normal: "보통", leadIn: "시작 공백", tailOut: "끝 공백", seconds: "초", leadHint: "첫 노트 앞", tailHint: "마지막 노트 뒤", playlist: "재생목록", modeOnce: "1회 순차", modeShuffle: "셔플 반복", modeLoop: "루프 반복", modeOnceTip: "1회 순차 재생", modeShuffleTip: "셔플 반복 재생", modeLoopTip: "루프 반복 재생", addFiles: "파일 추가", clearAll: "모두 지우기", remove: "삭제", prev: "이전 곡 (Shift+P)", next: "다음 곡 (Shift+N)", playlistEmpty: "재생목록이 비어 있습니다.", countSongs: "{0}곡", added: "재생목록에 {0}곡을 추가했습니다.", close: "닫기",
      appName: "모비시어터", home: "MobiBard 홈", pageTitle: "모비바드 - MML 시어터", emptyTitle: "연주할 곡을 불러오세요",
      emptyDesc: "MML, MIDI, Editor 프로젝트 파일을 끌어다 놓거나 열어 주세요.",
      open: "파일 열기", paste: "MML 붙여넣기", pasteTitle: "MML 붙여넣기", load: "불러오기", cancel: "취소",
      play: "재생 (k)", pause: "일시정지 (k)", mute: "음소거 (m)", unmute: "음소거 해제 (m)",
      fullscreen: "전체 화면 (f)", exitFullscreen: "전체 화면 종료 (f)", spatial: "공간 사운드 (3D)", seek: "재생 위치", volume: "볼륨",
      dropHint: "여기에 놓아 불러오기", loadingBank: "사운드폰트를 불러오는 중…", loadingFile: "곡을 읽는 중…",
      errNoNotes: "재생할 노트가 없습니다.", errLoad: "곡을 불러오지 못했습니다: {0}", errUnsupported: "지원하지 않는 파일입니다.", handoffFail: "보낸 곡을 받지 못했습니다. 원래 화면에서 다시 열어 주세요.",
      errWebgl: "이 브라우저에서는 노트 화면(WebGL2)을 그릴 수 없습니다.", errPlay: "재생하지 못했습니다: {0}",
      metaChannels: "{0}채널", metaNotes: "노트 {0}개", channel: "채널 {0}", pasted: "붙여넣은 MML",
    },
    en: {
      language: "Language",
      soundfont: "SoundFont", soundfontOpen: "Manage",
      eq: "Equalizer", eqTitle: "Equalizer", eqPreset: "Preset", eqOff: "Flat", eqCustom: "Custom", eqReset: "Reset", eqBass: "Bass boost", eqTreble: "Treble boost", eqVocal: "Mid boost", eqWarm: "Warm", eqClear: "Clear", eqLoud: "Loudness", eqNote: "Applies to playback and to the audio of MP4 videos. When a band is boosted, the overall volume is lowered a little automatically to avoid distortion.", eqBand: "{0} band", eqName: "Preset name", eqSave: "Save", eqDelete: "Delete", eqMine: "My presets",
      aspectRatio: "Aspect ratio", landscape: "Landscape", portrait: "Portrait", estimate2: "{0} · about {1} · {2} long", intro: "Intro", introNone: "None", introSec: "Show for {0}s", introCover: "Cover image", introTitle: "Title", introDesc: "Description (optional)", removeCover: "Remove image", blurBg: "Blur color", blurHue: "Hue", blurTone: "Tone", hueNames: "White|Red|Yellow|Green|Cyan|Blue|Magenta", toneNames: "Darkest|Dark|Muted|Fresh|Bright", grayNames: "Black|Dark gray|Gray|Light gray|White", blurAuto: "Auto (from the cover image)", record: "Make MP4 video", recordTitle: "Make an MP4 video", resolution: "Resolution", frameRate: "Frame rate", compression: "Compression", audio: "Audio", qualityHigh: "High quality (larger file)", qualityStandard: "Standard (recommended)", qualitySmall: "Smaller file", audioStandard: "Include (192 kbps)", audioHigh: "High quality (320 kbps)", audioNone: "None", estimate: "About {0} · {1} long", recNote: "Renders the whole song (including lead-in and tail) as a video. 3D spatial sound is included when it is on.", recStart: "Make video", recAudioStage: "Preparing audio…", recAudioStage2: "Preparing audio… {0}%", recVideoStage: "Making the video… {0}% · about {1} left", recDone: "Done. Saved {0} ({1}).", recSaveAgain: "Save again", recCancelled: "Video making was cancelled.", recUnsupported: "This browser can't make MP4 videos. Please use a recent Chrome or Edge.", recNoCodec: "This device can't encode H.264 at this resolution and frame rate. Try a lower resolution or 30fps.", recOpus: "This browser can't encode AAC, so the audio was saved as Opus.", recNoAudio: "This browser can't encode audio, so the video has no sound.", recFailed: "Couldn't make the video: {0}", noSong: "Load a song first.",
      playStyle: "Play style", styleAuto: "Auto", styleKeys: "Piano keys", styleStage: "Orchestra stage", stylePianist: "First-person pianist", styleGuitarist: "First-person guitarist", styleOrgan: "Street organ", styleFoto: "Photoplayer", styleElectone: "Electone", camera: "Camera", cameraFixed: "Fixed", cameraAuto: "Auto direction", view3d: "3D view", view3dHint: "Drag to rotate · wheel to zoom", viewReset: "Reset view", resAuto: "Auto (lowers when slow)", resNative: "Full (match screen)", keyRange: "Keyboard range", keyAuto: "Auto (fit the song)", keyFull: "Full (88 keys)", settings: "Settings", noteSpeed: "Note speed", normal: "Normal", leadIn: "Lead-in", tailOut: "Tail", seconds: "s", leadHint: "Before the first note", tailHint: "After the last note", playlist: "Playlist", modeOnce: "Once", modeShuffle: "Shuffle", modeLoop: "Loop", modeOnceTip: "Play once in order", modeShuffleTip: "Shuffle and repeat", modeLoopTip: "Loop the playlist", addFiles: "Add files", clearAll: "Clear all", remove: "Remove", prev: "Previous (Shift+P)", next: "Next (Shift+N)", playlistEmpty: "The playlist is empty.", countSongs: "{0} songs", added: "Added {0} song(s) to the playlist.", close: "Close",
      appName: "MobiTheater", home: "MobiBard home", pageTitle: "Mobibard - MML Theater", emptyTitle: "Load a song to play",
      emptyDesc: "Drop or open an MML, MIDI or Editor project file.",
      open: "Open file", paste: "Paste MML", pasteTitle: "Paste MML", load: "Load", cancel: "Cancel",
      play: "Play (k)", pause: "Pause (k)", mute: "Mute (m)", unmute: "Unmute (m)",
      fullscreen: "Full screen (f)", exitFullscreen: "Exit full screen (f)", spatial: "Spatial sound (3D)", seek: "Seek", volume: "Volume",
      dropHint: "Drop to load", loadingBank: "Loading SoundFont…", loadingFile: "Reading song…",
      errNoNotes: "There are no notes to play.", errLoad: "Couldn't load the song: {0}", errUnsupported: "This file type isn't supported.", handoffFail: "Couldn't receive the song. Please open it again from the original page.",
      errWebgl: "This browser can't draw the note view (WebGL2).", errPlay: "Couldn't play: {0}",
      metaChannels: "{0} ch", metaNotes: "{0} notes", channel: "Channel {0}", pasted: "Pasted MML",
    },
    ja: {
      language: "言語",
      soundfont: "サウンドフォント", soundfontOpen: "設定",
      eq: "イコライザー", eqTitle: "イコライザー", eqPreset: "プリセット", eqOff: "フラット", eqCustom: "ユーザー設定", eqReset: "リセット", eqBass: "低音強調", eqTreble: "高音強調", eqVocal: "中音強調", eqWarm: "やわらかく", eqClear: "くっきり", eqLoud: "ラウドネス", eqNote: "再生と MP4 動画のオーディオの両方に適用されます。上げた帯域がある場合、音割れしないよう全体の音量が自動で少し下がります。", eqBand: "{0} 帯域", eqName: "プリセット名", eqSave: "保存", eqDelete: "削除", eqMine: "マイプリセット",
      aspectRatio: "画面比率", landscape: "横長", portrait: "縦長", estimate2: "{0} · 予想サイズ 約{1} · 長さ {2}", intro: "イントロ", introNone: "なし", introSec: "{0}秒間表示", introCover: "カバー画像", introTitle: "タイトル", introDesc: "説明 (任意)", removeCover: "画像を外す", blurBg: "ぼかし背景色", blurHue: "色相", blurTone: "トーン", hueNames: "ホワイト|レッド|イエロー|グリーン|シアン|ブルー|マゼンタ", toneNames: "最も暗い|暗い|落ち着いた|さわやか|明るい", grayNames: "ブラック|ダークグレー|グレー|ライトグレー|ホワイト", blurAuto: "自動 (カバー画像の色)", record: "MP4 動画を作成", recordTitle: "MP4 動画を作成", resolution: "解像度", frameRate: "フレームレート", compression: "圧縮率", audio: "オーディオ", qualityHigh: "高画質 (ファイル大)", qualityStandard: "標準 (おすすめ)", qualitySmall: "小さいファイル", audioStandard: "含める (192kbps)", audioHigh: "高音質 (320kbps)", audioNone: "なし", estimate: "予想サイズ 約{0} · 長さ {1}", recNote: "曲の最初から最後まで(開始・終わりの空白を含む)画面を動画にします。3D 空間サウンドがオンならそのまま入ります。", recStart: "作成", recAudioStage: "オーディオを準備中…", recAudioStage2: "オーディオを準備中… {0}%", recVideoStage: "動画を作成中… {0}% · 残り約 {1}", recDone: "完了しました。{0} ({1}) を保存しました。", recSaveAgain: "もう一度保存", recCancelled: "動画の作成をキャンセルしました。", recUnsupported: "このブラウザは MP4 作成に対応していません。最新の Chrome か Edge で開いてください。", recNoCodec: "この端末ではこの解像度・フレームレートの H.264 動画を作れません。低い解像度か 30fps を選んでください。", recOpus: "このブラウザは AAC を作れないため、オーディオを Opus で保存しました。", recNoAudio: "このブラウザはオーディオのエンコードに対応していないため、音なしで作成しました。", recFailed: "動画を作成できませんでした: {0}", noSong: "先に曲を読み込んでください。",
      playStyle: "プレイ方式", styleAuto: "自動", styleKeys: "ピアノ鍵盤", styleStage: "オーケストラステージ", stylePianist: "一人称ピアニスト", styleGuitarist: "一人称ギタリスト", styleOrgan: "ストリートオルガン", styleFoto: "フォトプレーヤー", styleElectone: "エレクトーン", camera: "カメラ演出", cameraFixed: "固定", cameraAuto: "自動演出", view3d: "3D 視点", view3dHint: "ドラッグで回転・ホイールで拡大", viewReset: "視点をリセット", resAuto: "自動 (重いと下げる)", resNative: "等倍 (画面どおり)", keyRange: "鍵盤の範囲", keyAuto: "自動 (曲に合わせる)", keyFull: "全体 (88鍵)", settings: "設定", noteSpeed: "ノート速度", normal: "標準", leadIn: "開始の空白", tailOut: "終わりの空白", seconds: "秒", leadHint: "最初のノートの前", tailHint: "最後のノートの後", playlist: "再生リスト", modeOnce: "1回順番", modeShuffle: "シャッフル", modeLoop: "ループ", modeOnceTip: "1回順番に再生", modeShuffleTip: "シャッフル繰り返し再生", modeLoopTip: "ループ繰り返し再生", addFiles: "ファイルを追加", clearAll: "すべて削除", remove: "削除", prev: "前の曲 (Shift+P)", next: "次の曲 (Shift+N)", playlistEmpty: "再生リストは空です。", countSongs: "{0}曲", added: "再生リストに{0}曲を追加しました。", close: "閉じる",
      appName: "モビシアター", home: "MobiBard ホーム", pageTitle: "モビバード - MMLシアター", emptyTitle: "演奏する曲を読み込んでください",
      emptyDesc: "MML・MIDI・Editor プロジェクトファイルをドロップするか開いてください。",
      open: "ファイルを開く", paste: "MML を貼り付け", pasteTitle: "MML を貼り付け", load: "読み込む", cancel: "キャンセル",
      play: "再生 (k)", pause: "一時停止 (k)", mute: "ミュート (m)", unmute: "ミュート解除 (m)",
      fullscreen: "全画面 (f)", exitFullscreen: "全画面を終了 (f)", spatial: "空間サウンド (3D)", seek: "再生位置", volume: "音量",
      dropHint: "ここにドロップして読み込み", loadingBank: "サウンドフォントを読み込み中…", loadingFile: "曲を読み込み中…",
      errNoNotes: "再生するノートがありません。", errLoad: "曲を読み込めませんでした: {0}", errUnsupported: "対応していないファイルです。", handoffFail: "曲を受け取れませんでした。元の画面からもう一度開いてください。",
      errWebgl: "このブラウザではノート画面(WebGL2)を表示できません。", errPlay: "再生できませんでした: {0}",
      metaChannels: "{0}チャンネル", metaNotes: "ノート {0}個", channel: "チャンネル {0}", pasted: "貼り付けた MML",
    },
    "zh-CN": {
      language: "语言",
      soundfont: "音色库", soundfontOpen: "设置",
      eq: "均衡器", eqTitle: "均衡器", eqPreset: "预设", eqOff: "平坦", eqCustom: "自定义", eqReset: "重置", eqBass: "低音增强", eqTreble: "高音增强", eqVocal: "中音增强", eqWarm: "柔和", eqClear: "清晰", eqLoud: "响度", eqNote: "同时应用于播放和 MP4 视频的音频。提升某个频段时，整体音量会自动略微降低以避免失真。", eqBand: "{0} 频段", eqName: "预设名称", eqSave: "保存", eqDelete: "删除", eqMine: "我的预设",
      aspectRatio: "画面比例", landscape: "横屏", portrait: "竖屏", estimate2: "{0} · 预计约 {1} · 时长 {2}", intro: "片头", introNone: "无", introSec: "显示 {0} 秒", introCover: "封面图片", introTitle: "标题", introDesc: "说明 (可选)", removeCover: "移除图片", blurBg: "模糊背景色", blurHue: "色相", blurTone: "色调", hueNames: "白|红|黄|绿|青|蓝|品红", toneNames: "最暗|暗|沉稳|清新|明亮", grayNames: "黑|深灰|灰|浅灰|白", blurAuto: "自动 (取自封面图片)", record: "制作 MP4 视频", recordTitle: "制作 MP4 视频", resolution: "分辨率", frameRate: "帧率", compression: "压缩率", audio: "音频", qualityHigh: "高画质 (文件大)", qualityStandard: "标准 (推荐)", qualitySmall: "小文件", audioStandard: "包含 (192kbps)", audioHigh: "高音质 (320kbps)", audioNone: "无", estimate: "预计约 {0} · 时长 {1}", recNote: "将乐曲从头到尾(含开头和结尾留白)的画面制作成视频。开启 3D 空间音效时会一并录入。", recStart: "制作", recAudioStage: "正在准备音频…", recAudioStage2: "正在准备音频… {0}%", recVideoStage: "正在制作视频… {0}% · 剩余约 {1}", recDone: "完成。已保存 {0} ({1})。", recSaveAgain: "再次保存", recCancelled: "已取消制作视频。", recUnsupported: "此浏览器不支持制作 MP4。请使用最新的 Chrome 或 Edge。", recNoCodec: "此设备无法以该分辨率和帧率编码 H.264。请选择更低的分辨率或 30fps。", recOpus: "此浏览器无法编码 AAC，音频已保存为 Opus。", recNoAudio: "此浏览器不支持音频编码，视频没有声音。", recFailed: "无法制作视频：{0}", noSong: "请先载入乐曲。",
      playStyle: "演奏方式", styleAuto: "自动", styleKeys: "钢琴键盘", styleStage: "管弦乐舞台", stylePianist: "第一人称钢琴家", styleGuitarist: "第一人称吉他手", styleOrgan: "街头手摇风琴", styleFoto: "默片伴奏琴", styleElectone: "双排键", camera: "镜头运镜", cameraFixed: "固定", cameraAuto: "自动运镜", view3d: "3D 视角", view3dHint: "拖动旋转 · 滚轮缩放", viewReset: "重置视角", resAuto: "自动 (卡顿时降低)", resNative: "原始 (与屏幕一致)", keyRange: "琴键范围", keyAuto: "自动 (适应乐曲)", keyFull: "全部 (88键)", settings: "设置", noteSpeed: "音符速度", normal: "正常", leadIn: "开头留白", tailOut: "结尾留白", seconds: "秒", leadHint: "第一个音符前", tailHint: "最后一个音符后", playlist: "播放列表", modeOnce: "顺序一次", modeShuffle: "随机循环", modeLoop: "列表循环", modeOnceTip: "按顺序播放一次", modeShuffleTip: "随机循环播放", modeLoopTip: "列表循环播放", addFiles: "添加文件", clearAll: "全部清除", remove: "删除", prev: "上一首 (Shift+P)", next: "下一首 (Shift+N)", playlistEmpty: "播放列表为空。", countSongs: "{0} 首", added: "已将 {0} 首添加到播放列表。", close: "关闭",
      appName: "MobiTheater", home: "MobiBard 主页", pageTitle: "Mobibard - MML 剧场", emptyTitle: "请载入要演奏的乐曲",
      emptyDesc: "拖放或打开 MML、MIDI 或 Editor 项目文件。",
      open: "打开文件", paste: "粘贴 MML", pasteTitle: "粘贴 MML", load: "载入", cancel: "取消",
      play: "播放 (k)", pause: "暂停 (k)", mute: "静音 (m)", unmute: "取消静音 (m)",
      fullscreen: "全屏 (f)", exitFullscreen: "退出全屏 (f)", spatial: "空间音效 (3D)", seek: "播放位置", volume: "音量",
      dropHint: "拖放到此处载入", loadingBank: "正在载入音色库…", loadingFile: "正在读取乐曲…",
      errNoNotes: "没有可播放的音符。", errLoad: "无法载入乐曲：{0}", errUnsupported: "不支持此文件。", handoffFail: "未能接收乐曲。请从原页面重新打开。",
      errWebgl: "此浏览器无法显示音符画面（WebGL2）。", errPlay: "无法播放：{0}",
      metaChannels: "{0} 声道", metaNotes: "{0} 个音符", channel: "声道 {0}", pasted: "粘贴的 MML",
    },
    "zh-TW": {
      language: "語言",
      soundfont: "音色庫", soundfontOpen: "設定",
      eq: "等化器", eqTitle: "等化器", eqPreset: "預設", eqOff: "平坦", eqCustom: "自訂", eqReset: "重設", eqBass: "低音增強", eqTreble: "高音增強", eqVocal: "中音增強", eqWarm: "柔和", eqClear: "清晰", eqLoud: "響度", eqNote: "同時套用於播放與 MP4 影片的音訊。提升某個頻段時，整體音量會自動略微降低以避免失真。", eqBand: "{0} 頻段", eqName: "預設名稱", eqSave: "儲存", eqDelete: "刪除", eqMine: "我的預設",
      aspectRatio: "畫面比例", landscape: "橫向", portrait: "直向", estimate2: "{0} · 預計約 {1} · 長度 {2}", intro: "片頭", introNone: "無", introSec: "顯示 {0} 秒", introCover: "封面圖片", introTitle: "標題", introDesc: "說明 (選填)", removeCover: "移除圖片", blurBg: "模糊背景色", blurHue: "色相", blurTone: "色調", hueNames: "白|紅|黃|綠|青|藍|品紅", toneNames: "最暗|暗|沉穩|清新|明亮", grayNames: "黑|深灰|灰|淺灰|白", blurAuto: "自動 (取自封面圖片)", record: "製作 MP4 影片", recordTitle: "製作 MP4 影片", resolution: "解析度", frameRate: "影格率", compression: "壓縮率", audio: "音訊", qualityHigh: "高畫質 (檔案大)", qualityStandard: "標準 (建議)", qualitySmall: "小檔案", audioStandard: "包含 (192kbps)", audioHigh: "高音質 (320kbps)", audioNone: "無", estimate: "預計約 {0} · 長度 {1}", recNote: "將樂曲從頭到尾(含開頭與結尾留白)的畫面製作成影片。開啟 3D 空間音效時會一併錄入。", recStart: "製作", recAudioStage: "正在準備音訊…", recAudioStage2: "正在準備音訊… {0}%", recVideoStage: "正在製作影片… {0}% · 剩餘約 {1}", recDone: "完成。已儲存 {0} ({1})。", recSaveAgain: "再次儲存", recCancelled: "已取消製作影片。", recUnsupported: "此瀏覽器不支援製作 MP4。請使用最新的 Chrome 或 Edge。", recNoCodec: "此裝置無法以此解析度與影格率編碼 H.264。請選擇較低的解析度或 30fps。", recOpus: "此瀏覽器無法編碼 AAC，音訊已儲存為 Opus。", recNoAudio: "此瀏覽器不支援音訊編碼，影片沒有聲音。", recFailed: "無法製作影片：{0}", noSong: "請先載入樂曲。",
      playStyle: "演奏方式", styleAuto: "自動", styleKeys: "鋼琴鍵盤", styleStage: "管弦樂舞台", stylePianist: "第一人稱鋼琴家", styleGuitarist: "第一人稱吉他手", styleOrgan: "街頭手搖風琴", styleFoto: "默片伴奏琴", styleElectone: "雙排鍵", camera: "鏡頭運鏡", cameraFixed: "固定", cameraAuto: "自動運鏡", view3d: "3D 視角", view3dHint: "拖曳旋轉 · 滾輪縮放", viewReset: "重設視角", resAuto: "自動 (卡頓時降低)", resNative: "原始 (與螢幕一致)", keyRange: "琴鍵範圍", keyAuto: "自動 (配合樂曲)", keyFull: "全部 (88鍵)", settings: "設定", noteSpeed: "音符速度", normal: "正常", leadIn: "開頭留白", tailOut: "結尾留白", seconds: "秒", leadHint: "第一個音符前", tailHint: "最後一個音符後", playlist: "播放清單", modeOnce: "順序一次", modeShuffle: "隨機循環", modeLoop: "清單循環", modeOnceTip: "依序播放一次", modeShuffleTip: "隨機循環播放", modeLoopTip: "清單循環播放", addFiles: "新增檔案", clearAll: "全部清除", remove: "刪除", prev: "上一首 (Shift+P)", next: "下一首 (Shift+N)", playlistEmpty: "播放清單是空的。", countSongs: "{0} 首", added: "已將 {0} 首加入播放清單。", close: "關閉",
      appName: "MobiTheater", home: "MobiBard 首頁", pageTitle: "Mobibard - MML 劇場", emptyTitle: "請載入要演奏的樂曲",
      emptyDesc: "拖放或開啟 MML、MIDI 或 Editor 專案檔案。",
      open: "開啟檔案", paste: "貼上 MML", pasteTitle: "貼上 MML", load: "載入", cancel: "取消",
      play: "播放 (k)", pause: "暫停 (k)", mute: "靜音 (m)", unmute: "取消靜音 (m)",
      fullscreen: "全螢幕 (f)", exitFullscreen: "結束全螢幕 (f)", spatial: "空間音效 (3D)", seek: "播放位置", volume: "音量",
      dropHint: "拖放到此處載入", loadingBank: "正在載入音色庫…", loadingFile: "正在讀取樂曲…",
      errNoNotes: "沒有可播放的音符。", errLoad: "無法載入樂曲：{0}", errUnsupported: "不支援此檔案。", handoffFail: "未能接收樂曲。請從原頁面重新開啟。",
      errWebgl: "此瀏覽器無法顯示音符畫面（WebGL2）。", errPlay: "無法播放：{0}",
      metaChannels: "{0} 聲道", metaNotes: "{0} 個音符", channel: "聲道 {0}", pasted: "貼上的 MML",
    },
  };

  const lang = (() => {
    let raw = "";
    // 홈에서 ?lang= 으로 들어오면 그 언어를 저장해 다른 도구와 맞춘다.
    const query = new URLSearchParams(location.search).get("lang");
    if (query && (TEXT[query] || /^(ko|ja|en|zh)/i.test(query))) { raw = query; try { localStorage.setItem(LANG_KEY, query); } catch (_) {} }
    if (!raw) try { raw = localStorage.getItem(LANG_KEY) || ""; } catch (_) {}
    if (!raw) raw = navigator.language || "ko";
    if (TEXT[raw]) return raw;
    const low = raw.toLowerCase();
    if (low.startsWith("zh")) return /tw|hk|hant/.test(low) ? "zh-TW" : "zh-CN";
    return TEXT[low.slice(0, 2)] ? low.slice(0, 2) : "ko";
  })();
  const t = (key, ...args) => {
    let s = (TEXT[lang] && TEXT[lang][key]) || TEXT.ko[key] || key;
    args.forEach((v, i) => { s = s.replace(`{${i}}`, v); });
    return s;
  };

  const $ = id => document.getElementById(id);
  const root = $("theater");
  const els = {
    canvas: $("stage"), title: $("songTitle"), meta: $("songMeta"), empty: $("emptyState"), busy: $("busy"), busyText: $("busyText"),
    flash: $("flash"), drop: $("dropHint"), toast: $("toast"), controls: $("controls"), progress: $("progress"),
    fill: $("progressFill"), hover: $("progressHover"), thumb: $("progressThumb"), tip: $("progressTip"),
    record: $("recordBtn"), recDialog: $("recordDialog"), recSong: $("recSong"), recOptions: $("recOptions"), recRes: $("recRes"), recFps: $("recFps"),
    recRatio: $("recRatio"), recIntro: $("recIntro"), recIntroBox: $("recIntroBox"), recCoverBtn: $("recCoverBtn"), recCoverImg: $("recCoverImg"),
    recBlurBg: $("recBlurBg"), recCoverLabel: $("recCoverLabel"), recCoverClear: $("recCoverClear"), recCoverInput: $("recCoverInput"), recIntroTitle: $("recIntroTitle"),
    recIntroDesc: $("recIntroDesc"), recIntroPreview: $("recIntroPreview"), recQuality: $("recQuality"), recAudio: $("recAudio"), recEstimate: $("recEstimate"), recProgress: $("recProgress"), recPreview: $("recPreview"),
    recBar: $("recBar"), recStatus: $("recStatus"), recCancel: $("recCancel"), recStart: $("recStart"),
    prev: $("prevBtn"), next: $("nextBtn"), playlistBtn: $("playlistBtn"), settingsBtn: $("settingsBtn"), settingsMenu: $("settingsMenu"),
    setStyle: $("setStyle"), viewRow: $("viewRow"), cameraRow: $("cameraRow"), setCamera: $("setCamera"), viewReset: $("viewReset"), setKeyRange: $("setKeyRange"), setRes: $("setRes"), setNoteSpeed: $("setNoteSpeed"), setLead: $("setLead"), setTail: $("setTail"), setLanguage: $("setLanguage"),
    plPanel: $("playlistPanel"), plList: $("playlistList"), plEmpty: $("playlistEmpty"), plCount: $("playlistCount"), plClose: $("playlistClose"),
    plAdd: $("playlistAdd"), plPaste: $("playlistPaste"), plClear: $("playlistClear"),
    play: $("playBtn"), mute: $("muteBtn"), volume: $("volume"), now: $("timeNow"), total: $("timeTotal"),
    spatial: $("spatialBtn"), full: $("fullBtn"), file: $("fileInput"),
    eqBtn: $("eqBtn"), eqDialog: $("eqDialog"), eqPreset: $("eqPreset"), eqName: $("eqName"), eqSave: $("eqSave"), eqDelete: $("eqDelete"), eqBands: $("eqBands"), eqReset: $("eqReset"),
    pasteDialog: $("pasteDialog"), pasteText: $("pasteText"), emptyOpen: $("emptyOpen"), emptyPaste: $("emptyPaste"),
  };

  // ---- 문구 ----
  document.documentElement.lang = lang;
  document.title = t("pageTitle");
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-title]").forEach(el => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  document.querySelectorAll("[data-i18n-aria-label]").forEach(el => el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel)));
  root.setAttribute("aria-label", t("appName"));

  const fmtTime = sec => {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
  };
  const shortError = err => String(err?.message || err || "").split("\n")[0].slice(0, 160);

  let toastTimer = 0;
  function toast(text, kind = "") {
    els.toast.textContent = text; els.toast.className = `toast ${kind}`; els.toast.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { els.toast.hidden = true; }, kind === "error" ? 5200 : 2600);
  }
  function setBusy(text) { els.busy.hidden = !text; els.busyText.textContent = text || ""; }

  // ---- 화면 ----
  const renderer = window.MobiTheaterRenderer?.create(els.canvas) || null;
  if (!renderer) toast(t("errWebgl"), "error");

  // ---- 설정(노트 속도 · 시작/끝 공백) ----
  const RES_MODES = ["auto", "native", "2160", "1440", "1080", "720"];
  const settings = { noteSpeed: 1, lead: 3, tail: 3, keys: "auto", style: "keys", orbit: null, res: "auto", camera: "auto" };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    if (saved && typeof saved === "object") {
      if (NOTE_SPEEDS.includes(Number(saved.noteSpeed))) settings.noteSpeed = Number(saved.noteSpeed);
      if (saved.keys === "full") settings.keys = "full";
      if (RES_MODES.includes(String(saved.res))) settings.res = String(saved.res);
      // 기본은 자동 연출. v3 이전에 저장된 값은 예전 기본값(고정)이 그대로 저장된 것이라 따르지 않는다.
      if ((Number(saved.v) || 0) >= 3 && (saved.camera === "fixed" || saved.camera === "auto")) settings.camera = saved.camera;
      if (["auto", "stage", "pianist", "guitarist", "organ", "foto", "electone"].includes(saved.style)) settings.style = saved.style;   // 예전 3D 롤 설정은 피아노 건반으로
      if (saved.orbit && typeof saved.orbit === "object") settings.orbit = { yaw: Number(saved.orbit.yaw) || 0, pitch: Number(saved.orbit.pitch) || 0, zoom: Number(saved.orbit.zoom) || 1 };
      for (const k of ["lead", "tail"]) if (Number.isFinite(Number(saved[k]))) settings[k] = Math.max(0, Math.min(30, Number(saved[k])));
      // 예전 기본값(2초)으로 저장된 값은 새 기본값(3초)으로 옮긴다.
      if (!saved.v) for (const k of ["lead", "tail"]) if (settings[k] === 2) settings[k] = 3;
    }
  } catch (_) {}
  const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ v: 3, ...settings })); } catch (_) {} };

  // 첫 노트가 '시작 공백' 초에 오고, 마지막 노트 뒤로 '끝 공백' 초가 남도록 시간축을 맞춘다(원본 노트는 raw에 둔다).
  function applyTiming(s) {
    let first = Infinity, last = 0;
    for (const n of s.raw) { if (n.start < first) first = n.start; const e = n.start + (n.durationSec || 0); if (e > last) last = e; }
    if (!Number.isFinite(first)) first = 0;
    const shift = settings.lead - first;
    s.shift = shift;
    s.notes = s.raw.map(n => ({ ...n, start: n.start + shift }));
    // 파일 페달 구간도 같은 만큼 옮긴다.
    s.pedals = s.pedalsRaw ? Object.fromEntries(Object.entries(s.pedalsRaw).map(([k, list]) => [k, Array.isArray(list) ? list.map(([a, b]) => [a + shift, b + shift]) : list])) : null;
    s.duration = Math.max(0.1, last + shift + settings.tail);
  }
  const spanOf = parsed => {
    let first = Infinity, last = 0;
    for (const n of parsed.notes) { if (n.start < first) first = n.start; const e = n.start + (n.durationSec || 0); if (e > last) last = e; }
    return Number.isFinite(first) ? Math.max(0, last - first) : 0;
  };

  // ---- 곡 ----
  let song = null; // { title, meta, notes, parts:[{id,name}], duration, bpm }

  function isMmlText(text) { return /MML@/i.test(text) || /^[\s\S]{0,40}[tlvo]?\d*[cdefgabr]/i.test(String(text).trim()); }

  // 악기 지정: 숫자(모비바드 프리셋 0~14) 또는 Player의 "bank:preset" 키. 기본 사운드폰트에 없는 번호는 GM 번호로 보고 바꾼다.
  function presetFromKey(key) {
    if (key == null || key === "") return 0;
    if (typeof key === "number") return Number.isFinite(key) && key >= 0 && key <= 14 ? Math.round(key) : 0;
    const m = String(key).match(/(\d+)\s*:\s*(\d+)\s*$/);
    if (!m) return 0;
    const bankNo = Number(m[1]), program = Number(m[2]);
    const plain = /^\s*\d+\s*:\s*\d+\s*$/.test(String(key));
    if (plain && bankNo === 0 && program <= 14) return program;
    const mapper = window.MobibardDefaultInstrumentMap;
    const isDrum = bankNo === 128;
    const target = mapper?.resolveRequest ? mapper.resolveRequest({ program, preset: program, bank: bankNo, isDrum }) : null;
    return Number(target?.preset) || 0;
  }

  // 드럼 뱅크(128)로 지정된 악기 키인가: 소리는 그대로 두고, 건반 연주 화면(1인칭 피아니스트)에서만 뺀다.
  function isDrumKey(key) {
    const m = String(key ?? "").match(/(\d+)\s*:\s*(\d+)\s*$/);
    return Boolean(m && Number(m[1]) === 128);
  }

  function songFromMml(text, title, instruments) {
    const MM = window.MabiMml;
    const parsed = MM.parseMabinogiMml(String(text));
    const sched = MM.buildSchedule(parsed);
    const presets = Array.from({ length: 6 }, (_, i) => presetFromKey(Array.isArray(instruments) ? instruments[i] : null));
    const drumParts = Array.from({ length: 6 }, (_, i) => isDrumKey(Array.isArray(instruments) ? instruments[i] : null));
    const notes = sched.notes.map(n => ({ ...n, preset: presets[n.part | 0] || 0, ...(drumParts[n.part | 0] ? { drum: true } : {}) }));
    const partIds = Array.from(new Set(notes.map(n => n.part | 0))).sort((a, b) => a - b);
    const partCount = Math.max(partIds.length ? partIds[partIds.length - 1] + 1 : 1, parsed.parts?.length || 1);
    return {
      title, sourceLabel: "MML", notes, duration: sched.duration || 0,
      bpm: Math.round(Number(parsed.tempos?.[0]?.bpm) || 120),
      parts: Array.from({ length: Math.min(6, partCount) }, (_, i) => ({ id: String(i + 1), name: t("channel", i + 1) })),
    };
  }

  // 모비바드 악기 이름(프리셋 0~14)
  const INST_NAMES = {
    ko: ["피아노", "샬루모", "플루트", "하프", "류트", "만돌린", "바이올린", "실로폰", "뮤직박스", "기타", "하모니카", "고양이", "큰북", "심벌즈", "축음기"],
    ja: ["ピアノ", "シャリュモー", "フルート", "ハープ", "リュート", "マンドリン", "バイオリン", "木琴", "オルゴール", "ギター", "ハーモニカ", "ネコ", "大太鼓", "シンバル", "蓄音機"],
    en: ["Piano", "Chalumeau", "Flute", "Harp", "Lute", "Mandolin", "Violin", "Xylophone", "Music box", "Guitar", "Harmonica", "Cat", "Big drum", "Cymbals", "Gramophone"],
    "zh-CN": ["钢琴", "芦笛", "长笛", "竖琴", "鲁特琴", "曼陀林", "小提琴", "木琴", "八音盒", "吉他", "口琴", "猫", "大鼓", "铙钹", "留声机"],
    "zh-TW": ["鋼琴", "蘆笛", "長笛", "豎琴", "魯特琴", "曼陀林", "小提琴", "木琴", "音樂盒", "吉他", "口琴", "貓", "大鼓", "鐃鈸", "留聲機"],
  };
  const instName = preset => (INST_NAMES[lang] || INST_NAMES.en)[preset] || (INST_NAMES.en[preset] || `#${preset}`);
  const presetOfTarget = id => {
    const targets = window.MobibardDefaultInstrumentMap?.targets || [];
    const tg = targets.find(x => x.id === id);
    return tg ? Number(tg.preset) || 0 : 0;
  };

  // 채널 MML 여러 개(3MLE·마비코)를 한 곡으로: 템포는 마비노기처럼 모든 채널이 함께 쓴다.
  // byInstrument 이면 Player처럼 같은 악기끼리 한 파트로 묶는다.
  function songFromParts(list, title, sourceLabel, byInstrument) {
    if (!list.length) throw new Error(t("errNoNotes"));
    const MM = window.MabiMml;
    const parsed = MM.parseMabinogiMml(`MML@${list.map(p => p.value).join(",")};`, { maxParts: list.length });
    const sched = MM.buildSchedule(parsed);
    const presets = list.map(p => (p.target ? presetOfTarget(p.target) : 0));
    let parts, partOf;
    if (byInstrument) {
      const order = [], idx = new Map();
      list.forEach((p, i) => { const k = presets[i]; if (!idx.has(k)) { idx.set(k, order.length); order.push(k); } });
      parts = order.map((k, i) => ({ id: String(i + 1), name: instName(k) }));
      partOf = i => idx.get(presets[i]);
    } else {
      parts = list.map((p, i) => ({ id: String(i + 1), name: p.name || t("channel", i + 1) }));
      partOf = i => i;
    }
    const notes = sched.notes.map(n => ({ ...n, part: partOf(n.part | 0), preset: presets[n.part | 0] || 0 }));
    const used = new Set(notes.map(n => n.part));
    // 소리 나는 파트만 남기고 번호를 다시 매긴다.
    const keep = parts.map((p, i) => i).filter(i => used.has(i));
    const remap = new Map(keep.map((old, i) => [old, i]));
    notes.forEach(n => { n.part = remap.get(n.part); });
    return {
      title, sourceLabel, notes, duration: sched.duration || 0,
      bpm: Math.round(Number(parsed.tempos?.[0]?.bpm) || 120),
      parts: keep.map((old, i) => ({ id: String(i + 1), name: parts[old].name })),
    };
  }
  function songFromText(text, title) {
    const S = window.MobiTheaterSources;
    if (S?.is3mle(text)) return songFromParts(S.read3mle(text), title, "3MLE", false);
    return songFromMml(text, title);
  }

  // Editor가 넘겨준 곡: { title, bpm, channels:[{name,preset}], notes:[[midi,start,dur,part,volume,slur],...] }  (slur: 1이면 슬러 표시)
  function songFromData(data) {
    const channels = Array.isArray(data?.channels) ? data.channels : [];
    const notes = [];
    for (const row of Array.isArray(data?.notes) ? data.notes : []) {
      const [midi, start, dur, part, vol, slurMark] = row;
      const ch = channels[part | 0];
      if (!ch || !(dur > 0) || !Number.isFinite(start)) continue;
      notes.push({ midi: Math.max(0, Math.min(127, Math.round(midi))), start: Math.max(0, start), durationSec: dur, part: part | 0,
        volume: Math.max(1, Math.min(15, Math.round(Number(vol) || 8))), preset: presetFromKey(ch.preset), ...(isDrumKey(ch.preset) ? { drum: true } : {}), ...(slurMark ? { slurMark: true } : {}) });
    }
    notes.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi);
    // 슬러(Editor와 같은 규칙): 같은 파트에서 바로 앞 음과 맞닿고 음높이가 다르며, 첫 음 기준 창 안일 때만 이어 친다.
    {
      const canSlur = window.MabiUtils?.canSlurMidi || (() => true);
      const lastOf = new Map(), chainOf = new Map();
      for (const n of notes) {
        const prev = lastOf.get(n.part);
        if (n.slurMark && prev && prev.midi !== n.midi && Math.abs(prev.start + prev.durationSec - n.start) < 0.004
          && canSlur(chainOf.has(n.part) ? chainOf.get(n.part) : prev.midi, n.midi)) n.slur = true;
        else chainOf.set(n.part, n.midi);
        delete n.slurMark;
        lastOf.set(n.part, n);
      }
    }
    const duration = notes.reduce((m, n) => Math.max(m, n.start + n.durationSec), 0);
    return {
      title: String(data?.title || "").trim() || t("appName"), sourceLabel: String(data?.sourceLabel || "Editor"), notes, duration,
      bpm: Math.round(Number(data?.bpm) || 120),
      parts: channels.map((c, i) => ({ id: String(i + 1), name: String(c?.name || "").trim() || t("channel", i + 1) })),
    };
  }

  // Editor 세이브 파일(.mmlproj.json)을 직접 읽는다: Editor에서 "모비시어터로 열기"를 한 것과 같은 결과가 되도록
  // 음소거·단독, 채널 악기, 템포, 페이드를 그대로 따른다.
  function songFromProject(project, fallbackTitle) {
    const tempos = (Array.isArray(project.tempos) ? project.tempos : [])
      .map(x => ({ beat: Math.max(0, Number(x?.beat) || 0), bpm: Math.max(1, Math.min(999, Number(x?.bpm) || 120)) }))
      .sort((a, b) => a.beat - b.beat);
    const toSec = beat => {
      let sec = 0, at = 0, bpm = 120;
      for (const tp of tempos) {
        if (tp.beat <= at + 1e-9) { bpm = tp.bpm; continue; }
        if (tp.beat >= beat) break;
        sec += (tp.beat - at) * 60 / bpm; at = tp.beat; bpm = tp.bpm;
      }
      return sec + (beat - at) * 60 / bpm;
    };
    const fades = (Array.isArray(project.timelineFades) ? project.timelineFades : [])
      .filter(f => f && (f.type === "in" || f.type === "out"))
      .map(f => ({ type: f.type, startBeat: Math.max(0, Number(f.startBeat) || 0), dur: Math.max(0.1, Number(f.durationSeconds) || 0) }))
      .sort((a, b) => a.startBeat - b.startBeat);
    const fadeAt = beat => {
      let active = null;
      for (const f of fades) { if (f.startBeat > beat + 1e-7) break; active = f; }
      if (!active) return 1;
      const p = Math.max(0, Math.min(1, (toSec(beat) - toSec(active.startBeat)) / active.dur));
      return active.type === "in" ? p : 1 - p;
    };
    const st = project.channelState || {};
    const soloCh = new Set((st.soloChannelIds || []).map(String));
    const soloGr = new Set((st.soloGroupIds || []).map(String));
    const hasSolo = soloCh.size > 0 || soloGr.size > 0 || (st.soloAudioClipIds || []).length > 0;
    const groups = new Map((Array.isArray(project.channelGroups) ? project.channelGroups : []).map(g => [String(g.id), g]));
    const audible = ch => {
      const g = ch.groupId == null ? null : groups.get(String(ch.groupId));
      if (hasSolo) return soloCh.has(String(ch.id)) || (g && soloGr.has(String(g.id)) && !ch.muted);
      return !(ch.muted || g?.muted);
    };
    const channels = [], notes = [];
    for (const ch of project.channels || []) {
      const list = Array.isArray(ch?.notes) ? ch.notes : [];
      if (!list.length || !audible(ch)) continue;
      const part = channels.length;
      const bankNo = Number.isFinite(Number(ch.instrumentBank)) ? Math.round(Number(ch.instrumentBank)) : 0;
      const program = Number.isFinite(Number(ch.instrumentProgram)) ? Math.round(Number(ch.instrumentProgram)) : 0;
      const userFont = typeof ch.instrumentExactPreset === "string" && ch.instrumentExactPreset;
      channels.push({ name: String(ch.name || ""), preset: `${userFont ? "user:" : ""}${bankNo}:${program}` });
      for (const n of list) {
        const startBeat = Number(n?.startBeat) || 0, durBeat = Number(n?.durationBeat) || 0;
        if (!(durBeat > 0)) continue;
        const base = Number.isFinite(Number(n.volume)) ? Math.max(0, Math.min(15, Math.round(Number(n.volume))))
          : Number.isFinite(Number(n.velocity)) ? Math.max(0, Math.min(15, Math.round(Number(n.velocity) / 127 * 15))) : 15;
        const volume = Math.max(0, Math.min(15, Math.round(base * fadeAt(startBeat))));
        if (volume <= 0) continue;
        const start = toSec(startBeat), end = toSec(startBeat + durBeat);
        notes.push([Number(n.pitch) || 60, start, end - start, part, volume, n.slur ? 1 : 0]);
      }
    }
    return songFromData({
      title: String(project.projectName || "").trim() || fallbackTitle, sourceLabel: "Editor",
      bpm: tempos[0]?.bpm || 120, channels, notes,
    });
  }

  // MIDI 틱 → 초
  function tempoSeconds(tempos, ppq) {
    const list = (window.MabiMidiParser?.normalizeTempoEvents ? window.MabiMidiParser.normalizeTempoEvents(tempos) : tempos.slice().sort((a, b) => a.tick - b.tick));
    const segs = []; let sec = 0;
    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      segs.push({ tick: cur.tick, sec, spt: 60 / (cur.bpm * ppq) });
      const next = list[i + 1];
      if (next) sec += (next.tick - cur.tick) * 60 / (cur.bpm * ppq);
    }
    return tick => {
      let a = 0, b = segs.length - 1;
      while (a < b) { const m = (a + b + 1) >> 1; if (segs[m].tick <= tick) a = m; else b = m - 1; }
      const s = segs[a]; return s.sec + (tick - s.tick) * s.spt;
    };
  }

  // 마비노기식 드럼(Player · Editor의 '드럼 변환'과 같은 규칙): 타격마다 볼륨 · 길이를 note.mabiPlay에 따로 담아 둔다.
  // 원래 값은 그대로 두고, 재생 준비 때 MobiBard 호환 사운드폰트로 치는 음만 이 값으로 바꾼다.
  // 같은 종류(가죽 · 금속)의 다음 타격이 오면 거기서 끊고, 오픈 하이햇은 한 번 더 친다.
  function addMabiDrumPlay(drumHits, toSec, ppq) {
    const metal = new Set(window.MobibardDefaultInstrumentMap?.metalNotes || []);
    const next = new Map();   // 종류 → 지금 음보다 뒤에 오는 첫 타격 시각
    const later = new Map();  // 종류 → 바로 뒤에 본 타격 시각
    drumHits.sort((a, b) => b.tick - a.tick);
    for (const { note, hit, tick } of drumHits) {
      const kind = metal.has(note.midi);
      const seen = later.get(kind);
      if (seen !== undefined && seen > note.start + 1e-4) next.set(kind, seen);
      later.set(kind, note.start);
      const limit = next.get(kind) ?? Infinity;
      const gridTicks = ppq / (window.MabiTime?.CELLS_PER_BEAT || 48); // 공용 칸(1/48박) 한 칸: hit.len의 단위
      const end = toSec(tick + hit.len * gridTicks);
      note.mabiPlay = [{ offset: 0, durationSec: Math.min(end, limit) - note.start, volume: hit.volume }];
      if (hit.echo && end < limit - 1e-4) {
        note.mabiPlay.push({ offset: end - note.start, durationSec: Math.min(toSec(tick + hit.len * 2 * gridTicks), limit) - end, volume: hit.echo });
      }
    }
  }

  // 파일의 페달 기록(멜로디 채널 전체를 합친다): 서스테인(CC64 · 홀드 CC69) · 소스테누토(CC66) · 소프트(CC67), 초 단위 [밟음, 뗌].
  // 서스테인 기록이 하나도 없으면 null(페달 지시가 없는 곡으로 보고 연주 규칙으로 정한다).
  function midiPedalIntervals(midi, toSec, songEnd) {
    const ccs = (midi.controlChanges || []).filter(c => c.channel !== 9 && [64, 66, 67, 69].includes(c.controller));
    if (!ccs.some(c => c.controller === 64 || c.controller === 69)) return null;
    const lanes = new Map();
    for (const c of ccs.slice().sort((a, b) => a.tick - b.tick)) {
      const kind = c.controller === 66 ? "sostenuto" : c.controller === 67 ? "soft" : "sustain";
      const key = `${kind}:${c.port || 0}:${c.channel}:${c.controller}`;
      if (!lanes.has(key)) lanes.set(key, { kind, open: null, list: [] });
      const lane = lanes.get(key), down = Number(c.value) >= 64, at = toSec(c.tick);
      if (down && lane.open == null) lane.open = at;
      else if (!down && lane.open != null) { if (at > lane.open) lane.list.push([lane.open, at]); lane.open = null; }
    }
    const out = { sustain: [], sostenuto: [], soft: [] };
    for (const lane of lanes.values()) {
      if (lane.open != null && songEnd > lane.open) lane.list.push([lane.open, songEnd]);
      out[lane.kind].push(...lane.list);
    }
    return out;
  }

  function songFromMidi(bytes, title, sourceLabel) {
    const midi = window.MabiMidiParser.parse(bytes, { type2Policy: "first-track" });
    // 음소거 · 드럼 파트(GS · XG · GM2) · 조율 · 페달(서스테인 · 소스테누토 · 소프트) · 피치벤드 · 슬러를 반영한다.
    if (window.MabiMidiParser.applyPerformance) midi.notes = window.MabiMidiParser.applyPerformance(midi, {});
    if (midi.smpteDivision) throw new Error("SMPTE MIDI");
    const toSec = tempoSeconds(midi.tempoEvents || [], midi.ppq || 480);
    const mapper = window.MobibardDefaultInstrumentMap;
    // Player처럼 트랙·채널과 관계없이 실제 음색(Bank+Program, 드럼은 종류별)마다 한 파트로 묶는다.
    const groupOf = window.MabiMidi?.instrumentGroupOf;
    const groupIndex = new Map(), groups = [];
    const notes = [], drumHits = [];
    for (const n of midi.notes || []) {
      const info = groupOf ? groupOf(n) : null;
      const isDrum = n.channel === 9;
      const key = info?.choiceId || `${n.port || 0}:${n.channel}:${n.program}`;
      if (!groupIndex.has(key)) {
        const drumMidi = info?.drumMidi ?? (isDrum ? n.midi : null);
        const req = { program: n.program, preset: n.program, bank: isDrum ? 128 : 0, bankMsb: info?.bankMsb, bankLsb: info?.bankLsb, isDrum, isBeat: Boolean(info?.isBeat), midi: drumMidi ?? n.midi, drumMidi: drumMidi ?? n.midi, instrumentName: info?.instrumentName || "" };
        const target = mapper?.resolveRequest ? mapper.resolveRequest(req) : null;
        groupIndex.set(key, groups.length);
        groups.push({ key, channel: n.channel, drum: isDrum || Boolean(info?.isBeat), name: info?.instrumentName || n.trackName || "", preset: Number(target?.preset) || 0, first: toSec(n.startTick) });
      }
      const g = groups[groupIndex.get(key)];
      const start = toSec(n.startTick), end = toSec(Math.max(n.endTick, n.pedalEndTick || 0));   // 페달로 늘어난 길이까지 울린다
      if (!(end > start)) continue;
      const target = { preset: g.preset };
      // 건반을 뗀 시각(소리는 페달로 더 울릴 수 있다): 건반 눌림 표시에 쓴다.
      const keyEnd = toSec(n.endTick);
      notes.push({
        midi: n.midi, start, durationSec: end - start, part: groupIndex.get(key),
        ...(keyEnd < end - 0.005 ? { keyDurationSec: Math.max(0.01, keyEnd - start) } : {}),
        volume: Math.max(1, Math.min(15, Math.round((Number(n.effectiveVelocity ?? n.velocity) || 100) / 127 * 15))),
        preset: Number(target?.preset) || 0,
        gm: g.drum ? -1 : (Number(n.program) || 0),   // 자동 플레이 방식 추천용 GM 악기 번호
        ...(g.drum ? { drum: true } : {}),
        // 피치벤드로 나뉜 조각 · 포르타멘토 · 모노 모드 레가토: 앞 음과 슬러(아래에서 맞닿은 경우만 잇는다)
        ...(!g.drum && (n.bendLink || n.legato) ? { slurMark: true } : {}),
      });
      if (n.channel === 9) {
        const hit = window.MabiMidi?.mabiDrumHit?.(n.midi, Number(n.effectiveVelocity ?? n.velocity) || 100);
        if (hit) drumHits.push({ note: notes[notes.length - 1], hit, tick: n.startTick });
      }
    }
    addMabiDrumPlay(drumHits, toSec, midi.ppq || 480);
    // 처음 소리 나는 순서대로 파트 번호를 다시 매긴다.
    const order = groups.map((g, i) => ({ g, i })).sort((a, b) => a.g.first - b.g.first || a.g.channel - b.g.channel);
    const remap = new Map(order.map((o, idx) => [o.i, idx]));
    for (const n of notes) n.part = remap.get(n.part);
    notes.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi);
    // 슬러: 같은 파트에서 바로 앞 음과 맞닿고 음높이가 다를 때만 이어 친다(Editor 곡과 같은 규칙).
    {
      const canSlur = window.MabiUtils?.canSlurMidi || (() => true);
      const lastOf = new Map(), chainOf = new Map();
      for (const n of notes) {
        const prev = lastOf.get(n.part);
        if (n.slurMark && prev && prev.midi !== n.midi && Math.abs(prev.start + prev.durationSec - n.start) < 0.004
          && canSlur(chainOf.has(n.part) ? chainOf.get(n.part) : prev.midi, n.midi)) n.slur = true;
        else chainOf.set(n.part, n.midi);
        delete n.slurMark;
        lastOf.set(n.part, n);
      }
    }
    const duration = notes.reduce((m, n) => Math.max(m, n.start + n.durationSec), 0);
    const bpm = Math.round(Number(window.MabiMidiParser.normalizeTempoEvents?.(midi.tempoEvents || [])?.[0]?.bpm) || 120);
    return {
      title, sourceLabel, notes, duration, bpm,
      pedals: midiPedalIntervals(midi, toSec, duration),
      parts: order.map((o, idx) => ({ id: String(idx + 1), name: o.g.name ? o.g.name : t("channel", idx + 1) })),
    };
  }

  function baseName(name) { return String(name || "").replace(/\.(mmlproj\.json|mnx\.json|[a-z0-9]{1,8})$/i, "") || t("appName"); }

  // 재생목록 항목 하나를 곡으로 읽는다(한 번 읽으면 항목에 보관).
  async function parseItem(item) {
    if (item.parsed) return item.parsed;
    const name = item.name || "";
    const ext = (name.split(".").pop() || "").toLowerCase();
    let parsed;
    if (item.kind === "text") parsed = item.instruments ? songFromMml(item.data, item.title || t("pasted"), item.instruments) : songFromText(item.data, item.title || t("pasted"));
    else if (item.kind === "song") parsed = songFromData(JSON.parse(item.data));
    else {
      const bytes = new Uint8Array(item.data);
      const S = window.MobiTheaterSources;
      if (["mml", "txt", "3mle"].includes(ext)) parsed = songFromText(S ? S.decodeText(bytes) : new TextDecoder().decode(bytes), baseName(name));
      else if (ext === "mmi" && S?.is3mle(S.decodeText(bytes))) parsed = songFromText(S.decodeText(bytes), baseName(name));
      else if (ext === "mmi" && S) parsed = songFromParts(S.readMmi(S.decodeText(bytes)), baseName(name), "MabiIcco", true);
      else if (window.MabiEditorProject?.isProjectName(name)) parsed = songFromProject(window.MabiEditorProject.decode(bytes), baseName(name));
      else if (ext === "json" && window.MabiEditorProject && (() => { try { item.__project = window.MabiEditorProject.decode(bytes); return true; } catch (_) { return false; } })()) {
        parsed = songFromProject(item.__project, baseName(name)); delete item.__project;
      }
      else {
        const core = window.MabiMusicFormats;
        if (!core?.isSupported?.(name, item.type || "")) {
          // 확장자가 없어도 MML 텍스트일 수 있다.
          const text = bytes.length < 2_000_000 ? new TextDecoder().decode(bytes) : "";
          if (text && isMmlText(text)) parsed = songFromText(text, baseName(name));
          else throw new Error(t("errUnsupported"));
        } else {
          await window.MobiTheaterSources?.ensureFormatRuntime(name, item.type || "", bytes);
          const converted = await core.convertBytes(bytes, name, item.type || "");
          const label = ["mid", "midi", "kar"].includes(ext) ? "MIDI" : (converted?.format?.label || converted?.formatLabel || (ext ? ext.toUpperCase() : "MIDI"));
          const title = String(converted?.metadata?.projectName || converted?.metadata?.title || "").trim() || baseName(name);
          parsed = songFromMidi(converted.midiBytes, title, label);
        }
      }
    }
    if (!parsed.notes.length) throw new Error(t("errNoNotes"));
    item.parsed = parsed;
    item.title = parsed.title; item.label = parsed.sourceLabel; item.span = spanOf(parsed);
    return parsed;
  }

  function setSong(parsed) {
    stop(false);
    song = { ...parsed, raw: parsed.notes, pedalsRaw: parsed.pedals || null };
    if (!song.pedalsRaw) inferPianoPedal(song);
    applyTiming(song);
    prepared = null; preparedFor = null;
    offset = 0;
    els.title.textContent = song.title;
    els.meta.textContent = [song.sourceLabel, t("metaChannels", song.parts.length), `BPM ${song.bpm}`, t("metaNotes", song.raw.length.toLocaleString())].join(" · ");
    els.empty.hidden = true;
    refreshDuration();
    renderer?.setNotes(song.notes, song.pedals);
    if (settings.style === "auto") applyStyle();   // 자동: 곡의 악기 구성에 맞는 방식으로
    spatialRoom?.refresh?.();
    updateTime(0);
    poke();
  }

  // 페달 기록이 없는 곡: 피아노 파트에 전통 페달 규칙을 적용해 페달을 정하고, 밟은 동안의 소리를 늘린다(소리 · 빛이 함께 바뀐다).
  // 원래 음 길이는 건반을 뗀 시각(keyDurationSec)으로 남는다.
  function inferPianoPedal(target) {
    const P = window.MobiTheaterPedal;
    if (!P?.inferPedal) return;
    target.raw = target.raw.map(n => ({ ...n }));
    const work = target.raw.filter(n => !n.drum && familyOf(n) === "keyboard" && n.durationSec > 0)
      .map(n => ({ ref: n, midi: n.midi, start: n.start, end: n.start + n.durationSec }));
    if (!work.length) return;
    const sustain = P.inferPedal(work, { extend: true });
    for (const w of work) {
      w.ref.durationSec = w.end - w.start;
      if (w.keyEnd != null && w.keyEnd < w.end - 0.005) w.ref.keyDurationSec = Math.max(0.01, w.keyEnd - w.start);
    }
    target.pedalsRaw = { sustain, sostenuto: [], soft: [], inferred: true };
  }

  function clearSong() {
    stop(false);
    song = null; prepared = null; preparedFor = null; offset = 0;
    els.title.textContent = t("appName"); els.meta.textContent = "";
    els.empty.hidden = false;
    els.total.textContent = fmtTime(0);
    renderer?.setNotes([]);
    if (settings.style === "auto") applyStyle();
    spatialRoom?.refresh?.();
    updateTime(0);
    poke();
  }

  function refreshDuration() {
    els.total.textContent = fmtTime(song?.duration || 0);
    els.progress.setAttribute("aria-valuemax", String(Math.round(song?.duration || 0)));
  }

  // 공백 설정이 바뀌면 지금 듣던 곳(원본 기준)을 유지한 채 시간축만 다시 맞춘다.
  function retime() {
    if (!song) { renderPlaylist(); return; }
    const was = playing, at = audioTime(), oldShift = song.shift;
    if (was) stop(false);
    applyTiming(song);
    prepared = null; preparedFor = null;
    offset = Math.max(0, Math.min(song.duration, at - oldShift + song.shift));
    renderer?.setNotes(song.notes, song.pedals);
    refreshDuration();
    renderPlaylist();
    if (was) play(); else updateTime(offset);
  }

  // ---- 오디오 ----
  let ctx = null, master = null, partGains = [], bank = null, bankPromise = null;
  let spatialEngine = null, spatialEngineCtx = null, spatialRoom = null;
  let prepared = null, preparedFor = null, gainScale = 1, prefixMaxEnd = [];
  let playing = false, ctxStart = 0, offsetStart = 0, offset = 0, speed = 1, loop = false;
  let timer = 0, activeSources = [], scheduledIds = new Set(), cursor = 0;
  let volume = 80, muted = false;

  // ---- 이퀄라이저(10밴드) ----
  const EQ_KEY = "mobibard.theater.eq";
  const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const EQ_MAX = 12;
  const EQ_PRESETS = {
    off:    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bass:   [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
    treble: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
    vocal:  [-2, -1, 0, 1, 3, 4, 3, 1, 0, -1],
    warm:   [2, 2, 1, 0, 0, -1, -2, -3, -4, -5],
    clear:  [-1, 0, 0, 0, 1, 2, 3, 4, 4, 3],
    loud:   [5, 4, 2, 0, -1, -1, 0, 2, 4, 5],
  };
  const EQ_LABEL = { off: "eqOff", bass: "eqBass", treble: "eqTreble", vocal: "eqVocal", warm: "eqWarm", clear: "eqClear", loud: "eqLoud", custom: "eqCustom" };
  const eqState = { gains: EQ_PRESETS.off.slice() };
  try {
    const saved = JSON.parse(localStorage.getItem(EQ_KEY) || "null");
    if (saved && Array.isArray(saved.gains) && saved.gains.length === EQ_FREQS.length) {
      eqState.gains = saved.gains.map(v => Math.max(-EQ_MAX, Math.min(EQ_MAX, Math.round(Number(v) || 0))));
    }
  } catch (_) {}
  const eqSave = () => { try { localStorage.setItem(EQ_KEY, JSON.stringify({ v: 1, gains: eqState.gains })); } catch (_) {} };
  // 내가 저장한 프리셋 (이름 + 10개 대역 값)
  const EQ_USER_KEY = "mobibard.theater.eqPresets", EQ_USER_MAX = 30, EQ_NAME_MAX = 20;
  let eqUser = [];
  try {
    const saved = JSON.parse(localStorage.getItem(EQ_USER_KEY) || "null");
    if (saved && Array.isArray(saved.list)) {
      eqUser = saved.list.filter(p => p && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.gains) && p.gains.length === EQ_FREQS.length)
        .map(p => ({ id: p.id, name: p.name.slice(0, EQ_NAME_MAX), gains: p.gains.map(v => Math.max(-EQ_MAX, Math.min(EQ_MAX, Math.round(Number(v) || 0)))) })).slice(0, EQ_USER_MAX);
    }
  } catch (_) {}
  const eqUserSave = () => { try { localStorage.setItem(EQ_USER_KEY, JSON.stringify({ v: 1, list: eqUser })); } catch (_) {} };
  const eqSame = (a, b) => a.every((v, i) => v === b[i]);
  // 지금 값이 어떤 프리셋인지: 기본 프리셋 이름 → "u:<id>"(내 프리셋) → "custom"
  const eqPresetOf = gains => Object.keys(EQ_PRESETS).find(k => eqSame(EQ_PRESETS[k], gains)) || (eqUser.find(p => eqSame(p.gains, gains)) ? `u:${eqUser.find(p => eqSame(p.gains, gains)).id}` : "custom");
  const eqPresetName = key => key.startsWith("u:") ? (eqUser.find(p => `u:${p.id}` === key)?.name || "") : t(EQ_LABEL[key]);
  let eqLive = null;

  // 입력 → (여유 볼륨) → 10개 필터 → 출력. 올리는 대역이 있으면 소리가 깨지지 않게 전체를 그만큼 낮춘다.
  function createEq(context, destination) {
    const pre = context.createGain();
    let prev = pre;
    const filters = EQ_FREQS.map((f, i) => {
      const node = context.createBiquadFilter();
      node.type = i === 0 ? "lowshelf" : i === EQ_FREQS.length - 1 ? "highshelf" : "peaking";
      node.frequency.value = f; node.Q.value = 1.41;
      prev.connect(node); prev = node; return node;
    });
    prev.connect(destination);
    return {
      input: pre,
      apply(gains, smooth) {
        const peak = Math.max(0, ...gains), now = context.currentTime;
        const set = (param, v) => { if (smooth) param.setTargetAtTime(v, now, 0.02); else param.value = v; };
        set(pre.gain, Math.pow(10, -peak / 20));
        filters.forEach((node, i) => set(node.gain, gains[i]));
      },
      dispose() { try { pre.disconnect(); filters.forEach(n => n.disconnect()); } catch (_) {} },
    };
  }
  try { const v = Number(localStorage.getItem(VOLUME_KEY)); if (Number.isFinite(v) && localStorage.getItem(VOLUME_KEY) !== null) volume = Math.max(0, Math.min(100, v)); } catch (_) {}

  function loadBank() {
    if (bank) return Promise.resolve(bank);
    if (!bankPromise) {
      bankPromise = window.MabiSoundBank.loadEmbeddedSoundBank({ clearBase64: true })
        .then(b => { bank = b; return b; })
        .catch(err => { bankPromise = null; throw err; });
    }
    return bankPromise;
  }

  async function ensureContext() {
    if (!ctx || ctx.state === "closed") {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback"; } catch (_) {}
      ctx = new AC({ latencyHint: "interactive" });
      master = ctx.createGain();
      eqLive = createEq(ctx, ctx.destination);
      eqLive.apply(eqState.gains, false);
      master.connect(eqLive.input);
      partGains = []; prepared = null; preparedFor = null;
      applyVolume();
    }
    if (ctx.state !== "running") { try { await ctx.resume(); } catch (_) {} }
    return ctx;
  }

  function applyVolume() {
    if (master) master.gain.value = muted ? 0 : Math.pow(volume / 100, 1.6);
    els.volume.value = String(muted ? 0 : volume);
    els.volume.style.background = "";
    els.mute.classList.toggle("muted", muted || volume === 0);
    els.mute.classList.toggle("vol-low", !muted && volume > 0 && volume < 50);
    els.mute.setAttribute("aria-label", t(muted ? "unmute" : "mute")); els.mute.title = t(muted ? "unmute" : "mute");
  }

  function ensurePartGains() {
    const count = Math.max(1, song?.parts.length || 1);
    if (partGains.length === count) return;
    for (const g of partGains) { try { g.disconnect(); } catch (_) {} }
    partGains = Array.from({ length: count }, () => { const g = ctx.createGain(); g.connect(master); return g; });
    applySpatialRouting();
  }

  // 공간 사운드가 켜져 있으면 파트를 스피커(공간 엔진)로, 꺼져 있으면 바로 마스터로 보낸다.
  function applySpatialRouting() {
    if (!ctx || !master || !partGains.length) return;
    const SA = window.MobibardSpatialAudio;
    const config = spatialRoom?.getConfig?.();
    if (SA && config?.enabled) {
      if (!spatialEngine || spatialEngineCtx !== ctx) {
        try { spatialEngine?.dispose(); } catch (_) {}
        spatialEngine = SA.createEngine({ context: ctx, destination: master });
        spatialEngineCtx = ctx;
      }
      spatialEngine.setConfig(config);
      partGains.forEach((g, i) => { try { g.disconnect(); } catch (_) {} g.connect(spatialEngine.channelInput(String(i + 1))); });
    } else {
      partGains.forEach(g => { try { g.disconnect(); } catch (_) {} g.connect(master); });
      if (spatialEngine) { try { spatialEngine.dispose(); } catch (_) {} spatialEngine = null; spatialEngineCtx = null; }
    }
  }

  function prepareSong() {
    if (prepared && preparedFor === song && prepared.ctx === ctx) return;
    const list = prepareList(ctx);
    prepared = list; prepared.ctx = ctx; preparedFor = song;
    prefixMaxEnd = new Array(list.length); let mx = -Infinity;
    for (let i = 0; i < list.length; i++) { mx = Math.max(mx, list[i].noteEnd || list[i].start); prefixMaxEnd[i] = mx; }
    gainScale = autoGain(list);
  }

  // 지금 곡의 노트를 주어진 오디오 컨텍스트(실시간·오프라인)용으로 준비한다.
  function stackReady() {
    const stack = window.MobibardSoundStack;
    return stack?.ready ? stack.ready().catch(() => {}) : Promise.resolve();
  }
  // 사운드폰트를 추가·삭제·정렬하면 같은 자리에서 새 음색으로 이어서 재생한다.
  window.MobibardSoundStack?.onChange?.(() => {
    if (!song || !prepared) return;
    const was = playing, at = audioTime();
    if (was) stop(false);
    prepared = null; preparedFor = null;
    if (was) { offset = Math.max(0, Math.min(song.duration, at)); play(); }
  });

  function prepareList(context) {
    const SB = window.MabiSoundBank;
    const presets = Array.isArray(bank?.presets) ? bank.presets : [];
    const findPreset = n => presets.find(p => Number(p.bank) === 0 && Number(p.preset) === n) || presets.find(p => Number(p.bank) === 0 && Number(p.preset) === 0) || presets[0];
    const groups = new Map();
    for (const n of song.notes) {
      const key = `${n.part}:${n.preset}`;
      if (!groups.has(key)) groups.set(key, { preset: n.preset, notes: [] });
      groups.get(key).notes.push(n);
    }
    // 사운드폰트 목록(공용)에 사용자 사운드폰트가 있으면 위쪽부터 이 악기를 물어보고, 없으면 기본 음색을 쓴다.
    const stack = window.MobibardSoundStack;
    const list = [];
    for (const g of groups.values()) {
      const picked = stack?.banks?.length ? stack.pick({ targetPreset: g.preset }) : null;
      // 드럼룰은 MobiBard 호환 사운드폰트(기본 음색 포함)에서만 쓰고, 그 밖의 사운드폰트는 원본대로 친다.
      const own = picked?.soundBank && picked?.preset;
      const notes = !own || picked.soundBank.isMobibardCompatible
        ? g.notes.flatMap(n => (n.mabiPlay ? n.mabiPlay.map(h => ({ ...n, start: n.start + h.offset, durationSec: h.durationSec, volume: h.volume })) : [n]))
        : g.notes;
      if (own) { list.push(...SB.prepareNotes(context, picked.soundBank, picked.preset, notes)); continue; }
      const p = findPreset(g.preset); if (p) list.push(...SB.prepareNotes(context, bank, p, notes));
    }
    list.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi);
    list.forEach((n, i) => { n.id = i; });
    return list;
  }

  // 영상 만들기용 오프라인 오디오 연결(3D가 켜져 있으면 공간 엔진을 거친다).
  function buildOfflineGraph(off, reuse) {
    const out = off.createGain(); out.gain.value = 1;
    const eq = createEq(off, off.destination); eq.apply(eqState.gains, false); out.connect(eq.input);
    const gains = Array.from({ length: Math.max(1, song.parts.length) }, () => { const g = off.createGain(); g.connect(out); return g; });
    const SA = window.MobibardSpatialAudio, config = spatialRoom?.getConfig?.();
    if (SA && config?.enabled) {
      try {
        const engine = SA.createEngine({ context: off, destination: out });
        engine.setConfig(config);
        gains.forEach((g, i) => { g.disconnect(); g.connect(engine.channelInput(String(i + 1))); });
      } catch (_) { gains.forEach(g => { try { g.disconnect(); } catch (_) {} g.connect(out); }); }
    }
    if (reuse) return { destination: out, destinationsByPart: gains, prepared: reuse.prepared, gainScale: reuse.gainScale };
    const list = prepareList(off);
    return { destination: out, destinationsByPart: gains, prepared: list, gainScale: autoGain(list) };
  }

  // 동시에 4개 넘게 울리는 곳이 있으면 전체를 완만하게 낮춘다(Player와 같은 규칙).
  function autoGain(list) {
    const ev = [];
    for (const n of list) { if (n.gainValue > 0) { ev.push([n.start, 1]); ev.push([n.noteEnd, -1]); } }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let cur = 0, peak = 0; for (const e of ev) { cur += e[1]; if (cur > peak) peak = cur; }
    return peak <= 3 ? 1 : Math.max(0.35, Math.min(1, Math.sqrt(3 / peak)));
  }

  function firstOverlap(time) {
    let a = 0, b = prefixMaxEnd.length;
    while (a < b) { const m = (a + b) >> 1; if (prefixMaxEnd[m] > time + 0.0001) b = m; else a = m + 1; }
    return a;
  }

  function currentTime() {
    if (!playing || !ctx) return offset;
    const latency = (Number(ctx.outputLatency) || Number(ctx.baseLatency) || 0);
    return Math.max(offsetStart, offsetStart + (ctx.currentTime - ctxStart - latency) * speed);
  }
  function audioTime() { return playing && ctx ? offsetStart + (ctx.currentTime - ctxStart) * speed : offset; }

  async function play() {
    if (!song || playing) return;
    try {
      await ensureContext();
      if (!bank) { setBusy(t("loadingBank")); await loadBank(); setBusy(""); }
      await stackReady();
      ensurePartGains();
      prepareSong();
      if (offset >= song.duration - 0.05) offset = 0;
      activeSources = []; scheduledIds = new Set();
      cursor = firstOverlap(offset);
      ctxStart = ctx.currentTime + START_DELAY; offsetStart = offset;
      playing = true;
      updatePlayButton();
      schedule();
    } catch (err) {
      setBusy(""); playing = false; updatePlayButton();
      toast(t("errPlay", shortError(err)), "error");
    }
  }

  function schedule() {
    if (!playing) return;
    clearTimeout(timer);
    const now = audioTime();
    if (now >= song.duration - 0.01) { finish(); return; }
    const res = window.MabiSoundBank.schedulePreparedNotes(ctx, prepared, {
      baseTime: ctxStart, fromSec: offsetStart, playbackSpeed: speed,
      windowStart: Math.max(offsetStart, now - 0.03), windowEnd: Math.min(song.duration, now + SCHEDULE_AHEAD * speed),
      startIndex: cursor, destination: master, destinationsByPart: partGains,
      activeSources, scheduledIds, minLeadTime: 0.018, gainScale,
    });
    if (Number.isInteger(res?.nextIndex)) cursor = res.nextIndex;
    if (activeSources.length > 600) activeSources = activeSources.filter(item => { try { return (item.endTime ?? Infinity) > ctx.currentTime - 0.5; } catch (_) { return true; } });
    timer = setTimeout(schedule, SCHEDULE_MS);
  }

  function silence() {
    const at = ctx?.currentTime || 0;
    for (const item of activeSources) {
      const g = item?.gain?.gain;
      if (ctx && g) {
        try { if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(at); else g.cancelScheduledValues(at); g.linearRampToValueAtTime(0.0001, at + 0.012); } catch (_) {}
        try { item.source.stop(at + 0.016); } catch (_) {}
      } else { try { item.source?.stop(); } catch (_) {} }
    }
    activeSources = []; scheduledIds = new Set();
  }

  function stop(keepOffset = true) {
    clearTimeout(timer); timer = 0;
    if (playing && keepOffset) offset = Math.min(song?.duration || 0, audioTime());
    silence();
    playing = false;
    updatePlayButton();
  }

  function finish() {
    stop(false);
    offset = song.duration;
    updateTime(offset);
    if (loop) { offset = 0; play(); return; }
    if (nextIndex() >= 0) goNext();
  }

  function seek(sec) {
    if (!song) return;
    const target = Math.max(0, Math.min(song.duration, Number(sec) || 0));
    const wasPlaying = playing;
    if (wasPlaying) { stop(false); }
    offset = target;
    if (wasPlaying) play();
    updateTime(offset);
  }

  function togglePlay() {
    if (!song) { els.file.click(); return; }
    if (playing) stop(); else play();
    showFlash(!playing);
  }

  // ---- 조작부 ----
  function updatePlayButton() {
    els.controls.classList.toggle("playing", playing);
    els.play.setAttribute("aria-label", t(playing ? "pause" : "play")); els.play.title = t(playing ? "pause" : "play");
    els.plList?.querySelector(".pl-item.current")?.classList.toggle("playing-now", playing);
    poke();
  }
  function showFlash(paused) {
    els.flash.innerHTML = paused
      ? '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M8 5.6v12.8c0 .8.9 1.3 1.6.9l10-6.4c.6-.4.6-1.3 0-1.7l-10-6.4C8.9 4.3 8 4.8 8 5.6z"/></svg>';
    els.flash.classList.remove("show"); void els.flash.offsetWidth; els.flash.classList.add("show");
  }
  let shownSec = -1;
  function updateTime(sec) {
    const d = song?.duration || 0;
    const frac = d ? Math.max(0, Math.min(1, sec / d)) : 0;
    els.fill.style.width = `${frac * 100}%`;
    els.thumb.style.left = `${frac * 100}%`;
    const whole = Math.floor(sec);
    if (whole !== shownSec) { shownSec = whole; els.now.textContent = fmtTime(sec); els.progress.setAttribute("aria-valuenow", String(whole)); els.progress.setAttribute("aria-valuetext", fmtTime(sec)); }
  }

  // 진행 막대: 누른 채 끌어서 위치를 옮긴다.
  let scrubbing = false, scrubWasPlaying = false, scrubSec = 0;
  const fracAt = e => { const r = els.progress.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))); };
  els.progress.addEventListener("pointermove", e => {
    if (!song) return;
    const f = fracAt(e);
    els.hover.style.width = `${f * 100}%`;
    els.tip.hidden = false; els.tip.textContent = fmtTime(f * song.duration);
    const r = els.progress.getBoundingClientRect();
    els.tip.style.left = `${Math.max(24, Math.min(r.width - 24, f * r.width))}px`;
    if (scrubbing) { scrubSec = f * song.duration; offset = scrubSec; updateTime(scrubSec); }
  });
  els.progress.addEventListener("pointerleave", () => { if (!scrubbing) els.tip.hidden = true; });
  els.progress.addEventListener("pointerdown", e => {
    if (!song) return;
    e.preventDefault();
    els.progress.setPointerCapture(e.pointerId);
    scrubbing = true; els.progress.classList.add("scrubbing");
    scrubWasPlaying = playing; if (playing) stop();
    scrubSec = fracAt(e) * song.duration; offset = scrubSec; updateTime(scrubSec);
  });
  const endScrub = () => {
    if (!scrubbing) return;
    scrubbing = false; els.progress.classList.remove("scrubbing"); els.tip.hidden = true;
    offset = scrubSec;
    if (scrubWasPlaying) play();
    poke();
  };
  els.progress.addEventListener("pointerup", endScrub);
  els.progress.addEventListener("pointercancel", endScrub);
  els.progress.addEventListener("keydown", e => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); seek(audioTime() + (e.key === "ArrowLeft" ? -5 : 5)); }
  });

  els.play.addEventListener("click", togglePlay);
  els.mute.addEventListener("click", () => { muted = !muted; if (!muted && volume === 0) volume = 50; applyVolume(); });
  els.volume.addEventListener("input", () => {
    volume = Number(els.volume.value) || 0; muted = volume === 0; applyVolume();
    try { localStorage.setItem(VOLUME_KEY, String(volume)); } catch (_) {}
  });
  els.volume.addEventListener("pointerdown", () => els.volume.parentElement.classList.add("dragging"));
  window.addEventListener("pointerup", () => els.volume.parentElement.classList.remove("dragging"));

  // 전체 화면
  const isFull = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  function toggleFull() {
    if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    else (root.requestFullscreen || root.webkitRequestFullscreen)?.call(root);
  }
  function updateFull() {
    const on = isFull();
    els.controls.classList.toggle("is-full", on);
    els.full.setAttribute("aria-label", t(on ? "exitFullscreen" : "fullscreen")); els.full.title = t(on ? "exitFullscreen" : "fullscreen");
  }
  els.full.addEventListener("click", toggleFull);
  document.addEventListener("fullscreenchange", updateFull);
  document.addEventListener("webkitfullscreenchange", updateFull);
  if (!(root.requestFullscreen || root.webkitRequestFullscreen)) els.full.hidden = true;

  // 파일 열기 · 붙여넣기 · 끌어다 놓기
  const openFile = () => { els.file.value = ""; els.file.click(); };
  els.emptyOpen.addEventListener("click", openFile);
  els.file.addEventListener("change", () => addFiles(Array.from(els.file.files || [])));
  const openPaste = () => { els.pasteText.value = ""; els.pasteDialog.showModal(); setTimeout(() => els.pasteText.focus(), 30); };
  els.emptyPaste.addEventListener("click", openPaste);
  els.pasteDialog.addEventListener("close", () => {
    if (els.pasteDialog.returnValue === "apply" && els.pasteText.value.trim()) addText(els.pasteText.value);
    poke();
  });
  window.addEventListener("paste", e => {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const text = e.clipboardData?.getData("text") || "";
    if (/MML@/i.test(text)) { e.preventDefault(); addText(text); }
  });
  let dragDepth = 0;
  window.addEventListener("dragenter", e => { if (e.dataTransfer?.types?.includes("Files")) { dragDepth++; els.drop.hidden = false; } });
  window.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) els.drop.hidden = true; });
  window.addEventListener("dragover", e => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); });
  window.addEventListener("drop", e => {
    e.preventDefault(); dragDepth = 0; els.drop.hidden = true;
    const files = Array.from(e.dataTransfer?.files || []); if (files.length) addFiles(files);
  });

  // 화면을 누르면 재생/일시정지(터치에서 조작부가 숨어 있으면 먼저 보여 주기만 한다), 마우스 더블클릭은 전체 화면.
  let lastTap = 0;
  // 3D 피아노롤: 끌면 시점 회전, 휠·두 손가락으로 확대·축소(끌었을 때는 재생/일시정지로 치지 않는다).
  const touches = new Map();
  let drag = null, pinchDist = 0, orbitSaveTimer = 0;
  const is3d = () => Boolean(renderer) && renderer.style !== "keys";
  const saveOrbitSoon = () => { clearTimeout(orbitSaveTimer); orbitSaveTimer = setTimeout(() => { settings.orbit = renderer.getOrbit(); saveSettings(); }, 300); };
  els.canvas.addEventListener("pointerdown", e => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag = { x: e.clientX, y: e.clientY, moved: false };
    if (touches.size === 2) { const [a, b] = [...touches.values()]; pinchDist = Math.hypot(a.x - b.x, a.y - b.y); }
    if (is3d()) { try { els.canvas.setPointerCapture(e.pointerId); } catch (_) {} }
  });
  els.canvas.addEventListener("pointermove", e => {
    if (!touches.has(e.pointerId) || !drag) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!is3d()) return;
    if (touches.size >= 2) {
      const [a, b] = [...touches.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0 && d > 0) { renderer.zoomBy(pinchDist / d); saveOrbitSoon(); }
      pinchDist = d; drag.moved = true; return;
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true; els.canvas.classList.add("dragging");
    renderer.orbitBy(dx, dy); saveOrbitSoon();
    drag.x = e.clientX; drag.y = e.clientY;
  });
  const endPointer = e => { touches.delete(e.pointerId); if (touches.size < 2) pinchDist = 0; els.canvas.classList.remove("dragging"); };
  els.canvas.addEventListener("pointercancel", e => { endPointer(e); drag = null; });
  els.canvas.addEventListener("wheel", e => {
    if (!is3d()) return;
    e.preventDefault();
    renderer.zoomBy(Math.exp(e.deltaY * 0.0012)); saveOrbitSoon();
  }, { passive: false });
  els.canvas.addEventListener("pointerup", e => {
    const wasDrag = Boolean(drag?.moved) || touches.size > 1;
    endPointer(e);
    if (wasDrag) { if (!touches.size) drag = null; return; }
    drag = null;
    if (e.pointerType !== "mouse" && root.classList.contains("idle")) { poke(); return; }
    // 마우스로 시점을 다루는 방식(3D 롤·스테이지)에서는 화면을 눌러도 재생/일시정지하지 않는다.
    if (is3d()) { poke(); return; }
    const now = performance.now();
    if (e.pointerType === "mouse" && now - lastTap < 280) { lastTap = 0; return; }
    lastTap = now;
    if (e.pointerType === "mouse") { setTimeout(() => { if (lastTap === now) togglePlay(); }, 220); }
    else togglePlay();
  });
  els.canvas.addEventListener("dblclick", e => { e.preventDefault(); lastTap = 0; toggleFull(); });

  // 키보드
  window.addEventListener("keydown", e => {
    if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type !== "range") || els.pasteDialog.open || els.recDialog.open || els.eqDialog.open) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    let handled = true;
    if (e.shiftKey && (k === "N" || k === "n")) { goNext(); e.preventDefault(); poke(); return; }
    if (e.shiftKey && (k === "P" || k === "p")) { goPrev(); e.preventDefault(); poke(); return; }
    if (k === "Escape" && !els.settingsMenu.hidden) { closeSettings(); e.preventDefault(); return; }
    if (k === " " || k === "k" || k === "K") { if (e.target instanceof HTMLButtonElement && k === " ") return; togglePlay(); }
    else if (k === "ArrowLeft" || k === "j" || k === "J") seek(audioTime() - (k === "ArrowLeft" ? 5 : 10));
    else if (k === "ArrowRight" || k === "l" || k === "L") seek(audioTime() + (k === "ArrowRight" ? 5 : 10));
    else if (k === "ArrowUp" || k === "ArrowDown") { volume = Math.max(0, Math.min(100, volume + (k === "ArrowUp" ? 5 : -5))); muted = volume === 0; applyVolume(); try { localStorage.setItem(VOLUME_KEY, String(volume)); } catch (_) {} }
    else if (k === "m" || k === "M") els.mute.click();
    else if (k === "f" || k === "F") toggleFull();
    else if (k === "Home") seek(0);
    else if ((k === "r" || k === "R") && is3d()) { renderer.resetView(); settings.orbit = null; saveSettings(); }
    else if (k === "End") seek(song?.duration || 0);
    else handled = false;
    if (handled) e.preventDefault();
    poke();
  });

  // ---- 조작부 자동 숨김 ----
  let idleTimer = 0, overControls = false;
  function canHide() {
    return Boolean(song) && !scrubbing && !overControls && !els.pasteDialog.open && !els.recDialog.open && !els.eqDialog.open && els.settingsMenu.hidden && els.plPanel.hidden && els.volume.parentElement.classList.contains("dragging") === false
      && !(document.activeElement && els.controls.contains(document.activeElement) && document.activeElement.matches(":focus-visible"));
  }
  function poke() {
    root.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function check() {
      if (canHide()) root.classList.add("idle");
      else idleTimer = setTimeout(check, 800);
    }, IDLE_MS);
  }
  ["pointermove", "pointerdown", "wheel", "touchstart"].forEach(type => window.addEventListener(type, poke, { passive: true }));
  els.controls.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") overControls = true; });
  els.controls.addEventListener("pointerleave", () => { overControls = false; poke(); });
  document.querySelector(".topbar").addEventListener("pointerenter", e => { if (e.pointerType === "mouse") overControls = true; });
  document.querySelector(".topbar").addEventListener("pointerleave", () => { overControls = false; poke(); });

  // ---- 재생목록 ----
  // 항목: { id, name, kind:"file"|"text", type, data(ArrayBuffer|문자열), title, label, span, parsed }
  let playlist = [], currentId = null, mode = "once", shuffleBag = [], history = [];
  try { const m = localStorage.getItem(MODE_KEY); if (["once", "shuffle", "loop"].includes(m)) mode = m; } catch (_) {}
  const curIndex = () => playlist.findIndex(it => it.id === currentId);
  const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  // 새로고침해도 남도록 파일 내용을 IndexedDB에 둔다(실패하면 이번 화면에서만 유지).
  const DB_NAME = "mobibard-theater", STORE = "playlist";
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise(resolve => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (_) { resolve(null); }
      });
    }
    return dbPromise;
  }
  async function dbRun(fn) {
    const d = await db(); if (!d) return null;
    return new Promise(resolve => {
      try {
        const tx = d.transaction(STORE, "readwrite"), st = tx.objectStore(STORE);
        const req = fn(st);
        tx.oncomplete = () => resolve(req && "result" in req ? req.result : null);
        tx.onerror = tx.onabort = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }
  const record = (it, order) => ({ id: it.id, order, name: it.name, kind: it.kind, type: it.type || "", data: it.data, title: it.title, label: it.label, span: it.span, ...(it.instruments ? { instruments: it.instruments } : {}) });
  function saveAll() { dbRun(st => { playlist.forEach((it, i) => st.put(record(it, i))); return null; }); }
  function saveCurrent() { try { if (currentId) localStorage.setItem(CURRENT_KEY, currentId); else localStorage.removeItem(CURRENT_KEY); } catch (_) {} }

  async function addItems(items) {
    const added = [];
    setBusy(t("loadingFile"));
    for (const it of items) {
      try { await parseItem(it); playlist.push(it); added.push(it); }
      catch (err) { toast(`${it.kind === "text" ? t("pasted") : it.name}: ${t("errLoad", shortError(err))}`, "error"); }
    }
    setBusy("");
    if (!added.length) return;
    shuffleBag = []; history = [];
    saveAll();
    renderPlaylist();
    // 듣고 있는 곡이 없으면 처음 추가한 곡을 바로 띄우고, 재생 중이면 목록 끝에 붙이기만 한다.
    if (!playing) await goTo(playlist.indexOf(added[0]), false);
    else toast(t("added", added.length));
  }
  async function addFiles(files) {
    const items = [];
    for (const f of files) items.push({ id: uid(), name: f.name || "", kind: "file", type: f.type || "", data: await f.arrayBuffer() });
    await addItems(items);
  }
  function addText(text, title) { return addItems([{ id: uid(), name: "", kind: "text", type: "", data: String(text), title: title || t("pasted") }]); }

  async function goTo(index, autoplay) {
    const it = playlist[index]; if (!it) return;
    stop(false);
    currentId = it.id; saveCurrent();
    try {
      if (!it.parsed) setBusy(t("loadingFile"));
      const parsed = await parseItem(it);
      setBusy("");
      if (currentId !== it.id) return;
      setSong(parsed);
      renderPlaylist();
      if (autoplay) await play();
    } catch (err) {
      setBusy("");
      toast(t("errLoad", shortError(err)), "error");
      renderPlaylist();
    }
  }

  // 다음 곡: 1회 순차는 끝에서 멈추고, 루프는 처음으로, 셔플은 한 바퀴 다 돌 때까지 겹치지 않게 무작위로 고른다.
  function nextIndex() {
    const n = playlist.length; if (!n) return -1;
    const cur = curIndex();
    if (mode === "shuffle") {
      if (n === 1) return 0;
      if (!shuffleBag.length) {
        const bag = playlist.map((_, i) => i).filter(i => i !== cur);
        for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
        shuffleBag = bag;
      }
      return shuffleBag[0];
    }
    if (cur + 1 < n) return cur + 1;
    return mode === "loop" ? 0 : -1;
  }
  function prevIndex() {
    const n = playlist.length; if (!n) return -1;
    if (mode === "shuffle" && history.length) {
      const id = history[history.length - 1]; const i = playlist.findIndex(it => it.id === id);
      return i;
    }
    const cur = curIndex();
    if (cur > 0) return cur - 1;
    return mode === "loop" ? n - 1 : -1;
  }
  function goNext() {
    const nx = nextIndex(); if (nx < 0) return;
    if (mode === "shuffle") { if (shuffleBag[0] === nx) shuffleBag.shift(); if (currentId) history.push(currentId); }
    goTo(nx, true);
  }
  function goPrev() {
    if (song && audioTime() > 3) { seek(0); return; }
    const pv = prevIndex();
    if (pv < 0) { seek(0); return; }
    if (mode === "shuffle" && history.length) history.pop();
    goTo(pv, true);
  }
  function removeAt(index) {
    const it = playlist[index]; if (!it) return;
    playlist.splice(index, 1);
    dbRun(st => st.delete(it.id));
    shuffleBag = []; history = history.filter(id => id !== it.id);
    if (it.id === currentId) {
      currentId = null; saveCurrent();
      if (playlist.length) goTo(Math.min(index, playlist.length - 1), false); else clearSong();
    }
    saveAll(); renderPlaylist();
  }
  function clearAll() {
    playlist = []; currentId = null; shuffleBag = []; history = [];
    saveCurrent(); dbRun(st => st.clear());
    clearSong(); renderPlaylist();
  }
  function moveItem(from, to) {
    if (from === to || from < 0 || to < 0) return;
    const [it] = playlist.splice(from, 1);
    playlist.splice(to > from ? to - 1 : to, 0, it);
    shuffleBag = [];
    saveAll(); renderPlaylist();
  }

  function setMode(next) {
    mode = next; shuffleBag = []; history = [];
    try { localStorage.setItem(MODE_KEY, mode); } catch (_) {}
    renderPlaylist();
  }

  const DEL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11m0-11l-11 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  let dragFrom = -1;
  function renderPlaylist() {
    const n = playlist.length;
    els.plCount.textContent = n ? t("countSongs", n) : "";
    els.plEmpty.hidden = n > 0;
    els.plClear.disabled = !n;
    document.querySelectorAll(".pl-mode").forEach(b => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
    const frag = document.createDocumentFragment();
    playlist.forEach((it, i) => {
      const li = document.createElement("li");
      li.className = "pl-item"; li.draggable = true; li.dataset.index = String(i);
      const isCur = it.id === currentId;
      if (isCur) li.classList.add("current");
      if (isCur && playing) li.classList.add("playing-now");
      const idx = document.createElement("span"); idx.className = "pl-idx";
      if (isCur) idx.innerHTML = '<span class="pl-eq"><i></i><i></i><i></i></span>'; else idx.textContent = String(i + 1);
      const text = document.createElement("div"); text.className = "pl-text";
      const title = document.createElement("div"); title.className = "pl-title"; title.textContent = it.title || it.name || t("pasted");
      const sub = document.createElement("div"); sub.className = "pl-sub";
      sub.textContent = [it.label, Number.isFinite(it.span) ? fmtTime(settings.lead + it.span + settings.tail) : ""].filter(Boolean).join(" · ");
      text.append(title, sub);
      const del = document.createElement("button"); del.type = "button"; del.className = "pl-del"; del.innerHTML = DEL_ICON;
      del.title = t("remove"); del.setAttribute("aria-label", `${t("remove")}: ${title.textContent}`);
      del.addEventListener("click", e => { e.stopPropagation(); removeAt(i); });
      li.append(idx, text, del);
      li.addEventListener("click", () => { if (isCur && song) togglePlay(); else goTo(i, true); });
      li.addEventListener("dragstart", e => { dragFrom = i; li.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", String(i)); } catch (_) {} });
      li.addEventListener("dragend", () => { dragFrom = -1; els.plList.querySelectorAll(".pl-item").forEach(x => x.classList.remove("dragging", "drop-before", "drop-after")); });
      li.addEventListener("dragover", e => {
        if (dragFrom < 0) return;
        e.preventDefault();
        const r = li.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        els.plList.querySelectorAll(".pl-item").forEach(x => x.classList.remove("drop-before", "drop-after"));
        li.classList.add(after ? "drop-after" : "drop-before");
      });
      li.addEventListener("drop", e => {
        if (dragFrom < 0) return;
        e.preventDefault(); e.stopPropagation();
        const r = li.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        const from = dragFrom; dragFrom = -1;
        moveItem(from, i + (after ? 1 : 0));
      });
      frag.append(li);
    });
    els.plList.replaceChildren(frag);
    updateNavButtons();
  }
  function updateNavButtons() {
    els.prev.disabled = !song;
    els.next.disabled = nextIndex() < 0;
  }

  function togglePlaylist(force) {
    const open = force ?? els.plPanel.hidden;
    els.plPanel.hidden = !open;
    els.playlistBtn.setAttribute("aria-pressed", String(open));
    if (open) { closeSettings(); renderPlaylist(); }
    poke();
  }
  els.playlistBtn.addEventListener("click", () => togglePlaylist());
  els.plClose.addEventListener("click", () => togglePlaylist(false));
  els.plAdd.addEventListener("click", () => { els.file.value = ""; els.file.click(); });
  els.plPaste.addEventListener("click", () => { els.pasteText.value = ""; els.pasteDialog.showModal(); setTimeout(() => els.pasteText.focus(), 30); });
  els.plClear.addEventListener("click", clearAll);
  document.querySelectorAll(".pl-mode").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
  els.prev.addEventListener("click", goPrev);
  els.next.addEventListener("click", goNext);
  els.prev.title = t("prev"); els.prev.setAttribute("aria-label", t("prev"));
  els.next.title = t("next"); els.next.setAttribute("aria-label", t("next"));
  els.playlistBtn.title = t("playlist"); els.playlistBtn.setAttribute("aria-label", t("playlist"));

  async function restorePlaylist() {
    const rows = await dbRun(st => st.getAll());
    if (!Array.isArray(rows) || !rows.length) { renderPlaylist(); return; }
    rows.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    playlist = rows.map(r => ({ id: r.id, name: r.name, kind: r.kind, type: r.type, data: r.data, title: r.title, label: r.label, span: r.span, ...(r.instruments ? { instruments: r.instruments } : {}) }));
    let saved = null; try { saved = localStorage.getItem(CURRENT_KEY); } catch (_) {}
    renderPlaylist();
    if (song) return;
    const i = Math.max(0, playlist.findIndex(it => it.id === saved));
    await goTo(i, false);
  }

  // ---- 다른 페이지(Simple·Player·Editor)에서 넘겨받기 ----
  // 보낸 창이 열어 준 주소에 #handoff=<id> 가 붙어 온다. 같은 출처면 localStorage로, 아니면 postMessage로 받는다.
  const HANDOFF_KEY = "mobibard.theater.handoff";
  function receiveHandoff(restored) {
    const m = /(?:^|[#&])handoff=([\w-]{4,64})/.exec(location.hash || "");
    if (!m) return;
    const id = m[1];
    let done = false;
    const finish = async payload => {
      if (done || !payload) return;
      done = true;
      window.removeEventListener("message", onMessage);
      try { const raw = localStorage.getItem(HANDOFF_KEY); if (raw && JSON.parse(raw)?.id === id) localStorage.removeItem(HANDOFF_KEY); } catch (_) {}
      try { window.history.replaceState(null, "", location.pathname + location.search); } catch (_) {}
      await restored;
      const title = String(payload.title || "").trim() || t("pasted");
      if (payload.kind === "mml" && payload.mml) {
        await addItems([{ id: uid(), name: "", kind: "text", type: "", data: String(payload.mml), title, instruments: Array.isArray(payload.instruments) ? payload.instruments.slice(0, 6) : null }]);
      } else if (payload.kind === "song" && payload.song) {
        await addItems([{ id: uid(), name: "", kind: "song", type: "", data: JSON.stringify({ ...payload.song, title }), title }]);
      }
    };
    const onMessage = e => {
      const d = e.data;
      if (!d || d.type !== "mobitheater:song" || d.id !== id) return;
      if (e.origin !== location.origin && location.origin !== "null") return;
      finish(d.payload);
    };
    window.addEventListener("message", onMessage);
    try { const raw = localStorage.getItem(HANDOFF_KEY); const rec = raw ? JSON.parse(raw) : null; if (rec?.id === id) { finish(rec.payload); return; } } catch (_) {}
    try { window.opener?.postMessage({ type: "mobitheater:ready", id }, location.origin === "null" ? "*" : location.origin); } catch (_) {}
    setTimeout(() => { if (!done) { window.removeEventListener("message", onMessage); toast(t("handoffFail"), "error"); } }, 15000);
  }

  // ---- 자동 플레이 방식: 곡의 악기 구성에 맞는 방식을 하나 고른다 ----
  // 악기 계열(음 수 비율): 건반 · 오르간 · 기타 · 관현악(현 · 관 · 하프) · 신스 · 타악기 · 베이스
  const STYLE_IDS = ["keys", "stage", "pianist", "guitarist", "organ", "foto", "electone"];
  function familyOf(n) {
    if (n.drum) return "drums";
    const gm = Number(n.gm);
    if (Number.isFinite(gm) && gm >= 0) {
      if (gm < 8) return "keyboard";
      if (gm < 16) return "chromatic";
      if (gm < 24) return "organ";
      if (gm < 32) return "guitar";
      if (gm < 40) return "bass";
      if (gm < 80) return "orchestra";
      if (gm < 104) return "synth";
      if (gm < 112) return "guitar";      // 시타르 · 밴조 · 샤미센 · 고토 같은 현악기
      return "drums";
    }
    // MML · Editor 곡: 모비바드 악기 번호
    const P = { 0: "keyboard", 1: "orchestra", 2: "orchestra", 3: "orchestra", 4: "guitar", 5: "guitar", 6: "orchestra", 7: "chromatic", 8: "chromatic", 9: "guitar", 10: "organ", 11: "orchestra", 12: "drums", 13: "drums", 14: "keyboard" };
    return P[n.preset | 0] || "keyboard";
  }
  function recommendStyle(target) {
    const notes = target?.notes || [];
    if (!notes.length) return "keys";
    const count = {};
    for (const n of notes) { const f = familyOf(n); count[f] = (count[f] || 0) + 1; }
    const total = notes.length, melodic = Math.max(1, total - (count.drums || 0));
    const share = f => (count[f] || 0) / melodic;
    const hasDrums = (count.drums || 0) / total > 0.05, hasBass = share("bass") > 0.05;
    const orchestraParts = new Set(notes.filter(n => familyOf(n) === "orchestra").map(n => n.part)).size;
    if (share("guitar") >= 0.45) return "guitarist";                                   // 기타가 이끄는 곡
    if (share("organ") >= 0.4) return hasDrums || hasBass ? "electone" : "organ";      // 오르간: 밴드 반주가 있으면 엘렉톤, 아니면 거리 오르간
    if (share("orchestra") >= 0.4 || orchestraParts >= 3) return "stage";             // 현 · 관이 여럿이면 오케스트라
    if (share("synth") >= 0.3 || (hasDrums && hasBass && share("keyboard") < 0.6)) return "electone";   // 신스 · 밴드 반주
    if (share("keyboard") + share("chromatic") >= 0.6) return hasDrums ? "foto" : "pianist";            // 피아노 독주는 1인칭 피아니스트, 북 · 심벌이 함께면 포토플레이어
    return "keys";
  }
  // 실제로 쓰는 방식: 자동이면 지금 곡에서 고른 방식
  const effectiveStyle = () => (settings.style === "auto" ? recommendStyle(song) : settings.style);
  function syncAutoStyleLabel() {
    const opt = els.setStyle.querySelector('option[value="auto"]');
    if (!opt) return;
    const pick = { keys: "styleKeys", stage: "styleStage", pianist: "stylePianist", guitarist: "styleGuitarist", organ: "styleOrgan", foto: "styleFoto", electone: "styleElectone" }[recommendStyle(song)];
    opt.textContent = song ? `${t("styleAuto")} (${t(pick)})` : t("styleAuto");
  }

  // ---- 설정 메뉴 ----
  function closeSettings() { els.settingsMenu.hidden = true; els.settingsBtn.setAttribute("aria-expanded", "false"); }
  function syncSettingsInputs() {
    els.setNoteSpeed.value = String(settings.noteSpeed);
    els.setKeyRange.value = settings.keys;
    els.setRes.value = settings.res;
    els.setStyle.value = settings.style;
    syncAutoStyleLabel();
    els.viewRow.hidden = effectiveStyle() === "keys";
    els.setCamera.value = settings.camera;
    els.cameraRow.hidden = effectiveStyle() === "keys";
    els.setLead.value = String(settings.lead);
    els.setTail.value = String(settings.tail);
  }
  // 언어: 고르면 저장하고 다시 불러온다(재생목록·설정은 그대로 남는다).
  [["ko", "한국어"], ["ja", "日本語"], ["en", "English"], ["zh-CN", "简体中文"], ["zh-TW", "繁體中文"]].forEach(([v, label]) => {
    const o = document.createElement("option"); o.value = v; o.textContent = label; els.setLanguage.appendChild(o);
  });
  els.setLanguage.value = lang;
  els.setLanguage.addEventListener("change", () => {
    const next = els.setLanguage.value;
    if (next === lang) return;
    try { localStorage.setItem(LANG_KEY, next); } catch (_) {}
    stop(false);
    const url = new URL(location.href); url.searchParams.delete("lang"); url.hash = "";
    location.replace(url.href);
  });
  NOTE_SPEEDS.forEach(v => {
    const o = document.createElement("option");
    o.value = String(v); o.textContent = v === 1 ? `1× (${t("normal")})` : `${v}×`;
    els.setNoteSpeed.appendChild(o);
  });
  for (const [v, key] of [["auto", "styleAuto"], ["keys", "styleKeys"], ["stage", "styleStage"], ["pianist", "stylePianist"], ["guitarist", "styleGuitarist"], ["organ", "styleOrgan"], ["foto", "styleFoto"], ["electone", "styleElectone"]]) {
    const o = document.createElement("option"); o.value = v; o.textContent = t(key); els.setStyle.appendChild(o);
  }
  // 화면 해상도: 기본은 자동(원본에서 시작해 40fps 아래로 떨어지면 낮춘다)
  for (const [v, label] of [["auto", t("resAuto")], ["native", t("resNative")], ["2160", "4K (2160p)"], ["1440", "QHD (1440p)"], ["1080", "FHD (1080p)"], ["720", "HD (720p)"]]) {
    const o = document.createElement("option"); o.value = v; o.textContent = label; els.setRes.appendChild(o);
  }
  els.setRes.addEventListener("change", () => {
    settings.res = RES_MODES.includes(els.setRes.value) ? els.setRes.value : "auto";
    saveSettings(); renderer?.setResolution?.(settings.res);
  });
  renderer?.setResolution?.(settings.res);
  var appliedStyle = null;   // var: 곡을 먼저 불러와도(이 줄보다 앞서 applyStyle이 불려도) 쓸 수 있게
  function applyStyle() {
    const style = effectiveStyle();
    // 자동에서 곡이 바뀌어 방식이 달라지면 그 방식의 기본 시점에서 시작한다
    if (appliedStyle && appliedStyle !== style) settings.orbit = null;
    appliedStyle = style;
    renderer?.setStyle(style);
    if (style !== "keys" && settings.orbit) renderer?.setOrbit(settings.orbit);
    root.classList.toggle("view3d", style !== "keys");
    els.viewRow.hidden = style === "keys";
    els.cameraRow.hidden = style === "keys";
    renderer?.setCameraMode?.(settings.camera);
    syncAutoStyleLabel();
    // 스테이지·1인칭 피아니스트는 떨어지는 노트를 그리지 않으므로 건반 범위·노트 속도는 숨긴다.
    const noNotes = style !== "keys";
    els.setKeyRange.closest(".menu-row").hidden = noNotes;
    els.setNoteSpeed.closest(".menu-row").hidden = noNotes;
  }
  // 카메라 연출(기본: 자동 연출): 고정(지금처럼 직접 조작) / 자동 연출(곡 흐름에 맞춰 각도를 옮겨 다닌다). 자동이어도 끌어서 시점을 덧붙일 수 있다.
  for (const [v, key] of [["fixed", "cameraFixed"], ["auto", "cameraAuto"]]) {
    const o = document.createElement("option"); o.value = v; o.textContent = t(key); els.setCamera.appendChild(o);
  }
  els.setCamera.addEventListener("change", () => {
    settings.camera = els.setCamera.value === "auto" ? "auto" : "fixed";
    saveSettings(); renderer?.setCameraMode?.(settings.camera);
  });
  els.setStyle.addEventListener("change", () => {
    const v = els.setStyle.value;
    settings.style = ["auto", "stage", "pianist", "guitarist", "organ", "foto", "electone"].includes(v) ? v : "keys";
    settings.orbit = null;   // 방식을 바꾸면 시점은 그 방식의 기본 시점에서 시작한다
    saveSettings(); applyStyle();
  });
  document.getElementById("soundfontBtn")?.addEventListener("click", () => { closeSettings(); window.MobibardSoundStack?.openDialog?.(); });
  // 버튼에는 Editor처럼 지금 가장 위에 있는(우선 적용되는) 사운드폰트 이름을 보여 준다.
  function updateSoundfontLabel() {
    const btn = document.getElementById("soundfontBtn"); if (!btn) return;
    const stack = window.MobibardSoundStack;
    const main = stack?.loaded ? stack.mainFont?.() : null;
    const name = main?.name || t("soundfontOpen");
    btn.textContent = name; btn.title = name;
  }
  window.MobibardSoundStack?.onChange?.(updateSoundfontLabel);
  window.MobibardSoundStack?.ready?.().then(updateSoundfontLabel, () => {});
  // ---- 이퀄라이저 화면 ----
  const eqSliders = [];
  const eqFreqLabel = f => (f >= 1000 ? `${f / 1000}k` : String(f));
  function eqRebuildOptions() {
    els.eqPreset.textContent = "";
    for (const key of Object.keys(EQ_LABEL)) {
      if (key === "custom") continue;
      const o = document.createElement("option"); o.value = key; o.textContent = t(EQ_LABEL[key]); els.eqPreset.appendChild(o);
    }
    if (eqUser.length) {
      const g = document.createElement("optgroup"); g.label = t("eqMine");
      for (const p of eqUser) { const o = document.createElement("option"); o.value = `u:${p.id}`; o.textContent = p.name; g.appendChild(o); }
      els.eqPreset.appendChild(g);
    }
    const o = document.createElement("option"); o.value = "custom"; o.textContent = t("eqCustom"); o.hidden = true; els.eqPreset.appendChild(o);
  }
  eqRebuildOptions();
  EQ_FREQS.forEach((f, i) => {
    const wrap = document.createElement("div"); wrap.className = "eq-band";
    const out = document.createElement("output");
    const input = document.createElement("input");
    input.type = "range"; input.min = String(-EQ_MAX); input.max = String(EQ_MAX); input.step = "1"; input.value = "0";
    input.setAttribute("aria-label", t("eqBand", eqFreqLabel(f) + "Hz"));
    const label = document.createElement("span"); label.textContent = eqFreqLabel(f);
    input.addEventListener("input", () => { eqState.gains[i] = Number(input.value); eqApply(); });
    input.addEventListener("dblclick", () => { eqState.gains[i] = 0; eqApply(); });
    wrap.append(out, input, label); els.eqBands.appendChild(wrap); eqSliders.push({ input, out });
  });
  let eqShown = "";
  function eqSyncUi() {
    eqState.gains.forEach((v, i) => { eqSliders[i].input.value = String(v); eqSliders[i].out.textContent = v > 0 ? `+${v}` : String(v); });
    const preset = eqPresetOf(eqState.gains);
    els.eqPreset.value = preset;
    // 내 프리셋을 고르면 이름칸에 그 이름을 채워 둔다(같은 이름으로 저장하면 덮어쓰기). 직접 쓰는 중인 이름은 건드리지 않는다.
    if (preset !== eqShown && preset.startsWith("u:")) els.eqName.value = eqPresetName(preset);
    eqShown = preset;
    const builtin = preset in EQ_PRESETS;
    els.eqSave.disabled = builtin || !els.eqName.value.trim();
    els.eqDelete.hidden = !preset.startsWith("u:");
    const label = eqPresetName(preset) || t("eqCustom");
    els.eqBtn.title = `${t("eq")} · ${label}`; els.eqBtn.setAttribute("aria-label", els.eqBtn.title);
    els.eqBtn.setAttribute("aria-pressed", String(preset !== "off"));
  }
  function eqApply() {
    eqSyncUi(); eqSave();
    if (eqLive) eqLive.apply(eqState.gains, true);
  }
  els.eqPreset.addEventListener("change", () => {
    const v = els.eqPreset.value;
    const p = v.startsWith("u:") ? eqUser.find(x => `u:${x.id}` === v)?.gains : EQ_PRESETS[v];
    if (p) eqState.gains = p.slice();
    eqApply();
  });
  function eqSavePreset() {
    const name = els.eqName.value.trim().slice(0, EQ_NAME_MAX);
    if (!name || eqPresetOf(eqState.gains) in EQ_PRESETS) return;
    const same = eqUser.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (same) same.gains = eqState.gains.slice();
    else if (eqUser.length < EQ_USER_MAX) eqUser.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name, gains: eqState.gains.slice() });
    else return;
    eqUserSave(); eqRebuildOptions(); eqShown = ""; eqSyncUi();
  }
  els.eqSave.addEventListener("click", eqSavePreset);
  els.eqName.addEventListener("input", eqSyncUi);
  els.eqName.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); eqSavePreset(); } });
  els.eqDelete.addEventListener("click", () => {
    const key = eqPresetOf(eqState.gains); if (!key.startsWith("u:")) return;
    eqUser = eqUser.filter(p => `u:${p.id}` !== key);
    eqUserSave(); eqRebuildOptions(); els.eqName.value = ""; eqShown = ""; eqSyncUi();
  });
  els.eqReset.addEventListener("click", () => { eqState.gains = EQ_PRESETS.off.slice(); eqApply(); });
  els.eqBtn.addEventListener("click", () => { closeSettings(); eqSyncUi(); els.eqDialog.showModal(); poke(); });
  let eqDownOutside = false;
  const outsideEq = e => {
    if (e.target !== els.eqDialog) return false;
    const r = els.eqDialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  els.eqDialog.addEventListener("pointerdown", e => { eqDownOutside = outsideEq(e); });
  els.eqDialog.addEventListener("click", e => { const ok = eqDownOutside && outsideEq(e); eqDownOutside = false; if (ok) els.eqDialog.close(); });
  els.eqDialog.addEventListener("close", () => poke());
  eqSyncUi();
  els.viewReset.addEventListener("click", () => { renderer?.resetView(); settings.orbit = null; saveSettings(); });
  for (const [v, key] of [["auto", "keyAuto"], ["full", "keyFull"]]) {
    const o = document.createElement("option"); o.value = v; o.textContent = t(key); els.setKeyRange.appendChild(o);
  }
  els.setKeyRange.addEventListener("change", () => {
    settings.keys = els.setKeyRange.value === "full" ? "full" : "auto"; saveSettings();
    renderer?.setFullKeyboard(settings.keys === "full");
  });
  els.settingsBtn.title = t("settings"); els.settingsBtn.setAttribute("aria-label", t("settings"));
  els.settingsBtn.addEventListener("click", () => {
    const open = els.settingsMenu.hidden;
    els.settingsMenu.hidden = !open; els.settingsBtn.setAttribute("aria-expanded", String(open));
    if (open) { syncSettingsInputs(); if (!els.plPanel.hidden) togglePlaylist(false); }
    poke();
  });
  document.addEventListener("pointerdown", e => {
    if (!els.settingsMenu.hidden && !els.settingsMenu.contains(e.target) && !els.settingsBtn.contains(e.target)) closeSettings();
  });
  els.setNoteSpeed.addEventListener("change", () => {
    settings.noteSpeed = Number(els.setNoteSpeed.value) || 1; saveSettings();
    renderer?.setLookahead(BASE_LOOKAHEAD / settings.noteSpeed);
  });
  for (const [input, key] of [[els.setLead, "lead"], [els.setTail, "tail"]]) {
    input.addEventListener("change", () => {
      const v = Math.max(0, Math.min(30, Math.round((Number(input.value) || 0) * 10) / 10));
      input.value = String(v);
      if (settings[key] === v) return;
      settings[key] = v; saveSettings();
      retime();
    });
  }

  // ---- MP4 영상 만들기 ----
  const REC_KEY = "mobibard.theater.record";
  const rec = { res: "fhd", ratio: "16:9", fps: 60, quality: "standard", audio: "standard", intro: 0, blurColor: "#000000", bgHue: "", bgTone: "" };
  try { const v = JSON.parse(localStorage.getItem(REC_KEY) || "null"); if (v) for (const k of Object.keys(rec)) if (v[k] != null) rec[k] = k === "fps" ? Number(v[k]) : String(v[k]); } catch (_) {}
  let recording = null, lastVideo = null;
  const fillSelect = (sel, items, value) => {
    sel.replaceChildren(...items.map(([v, label]) => { const o = document.createElement("option"); o.value = String(v); o.textContent = label; return o; }));
    sel.value = String(value);
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  };
  fillSelect(els.recRes, [["hd", "HD 720p"], ["fhd", "FHD 1080p"], ["qhd", "QHD 1440p"], ["uhd", "4K 2160p"]], rec.res);
  // 화면 비율: 가로형 5개 · 세로형 5개(서로 짝)
  const RATIO_HINT = { "16:9": "YouTube", "21:9": "", "18:9": "", "4:3": "", "5:4": "", "9:16": "Shorts", "9:21": "", "9:18": "", "3:4": "", "4:5": "Instagram" };
  (() => {
    const R = window.MobiTheaterRecorder?.RATIOS || { landscape: ["16:9"], portrait: ["9:16"] };
    els.recRatio.replaceChildren(...["landscape", "portrait"].map(kind => {
      const g = document.createElement("optgroup"); g.label = t(kind);
      for (const r of R[kind]) { const o = document.createElement("option"); o.value = r; o.textContent = RATIO_HINT[r] ? `${r} (${RATIO_HINT[r]})` : r; g.append(o); }
      return g;
    }));
    els.recRatio.value = rec.ratio;
    if (els.recRatio.selectedIndex < 0) els.recRatio.value = "16:9";
  })();
  fillSelect(els.recFps, [[30, "30fps"], [60, "60fps"]], rec.fps);
  fillSelect(els.recQuality, [["high", t("qualityHigh")], ["standard", t("qualityStandard")], ["small", t("qualitySmall")]], rec.quality);
  fillSelect(els.recAudio, [["standard", t("audioStandard")], ["high", t("audioHigh")], ["none", t("audioNone")]], rec.audio);
  fillSelect(els.recIntro, [[0, t("introNone")], [3, t("introSec", 3)], [4, t("introSec", 4)], [5, t("introSec", 5)]], rec.intro);

  // 인트로: 커버 이미지(이번 화면에서만 기억) · 제목 · 설명
  let introCover = null, introCoverUrl = "", introFor = null;
  const introData = () => ({ duration: Number(els.recIntro.value) || 0, cover: introCover, blurColor: rec.blurColor, title: els.recIntroTitle.value, desc: els.recIntroDesc.value });
  // 인트로 블러 배경색: 검정(기본) + 추천 3색(추천 순). 흰 글씨가 잘 보이도록 어두운 색만 둔다.
  // 블러 배경색 = 색상(흰색 + 원색 6가지, 60°씩) × 톤(어두운 순 → 밝은 순 5단계).
  // 색상 줄 순서: [자동] [흰색] [원색 6가지]. 흰색(무채색)을 고르면 톤 5단계가 검정 → 흰색이 된다.
  // 각 줄 맨 왼쪽의 [자동]은 커버 이미지가 있을 때만 켜지고, 이미지의 주된 색상 · 밝기를 따른다.
  const BLUR_TONES = [[45, 8], [52, 17], [44, 32], [65, 48], [70, 64]];   // [채도 %, 밝기 %]
  const GRAY_L = [4, 25, 50, 75, 96];   // 흰색(무채색)일 때 톤별 밝기 %: 검정 → 흰색
  const WHITE = "w";                    // 흰색(무채색) 저장값. 원색은 "0"~"5"
  const HUE_VALUES = [WHITE, "0", "1", "2", "3", "4", "5"];   // 자동 다음 칸부터의 순서
  const hslHex = (h, s, l) => {
    s /= 100; l /= 100;
    const f = n => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l), c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, "0"); };
    return "#" + f(0) + f(8) + f(4);
  };
  const toRgbHsl = hex => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || ""), v = m ? parseInt(m[1], 16) : 0;
    const r = (v >> 16 & 255) / 255, g = (v >> 8 & 255) / 255, b = (v & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    let h = 240; if (mx - mn > 0.02) { const d = mx - mn; h = mx === r ? ((g - b) / d + 6) % 6 * 60 : mx === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60; }
    return { h, l, gray: mx - mn <= 0.02 };
  };
  const nearestTone = (l, gray) => { const L = gray ? GRAY_L : BLUR_TONES.map(tt => tt[1]); return L.reduce((bi, v, i) => Math.abs(v - l * 100) < Math.abs(L[bi] - l * 100) ? i : bi, 0); };
  // 커버 이미지 분석: 작게 줄여 주된 색상(채도 무게 막대그래프)과 전체 평균 밝기를 잡는다
  let coverTone = null;   // { h, l } 또는 null
  const analyzeCover = img => {
    try {
      const cv = document.createElement("canvas"); cv.width = cv.height = 32;
      const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(img, 0, 0, 32, 32);
      const d = cx.getImageData(0, 0, 32, 32).data;
      // 10°씩 36칸 색상 막대그래프(채도가 높을수록 무게)에서 가장 큰 칸과 양옆 칸의 평균을 주된 색상으로 본다
      const bins = new Float64Array(36); let sl = 0, ss = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, c = mx - mn;
        sl += l; n++; ss += c / Math.max(1e-6, 1 - Math.abs(2 * l - 1));
        if (c < 0.06) continue;
        const hd = (mx === r ? ((g - b) / c + 6) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4) * 60;
        bins[Math.floor(hd / 10) % 36] += c * c;
      }
      let bi = -1, bv = 0;
      for (let i = 0; i < 36; i++) { const v = bins[(i + 35) % 36] * 0.5 + bins[i] + bins[(i + 1) % 36] * 0.5; if (v > bv) { bv = v; bi = i; } }
      let h = 240;
      if (bi >= 0) { let sx = 0, sy = 0; for (const k of [bi - 1, bi, bi + 1]) { const j = (k + 36) % 36, a = (j + 0.5) * 10 * Math.PI / 180; sx += Math.cos(a) * bins[j]; sy += Math.sin(a) * bins[j]; } h = (Math.atan2(sy, sx) * 180 / Math.PI + 360) % 360; }
      // 색이 거의 없는(흑백) 이미지는 자동 색상이 흰색(무채색)을 고른다
      return { h, l: n ? sl / n : 0.2, s: n ? ss / n : 0.5, gray: bi < 0 || (n ? ss / n : 0.5) < 0.08 };
    } catch (_) { return null; }
  };
  // 저장값 읽기(예전 한 가지 색 방식이면 가장 가까운 톤 · 색상으로 옮긴다)
  {
    const okH = v => v === "auto" || HUE_VALUES.includes(v), okT = v => v === "auto" || (+v >= 0 && +v < BLUR_TONES.length && v !== "");
    if (!okH(rec.bgHue) || !okT(rec.bgTone)) {
      const { h, l, gray } = toRgbHsl(rec.blurColor);
      rec.bgHue = gray ? WHITE : String(Math.round(h / 60) % 6); rec.bgTone = String(nearestTone(l, gray));
    }
  }
  // 지금 색상: 각도(0~359) 또는 흰색(무채색)이면 null
  const curHue = () => (rec.bgHue === "auto" ? (coverTone ? (coverTone.gray ? null : coverTone.h) : 240) : rec.bgHue === WHITE ? null : +rec.bgHue * 60);
  const curTone = () => (rec.bgTone === "auto" ? (coverTone ? nearestTone(coverTone.l, curHue() === null) : 0) : +rec.bgTone);
  const blurHexOf = (h, tone) => (h === null ? hslHex(0, 0, GRAY_L[tone]) : hslHex(h, BLUR_TONES[tone][0], BLUR_TONES[tone][1]));
  const hueSwatchHex = h => (h === null ? "#f2f2f2" : hslHex(h, 65, 49));   // 색상 줄 칸은 알아보기 쉬운 산뜻한 톤으로
  // 자동 톤은 준비된 6단계와 상관없이 커버 이미지의 실제 평균 채도 · 밝기를 그대로 쓴다(너무 칙칙하거나 하얗게 날아가지 않게만 막는다)
  const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
  const autoSL = () => (curHue() === null ? [0, Math.round(clampN(coverTone.l * 100, 4, 96))] : [Math.round(clampN(coverTone.s * 100, 22, 85)), Math.round(clampN(coverTone.l * 100, 6, 70))]);
  const curHex = () => (rec.bgTone === "auto" && coverTone ? hslHex(curHue() ?? 0, ...autoSL()) : blurHexOf(curHue(), curTone()));
  const updateBlurColor = () => { rec.blurColor = curHex(); };
  const hueNames = () => t("hueNames").split("|"), toneNames = () => t("toneNames").split("|"), grayNames = () => t("grayNames").split("|");
  const mkSwatchRow = (labelKey, n, onPick) => {
    const row = document.createElement("span"); row.className = "rec-swatch-row";
    const lab = document.createElement("span"); lab.className = "rec-swatch-label"; lab.dataset.i18n = labelKey; lab.textContent = t(labelKey);
    const box = document.createElement("span"); box.className = "rec-swatches"; box.setAttribute("role", "radiogroup");
    const list = Array.from({ length: n + 1 }, (_, i) => {   // 0번 = 자동
      const b = document.createElement("button"); b.type = "button"; b.className = "rec-swatch" + (i === 0 ? " auto" : ""); b.setAttribute("role", "radio");
      b.addEventListener("click", () => { onPick(i === 0 ? "auto" : String(i - 1)); updateBlurColor(); try { localStorage.setItem(REC_KEY, JSON.stringify(rec)); } catch (_) {} syncSwatches(); drawIntroPreview(); });
      box.append(b); return b;
    });
    row.append(lab, box); els.recBlurBg.append(row);
    return list;
  };
  els.recBlurBg.removeAttribute("role"); els.recBlurBg.className = "rec-swatch-grid";
  const hueBtns = mkSwatchRow("blurHue", HUE_VALUES.length, v => { rec.bgHue = v === "auto" ? v : HUE_VALUES[+v]; });   // 색상을 먼저(윗줄), 그 아래 톤
  const toneBtns = mkSwatchRow("blurTone", BLUR_TONES.length, v => { rec.bgTone = v; });
  let analyzedFor = null;
  const syncSwatches = () => {
    if (introCover !== analyzedFor) { analyzedFor = introCover; coverTone = introCover ? analyzeCover(introCover) : null; }
    // 커버를 빼면 자동이던 줄은 지금 보이는 색에 가장 가까운 칸으로 옮겨 둔다
    if (!coverTone) {
      if (rec.bgHue === "auto") rec.bgHue = curHue() === null ? WHITE : String(Math.round(curHue() / 60) % 6);
      if (rec.bgTone === "auto") rec.bgTone = String(curTone());
    }
    updateBlurColor();
    const hn = hueNames(), H = curHue(), tn = H === null ? grayNames() : toneNames(), on = Boolean(coverTone);
    const setAuto = (b, checked) => { b.disabled = !on; b.title = t("blurAuto"); b.setAttribute("aria-label", b.title); b.setAttribute("aria-checked", String(checked)); };
    setAuto(toneBtns[0], rec.bgTone === "auto"); setAuto(hueBtns[0], rec.bgHue === "auto");
    if (on) { toneBtns[0].style.background = hslHex(H ?? 0, ...autoSL()); hueBtns[0].style.background = hueSwatchHex(coverTone.gray ? null : coverTone.h); }
    else { toneBtns[0].style.background = ""; hueBtns[0].style.background = ""; }
    toneBtns.slice(1).forEach((b, i) => { b.style.background = blurHexOf(H, i); b.title = tn[i] || ""; b.setAttribute("aria-label", b.title); b.setAttribute("aria-checked", String(rec.bgTone === String(i))); });
    hueBtns.slice(1).forEach((b, i) => { const v = HUE_VALUES[i]; b.style.background = hueSwatchHex(v === WHITE ? null : +v * 60); b.title = hn[i] || ""; b.setAttribute("aria-label", b.title); b.setAttribute("aria-checked", String(rec.bgHue === v)); });
  };
  syncSwatches();
  // 미리보기는 실제 시어터 화면 위에 그린다(작은 렌더러를 하나 두고 다시 쓴다).
  let previewGl = null;
  function previewBase(pw, ph, time) {
    if (!previewGl || previewGl.w !== pw || previewGl.h !== ph || previewGl.song !== song || previewGl.keys !== settings.keys || previewGl.style !== effectiveStyle()) {
      previewGl?.r?.dispose?.();
      const canvas = document.createElement("canvas"); canvas.width = pw; canvas.height = ph;
      const r = window.MobiTheaterRenderer.create(canvas, { size: [pw, ph], preserveDrawingBuffer: true });
      if (!r) { previewGl = null; return null; }
      r.setFullKeyboard(settings.keys === "full"); r.setStyle(effectiveStyle()); r.setNotes(song?.notes || [], song?.pedals || null);
      previewGl = { r, canvas, w: pw, h: ph, song, keys: settings.keys, style: effectiveStyle() };
    }
    previewGl.r.setLookahead(BASE_LOOKAHEAD / settings.noteSpeed);
    if (effectiveStyle() !== "keys") previewGl.r.setOrbit(renderer?.getOrbit?.() || settings.orbit || {});
    if (previewGl.r.getCameraMode?.() !== settings.camera) previewGl.r.setCameraMode?.(settings.camera);
    for (let i = 0; i < 3; i++) previewGl.r.render(time - 0.1 + i * 0.05, false, { now: time, dt: 0.05 });
    return previewGl.canvas;
  }
  function drawIntroPreview() {
    const R = window.MobiTheaterRecorder; if (!R || els.recIntroBox.hidden) return;
    const [vw, vh] = R.dimensions(rec.res, rec.ratio);
    const k = Math.min(384 / vw, 170 / vh);
    const c = els.recIntroPreview;
    // 화면에 보이는 크기의 2배로 그려 또렷하게 보여 준다(모든 크기가 화면 비율에 맞춰 늘어나므로 영상과 같은 모양).
    const pw = Math.max(2, Math.round(vw * k * 2)), ph = Math.max(2, Math.round(vh * k * 2));
    c.width = pw; c.height = ph; c.style.width = `${Math.round(pw / 2)}px`; c.style.height = `${Math.round(ph / 2)}px`;
    const d = introData();
    const at = Math.max(1.4, d.duration / 2);
    const pad = Math.max(0, d.duration - settings.lead);
    const base = previewBase(pw, ph, at - pad);
    const cctx = c.getContext("2d");
    cctx.fillStyle = "#05060c"; cctx.fillRect(0, 0, pw, ph);
    if (base) cctx.drawImage(base, 0, 0);
    R.drawIntro(cctx, pw, ph, at, d, base);
  }
  function updateIntroUi() {
    rec.intro = Number(els.recIntro.value) || 0;
    els.recIntroBox.hidden = !rec.intro;
    els.recCoverImg.hidden = !introCover; els.recCoverLabel.hidden = Boolean(introCover);
    els.recCoverBtn.classList.toggle("has-image", Boolean(introCover));
    els.recCoverClear.hidden = !introCover;
    syncSwatches();
    drawIntroPreview();
  }
  els.recIntro.addEventListener("change", () => { updateEstimate(); updateIntroUi(); });
  els.recCoverBtn.addEventListener("click", () => { els.recCoverInput.value = ""; els.recCoverInput.click(); });
  els.recCoverInput.addEventListener("change", async () => {
    const file = els.recCoverInput.files?.[0]; if (!file) return;
    try {
      const bmp = await createImageBitmap(file);
      introCover?.close?.(); introCover = bmp;
      if (introCoverUrl) URL.revokeObjectURL(introCoverUrl);
      introCoverUrl = URL.createObjectURL(file); els.recCoverImg.src = introCoverUrl;
    } catch (err) { toast(t("errLoad", shortError(err)), "error"); }
    updateIntroUi();
  });
  els.recCoverClear.addEventListener("click", () => {
    introCover?.close?.(); introCover = null;
    if (introCoverUrl) { URL.revokeObjectURL(introCoverUrl); introCoverUrl = ""; }
    els.recCoverImg.removeAttribute("src"); updateIntroUi();
  });
  let introTimer = 0;
  [els.recIntroTitle, els.recIntroDesc].forEach(el => el.addEventListener("input", () => { clearTimeout(introTimer); introTimer = setTimeout(drawIntroPreview, 120); }));
  const fmtBytes = b => b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
  function updateEstimate() {
    rec.res = els.recRes.value; rec.ratio = els.recRatio.value || "16:9"; rec.fps = Number(els.recFps.value); rec.intro = Number(els.recIntro.value) || 0; rec.quality = els.recQuality.value; rec.audio = els.recAudio.value;
    try { localStorage.setItem(REC_KEY, JSON.stringify(rec)); } catch (_) {}
    const d = (song?.duration || 0) + (rec.intro ? Math.max(0, rec.intro - settings.lead) : 0);
    const [w, h] = window.MobiTheaterRecorder?.dimensions(rec.res, rec.ratio) || [0, 0];
    els.recEstimate.textContent = t("estimate2", `${w}×${h}`, fmtBytes(window.MobiTheaterRecorder?.estimateBytes(rec, d) || 0), fmtTime(d));
    els.recEstimate.classList.remove("rec-warn");
    els.recStart.disabled = false;
    const key = `${rec.res}|${rec.ratio}|${rec.fps}|${rec.quality}`;
    updateEstimate.key = key;
    window.MobiTheaterRecorder?.canEncode(rec.res, rec.ratio, rec.fps, rec.quality).then(ok => {
      if (updateEstimate.key !== key || ok) return;
      els.recEstimate.textContent = `${w}×${h} · ${t("recNoCodec")}`;
      els.recEstimate.classList.add("rec-warn");
      els.recStart.disabled = true;
    });
  }
  [els.recRes, els.recRatio, els.recFps, els.recQuality, els.recAudio].forEach(sel => sel.addEventListener("change", updateEstimate));
  [els.recRes, els.recRatio].forEach(sel => sel.addEventListener("change", () => drawIntroPreview()));
  function setRecUi(state) {
    const busy = state === "busy";
    els.recOptions.hidden = state !== "idle";
    els.recProgress.hidden = state === "idle";
    els.recStart.hidden = busy || state === "failed";
    els.recStart.textContent = state === "done" ? t("recSaveAgain") : t("recStart");
    els.recCancel.textContent = busy || state === "idle" ? t("cancel") : t("close");
  }
  function openRecord() {
    if (!song) { toast(t("noSong")); return; }
    if (!window.MobiTheaterRecorder?.supported()) { toast(t("recUnsupported"), "error"); return; }
    stop();
    els.recSong.textContent = song.title;
    lastVideo = null;
    // 인트로 제목은 곡이 바뀌면 곡 제목으로 다시 채운다.
    if (introFor !== song) { els.recIntroTitle.value = song.title; introFor = song; }
    setRecUi("idle"); updateEstimate();
    updateIntroUi();
    els.recDialog.showModal();
  }
  function saveVideo() {
    if (!lastVideo) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(lastVideo.blob); a.download = lastVideo.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
  }
  async function startRecord() {
    if (lastVideo) { saveVideo(); return; }
    if (!song || recording) return;
    const target = song;
    recording = { cancelled: false };
    setRecUi("busy");
    els.recBar.value = 0; els.recStatus.textContent = t("recAudioStage");
    // 미리보기 캔버스도 고른 비율로 맞춘다.
    const [vw, vh] = window.MobiTheaterRecorder.dimensions(rec.res, rec.ratio);
    const pScale = Math.min(384 / vw, 230 / vh);
    els.recPreview.width = Math.max(2, Math.round(vw * pScale)); els.recPreview.height = Math.max(2, Math.round(vh * pScale));
    const pctx = els.recPreview.getContext("2d");
    pctx.fillStyle = "#000"; pctx.fillRect(0, 0, els.recPreview.width, els.recPreview.height);
    try {
      if (!bank) { els.recStatus.textContent = t("loadingBank"); await loadBank(); }
      await stackReady();
      const result = await window.MobiTheaterRecorder.record({
        song: target, res: rec.res, ratio: rec.ratio, fps: rec.fps, intro: rec.intro ? introData() : null, leadIn: settings.lead, quality: rec.quality, audio: rec.audio,
        lookahead: BASE_LOOKAHEAD / settings.noteSpeed, fullKeyboard: settings.keys === "full", style: effectiveStyle(), orbit: effectiveStyle() !== "keys" ? (renderer?.getOrbit?.() || null) : null, camera: settings.camera,
        buildAudioGraph: (off, reuse) => buildOfflineGraph(off, reuse),
        signal: recording,
        onProgress: p => {
          if (p.stage === "audio") { els.recStatus.textContent = t("recAudioStage2", Math.floor((p.frac || 0) * 100)); els.recBar.value = 0.15 * (p.frac || 0); return; }
          els.recBar.value = 0.15 + 0.85 * p.frac;
          els.recStatus.textContent = t("recVideoStage", Math.floor(p.frac * 100), fmtTime(Math.ceil(p.eta || 0)));
        },
        onPreview: c => { try { pctx.drawImage(c, 0, 0, els.recPreview.width, els.recPreview.height); } catch (_) {} },
      });
      const safe = String(target.title || "mobitheater").replace(/[\\/:*?"<>|]+/g, "_").trim() || "mobitheater";
      lastVideo = { blob: result.blob, name: `${safe}_${rec.res === "uhd" ? "4k" : rec.res}_${rec.ratio.replace(":", "x")}_${rec.fps}fps.mp4` };
      els.recBar.value = 1;
      const notes = [t("recDone", lastVideo.name, fmtBytes(result.blob.size))];
      if (result.audioKind === "opus") notes.push(t("recOpus"));
      if (result.audioMissing) notes.push(t("recNoAudio"));
      els.recStatus.textContent = notes.join(" ");
      setRecUi("done");
      saveVideo();
    } catch (err) {
      if (err?.code === "cancelled") els.recStatus.textContent = t("recCancelled");
      else if (err?.code === "no-video-codec") els.recStatus.textContent = t("recNoCodec");
      else els.recStatus.textContent = t("recFailed", shortError(err));
      setRecUi("failed");
    } finally {
      recording = null;
    }
  }
  els.record.title = t("record"); els.record.setAttribute("aria-label", t("record"));
  els.record.addEventListener("click", openRecord);
  els.recStart.addEventListener("click", startRecord);
  els.recCancel.addEventListener("click", () => { if (recording) recording.cancelled = true; else els.recDialog.close(); });
  // 팝업 바깥(어두운 배경)을 누르면 닫는다. 영상을 만드는 중에는 실수로 취소되지 않게 그대로 둔다.
  let recDownOutside = false;
  const outsideRec = e => {
    if (e.target !== els.recDialog) return false;
    const r = els.recDialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  els.recDialog.addEventListener("pointerdown", e => { recDownOutside = outsideRec(e); });
  els.recDialog.addEventListener("click", e => {
    const ok = recDownOutside && outsideRec(e); recDownOutside = false;
    if (ok && !recording) els.recDialog.close();
  });
  els.recDialog.addEventListener("cancel", e => { if (recording) { e.preventDefault(); recording.cancelled = true; } });
  els.recDialog.addEventListener("close", () => { lastVideo = null; previewGl?.r?.dispose?.(); previewGl = null; poke(); });

  // ---- 3D(공간 사운드) ----
  function initSpatial() {
    els.spatial.setAttribute("aria-label", t("spatial")); els.spatial.title = t("spatial");
    if (!window.MobibardSpatialRoom || !window.MobibardSpatialAudio) { els.spatial.hidden = true; return; }
    spatialRoom = window.MobibardSpatialRoom.create({
      storageKey: SPATIAL_KEY,
      getSongKey: () => song ? `${song.title}|${song.notes.length}` : null,
      getSpeakerLevels: () => spatialEngine?.getLevels?.() || null,
      getLang: () => lang,
      getChannels: () => (song?.parts || []).map(p => ({ id: p.id, name: p.name, noteCount: song.notes.filter(n => String(n.part + 1) === p.id).length })),
      onChange: () => { applySpatialRouting(); updateSpatialButton(); },
      onListener: listener => { if (spatialEngine) spatialEngine.setListener(listener); },
      onVisibility: () => updateSpatialButton(),
      transport: {
        getState: () => ({ playing, loop, position: audioTime(), duration: song?.duration || 0, volume: muted ? 0 : volume, speed, bpm: (song?.bpm || 120) * speed }),
        togglePlay: () => togglePlay(),
        toStart: () => seek(0),
        toEnd: () => seek(song?.duration || 0),
        setLoop: value => { loop = Boolean(value); },
        seek: sec => seek(sec),
        setVolume: percent => { volume = Math.max(0, Math.min(100, Number(percent) || 0)); muted = volume === 0; applyVolume(); try { localStorage.setItem(VOLUME_KEY, String(volume)); } catch (_) {} },
        setSpeed: value => {
          const next = Math.max(0.25, Math.min(4, Number(value) || 1));
          if (next === speed) return;
          const was = playing, at = audioTime();
          if (was) stop(false);
          speed = next; offset = at;
          if (was) play();
        },
      },
    });
    els.spatial.addEventListener("click", () => spatialRoom.toggle());
    updateSpatialButton();
  }
  function updateSpatialButton() {
    if (!spatialRoom) return;
    els.spatial.setAttribute("aria-pressed", String(Boolean(spatialRoom.isEnabled?.())));
  }

  // ---- 그리기 루프 ----
  function frame() {
    const now = currentTime();
    if (!scrubbing) updateTime(playing ? Math.min(song?.duration || 0, now) : offset);
    // 영상을 만드는 동안에는 GPU를 녹화에 양보한다.
    if (renderer && !recording) renderer.render(scrubbing ? scrubSec : now, playing);
    requestAnimationFrame(frame);
  }
  window.addEventListener("resize", () => renderer?.resize());

  // ---- 시작 ----
  applyVolume();
  updatePlayButton();
  updateFull();
  initSpatial();
  els.total.textContent = fmtTime(0);
  renderer?.setLookahead(BASE_LOOKAHEAD / settings.noteSpeed);
  renderer?.setFullKeyboard(settings.keys === "full");
  applyStyle();
  syncSettingsInputs();
  const restored = restorePlaylist();
  receiveHandoff(restored);
  loadBank().catch(() => {});   // 사운드폰트는 미리 읽어 둔다(재생 버튼을 누를 때 기다리지 않게).
  requestAnimationFrame(frame);

  // 다른 페이지에서 넘겨줄 때와 테스트에 쓰는 진입점
  window.MobiTheater = Object.freeze({
    addText, addFiles, play, openRecord, get lastVideo() { return lastVideo; }, pause: () => stop(), seek, next: goNext, prev: goPrev, setMode,
    get state() { return { playing, time: audioTime(), duration: song?.duration || 0, title: song?.title || "", index: curIndex(), count: playlist.length, mode, firstNote: song ? song.notes[0]?.start : null, parts: song ? song.parts.map(p => p.name) : [] }; },
  });
})();
