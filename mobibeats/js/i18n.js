(() => {
  "use strict";

  /*
   * 모비비츠 다국어(한국어 · 日本語 · English · 简体中文 · 繁體中文).
   * 한국어 문구를 그대로 키로 쓴다: t("노트 {0}개", [12]) → 현재 언어의 문구. 사전에 없으면 한국어를 그대로 보인다.
   * 정적 화면은 apply()가 본문 글자와 title · aria-label · placeholder를 바꾸고,
   * 글자 사이에 태그가 섞인 문단은 data-i18n-html="키"로 HTML째 바꾼다.
   * 언어는 다른 제품과 같은 규칙: 주소 ?lang= → 저장값(mobibard.player.language) → 브라우저 언어 → 영어.
   */

  const LANGUAGE_KEY = "mobibard.player.language";
  const LANGS = ["ko", "ja", "en", "zh-CN", "zh-TW"];
  const HTML_LANG = { ko: "ko", ja: "ja", en: "en", "zh-CN": "zh-Hans", "zh-TW": "zh-Hant" };
  const NUMBER_LOCALE = { ko: "ko-KR", ja: "ja-JP", en: "en-US", "zh-CN": "zh-CN", "zh-TW": "zh-TW" };
  const LANGUAGE_NAMES = { ko: "한국어", ja: "日本語", en: "English", "zh-CN": "简体中文", "zh-TW": "繁體中文" };

  function normalize(value) {
    const raw = String(value || "").trim().replace(/_/g, "-").toLowerCase();
    if (raw === "ko" || raw.startsWith("ko-")) return "ko";
    if (raw === "ja" || raw.startsWith("ja-")) return "ja";
    if (raw === "en" || raw.startsWith("en-")) return "en";
    if (["zh-tw", "zh-hk", "zh-mo", "zh-hant"].includes(raw) || raw.startsWith("zh-hant-")) return "zh-TW";
    if (raw === "zh" || raw.startsWith("zh-")) return "zh-CN";
    return "";
  }

  function detect() {
    try {
      const params = new URL(location.href).searchParams;
      for (const key of ["lang", "language", "locale"]) {
        if (!params.has(key)) continue;
        const raw = String(params.get(key) || "").trim();
        const picked = !raw || /^(?:auto|browser|system)$/i.test(raw) ? "" : (normalize(raw) || "en");
        if (picked) return picked;
        break;
      }
    } catch (_) {}
    try {
      const saved = normalize(localStorage.getItem(LANGUAGE_KEY));
      if (saved) return saved;
    } catch (_) {}
    const candidates = Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language || ""];
    for (const candidate of candidates) {
      const picked = normalize(candidate);
      if (picked) return picked;
    }
    return "en";
  }

  // 한국어: [日本語, English, 简体中文, 繁體中文]
  const D = {
    // ---- 화면 고정 문구 ----
    "모비비츠 리듬게임": ["モビビーツ リズムゲーム", "MobiBeats rhythm game", "MobiBeats 节奏游戏", "MobiBeats 節奏遊戲"],
    "사이트 맵": ["サイトマップ", "Site map", "站点地图", "網站地圖"],
    "모비비츠": ["モビビーツ", "MobiBeats", "MobiBeats", "MobiBeats"],
    "연주 정보": ["演奏情報", "Play data", "演奏信息", "演奏資訊"],
    "일시정지": ["一時停止", "Pause", "暂停", "暫停"],
    "일시정지 (Esc)": ["一時停止 (Esc)", "Pause (Esc)", "暂停 (Esc)", "暫停 (Esc)"],
    "샘플 곡": ["サンプル曲", "Sample song", "示例曲目", "範例曲目"],
    "현재 점수와 진행률": ["現在のスコアと進行度", "Current score and progress", "当前分数与进度", "目前分數與進度"],
    "노트가 다가오는 배속을 변경합니다.": ["ノートが近づく速さを変更します。", "Change how fast notes approach.", "更改音符接近的速度。", "變更音符接近的速度。"],
    "배속": ["速度", "Speed", "速度", "速度"],
    "노트 판정 시점을 앞뒤로 조절합니다.": ["ノートの判定タイミングを前後に調整します。", "Shift the note judgement timing earlier or later.", "前后调整音符判定时机。", "前後調整音符判定時機。"],
    "노트": ["ノート", "Notes", "音符", "音符"],
    "음량": ["音量", "Volume", "音量", "音量"],
    "설정": ["設定", "Settings", "设置", "設定"],
    "설정 (키 배치 · 놓친 노트 소리)": ["設定(キー配置・ミスしたノートの音)", "Settings (key layout · missed-note sound)", "设置(键位 · 漏掉音符的声音)", "設定(鍵位 · 漏掉音符的聲音)"],
    "전체 화면": ["全画面", "Full screen", "全屏", "全螢幕"],
    "전체 화면 종료": ["全画面を終了", "Exit full screen", "退出全屏", "結束全螢幕"],
    "리듬게임 닫기": ["リズムゲームを閉じる", "Close rhythm game", "关闭节奏游戏", "關閉節奏遊戲"],
    "닫기": ["閉じる", "Close", "关闭", "關閉"],
    "리듬게임 트랙": ["リズムゲームのトラック", "Rhythm game track", "节奏游戏轨道", "節奏遊戲軌道"],
    "음원 준비 중…": ["音源を準備中…", "Preparing sounds…", "正在准备音源…", "正在準備音源…"],
    "MML을 분석해 자동으로 생성한 리듬 차트입니다.": ["MMLを解析して自動生成したリズム譜面です。", "A rhythm chart generated automatically from the MML.", "分析 MML 自动生成的节奏谱面。", "分析 MML 自動產生的節奏譜面。"],
    "MML · MIDI · MabiIcco · 3MLE · 모비바드 프로젝트 · 악보 파일을 열거나 화면에 끌어다 놓으면 바로 차트를 만듭니다.": ["MML・MIDI・MabiIcco・3MLE・モビバードプロジェクト・楽譜ファイルを開くか画面にドロップすると、すぐに譜面を作ります。", "Open or drop MML · MIDI · MabiIcco · 3MLE · MobiBard project · score files to build a chart right away.", "打开或拖放 MML · MIDI · MabiIcco · 3MLE · MobiBard 项目 · 乐谱文件即可立即生成谱面。", "開啟或拖放 MML · MIDI · MabiIcco · 3MLE · MobiBard 專案 · 樂譜檔即可立即產生譜面。"],
    "차트 설정": ["譜面設定", "Chart settings", "谱面设置", "譜面設定"],
    "난이도": ["難易度", "Difficulty", "难度", "難度"],
    "난이도 선택": ["難易度を選択", "Choose difficulty", "选择难度", "選擇難度"],
    "키 설정": ["キー設定", "Keys", "键数", "鍵數"],
    "키 구성 선택": ["キー構成を選択", "Choose key layout", "选择键数", "選擇鍵數"],
    "차트 정보": ["譜面情報", "Chart info", "谱面信息", "譜面資訊"],
    "키 구성": ["キー構成", "Keys", "键数", "鍵數"],
    "장노트": ["ロングノート", "Long notes", "长音符", "長音符"],
    "길이": ["長さ", "Length", "长度", "長度"],
    "채널": ["チャンネル", "Channels", "声道", "聲道"],
    "채보 미리보기": ["譜面プレビュー", "Chart preview", "谱面预览", "譜面預覽"],
    "MML을 준비하고 있습니다.": ["MMLを準備しています。", "Preparing the MML.", "正在准备 MML。", "正在準備 MML。"],
    "게임 시작": ["ゲーム開始", "Start", "开始游戏", "開始遊戲"],
    "파일 열기": ["ファイルを開く", "Open file", "打开文件", "開啟檔案"],
    "최근 곡": ["最近の曲", "Recent songs", "最近的曲目", "最近的曲目"],
    "게임 방법": ["遊び方", "How to play", "玩法", "玩法"],
    "준비되면 같은 위치에서 이어서 연주할 수 있습니다.": ["準備ができたら同じ位置から続けて演奏できます。", "Continue from the same spot when you are ready.", "准备好后可从同一位置继续演奏。", "準備好後可從同一位置繼續演奏。"],
    "계속하기": ["続ける", "Resume", "继续", "繼續"],
    "처음부터 다시": ["最初からやり直す", "Restart", "从头开始", "從頭開始"],
    "게임 종료": ["ゲーム終了", "Quit", "结束游戏", "結束遊戲"],
    "연주 결과": ["演奏結果", "Results", "演奏结果", "演奏結果"],
    "정확도": ["精度", "Accuracy", "准确度", "準確度"],
    "오프셋에 반영": ["オフセットに反映", "Apply to offset", "应用到偏移", "套用到偏移"],
    "다시 도전": ["再挑戦", "Try again", "再次挑战", "再次挑戰"],
    "시작 화면": ["スタート画面", "Start screen", "开始画面", "開始畫面"],
    "곡 제목": ["曲名", "Song title", "曲名", "曲名"],
    "채널별 악기": ["チャンネル別の楽器", "Instruments by channel", "各声道乐器", "各聲道樂器"],
    "MML 채널 0개": ["MMLチャンネル 0", "0 MML channels", "MML 声道 0 个", "MML 聲道 0 個"],
    "음원 로딩 중": ["音源を読み込み中", "Loading sounds", "正在加载音源", "正在載入音源"],
    "악기 빠른 설정": ["楽器のクイック設定", "Quick instrument settings", "乐器快速设置", "樂器快速設定"],
    "6개 모두 피아노": ["6つすべてピアノ", "All 6 piano", "6 个全部钢琴", "6 個全部鋼琴"],
    "기본 악기": ["初期の楽器", "Default instruments", "默认乐器", "預設樂器"],
    "샘플 불러오기": ["サンプルを読み込む", "Load sample", "载入示例", "載入範例"],
    "취소": ["キャンセル", "Cancel", "取消", "取消"],
    "적용": ["適用", "Apply", "应用", "套用"],
    "노트 오프셋": ["ノートオフセット", "Note offset", "音符偏移", "音符偏移"],
    "노트 이동": ["ノートの移動", "Note shift", "音符移动", "音符移動"],
    "노트 오프셋 빠른 설정": ["ノートオフセットのクイック設定", "Quick note offset settings", "音符偏移快速设置", "音符偏移快速設定"],
    "초기화": ["リセット", "Reset", "重置", "重設"],
    "최근에 연 곡 8개를 이 브라우저에 저장합니다. 누르면 그 곡과 악기 · 노트 채널 설정을 다시 엽니다.": ["最近開いた曲を8曲までこのブラウザに保存します。押すとその曲と楽器・ノートチャンネル設定を再び開きます。", "The last 8 songs you opened are kept in this browser. Click one to reopen it with its instruments and note channels.", "在此浏览器中保存最近打开的 8 首曲目。点击即可连同乐器与音符声道设置一起重新打开。", "在此瀏覽器中保存最近開啟的 8 首曲目。點選即可連同樂器與音符聲道設定一起重新開啟。"],
    "목록 지우기": ["リストを消去", "Clear list", "清空列表", "清除清單"],
    "키 배치": ["キー配置", "Key layout", "键位", "鍵位"],
    "놓친 노트 소리": ["ミスしたノートの音", "Missed-note sound", "漏掉音符的声音", "漏掉音符的聲音"],
    "놓친(Miss) 노트의 소리를 바로 줄입니다. 장노트를 일찍 떼도 소리가 끊깁니다.": ["ミス(Miss)したノートの音をすぐに小さくします。ロングノートを早く離しても音が途切れます。", "Fade out the sound of missed notes right away. Releasing a long note early also cuts its sound.", "立即减弱漏掉(Miss)音符的声音。长音符提前松开时声音也会中断。", "立即減弱漏掉(Miss)音符的聲音。長音符提早放開時聲音也會中斷。"],
    "기본 키로": ["初期のキーに戻す", "Reset keys", "恢复默认键位", "恢復預設鍵位"],
    "언어": ["言語", "Language", "语言", "語言"],
    "조작": ["操作", "Controls", "操作", "操作"],
    "난이도와 키 설정": ["難易度とキー設定", "Difficulty and keys", "难度与键数", "難度與鍵數"],
    "노트와 판정": ["ノートと判定", "Notes and judgement", "音符与判定", "音符與判定"],
    "콤보와 점수": ["コンボとスコア", "Combo and score", "连击与分数", "連擊與分數"],
    "기록": ["記録", "Records", "记录", "紀錄"],
    "기타": ["その他", "Other", "其他", "其他"],
    "확인": ["OK", "OK", "确定", "確定"],
    "여기에 놓으면 곡을 불러옵니다": ["ここにドロップすると曲を読み込みます", "Drop here to load the song", "拖放到这里即可载入曲目", "拖放到這裡即可載入曲目"],
    "MML · MIDI · MabiIcco · 3MLE · 모비바드 프로젝트 · 악보 파일": ["MML・MIDI・MabiIcco・3MLE・モビバードプロジェクト・楽譜ファイル", "MML · MIDI · MabiIcco · 3MLE · MobiBard project · score files", "MML · MIDI · MabiIcco · 3MLE · MobiBard 项目 · 乐谱文件", "MML · MIDI · MabiIcco · 3MLE · MobiBard 專案 · 樂譜檔"],
    "별빛 산책": ["星明かりの散歩", "Starlight Stroll", "星光漫步", "星光漫步"],
    "멜로디": ["メロディー", "Melody", "旋律", "旋律"],
    "화음1": ["和音1", "Harmony 1", "和声1", "和聲1"],
    "화음2": ["和音2", "Harmony 2", "和声2", "和聲2"],
    "화음3": ["和音3", "Harmony 3", "和声3", "和聲3"],
    "화음4": ["和音4", "Harmony 4", "和声4", "和聲4"],
    "화음5": ["和音5", "Harmony 5", "和声5", "和聲5"],

    // ---- 악기 · 출처 ----
    "피아노": ["ピアノ", "Piano", "钢琴", "鋼琴"],
    "샬루모": ["シャリュモー", "Chalumeau", "沙吕莫管", "沙呂莫管"],
    "플루트": ["フルート", "Flute", "长笛", "長笛"],
    "하프": ["ハープ", "Harp", "竖琴", "豎琴"],
    "류트": ["リュート", "Lute", "鲁特琴", "魯特琴"],
    "만돌린": ["マンドリン", "Mandolin", "曼陀林", "曼陀林"],
    "바이올린": ["バイオリン", "Violin", "小提琴", "小提琴"],
    "실로폰": ["シロフォン", "Xylophone", "木琴", "木琴"],
    "오르골": ["オルゴール", "Music box", "八音盒", "音樂盒"],
    "기타 ": ["ギター", "Guitar", "吉他", "吉他"],
    "하모니카": ["ハーモニカ", "Harmonica", "口琴", "口琴"],
    "고양이의 하모니카": ["ネコのハーモニカ", "Cat harmonica", "猫咪口琴", "貓咪口琴"],
    "북": ["太鼓", "Drum", "鼓", "鼓"],
    "심벌즈": ["シンバル", "Cymbals", "镲", "鈸"],
    "축음기": ["蓄音機", "Gramophone", "留声机", "留聲機"],
    "모비바드 프로젝트": ["モビバードプロジェクト", "MobiBard project", "MobiBard 项目", "MobiBard 專案"],
    "모비바드 에디터": ["モビバードエディター", "MobiBard Editor", "MobiBard 编辑器", "MobiBard 編輯器"],
    "제목 없는 곡": ["無題の曲", "Untitled", "无标题曲目", "無標題曲目"],
    "곡": ["曲", "the song", "曲目", "曲目"],

    // ---- 상태 · 알림 ----
    "{0} · {1}채널 · 노트 {2}개": ["{0} · {1}チャンネル · ノート {2}", "{0} · {1} channels · {2} notes", "{0} · {1} 个声道 · {2} 个音符", "{0} · {1} 個聲道 · {2} 個音符"],
    "곡을 받지 못했습니다: {0}": ["曲を受け取れませんでした: {0}", "Could not receive the song: {0}", "未能接收曲目: {0}", "未能接收曲目: {0}"],
    "최근 곡 목록을 지웠습니다.": ["最近の曲リストを消去しました。", "Cleared the recent songs.", "已清空最近的曲目。", "已清除最近的曲目。"],
    "소리 나는 음표가 있는 연주 채널이 없습니다.": ["音の出るノートがある演奏チャンネルがありません。", "No channel has audible notes.", "没有含发声音符的演奏声道。", "沒有含發聲音符的演奏聲道。"],
    "게임에 사용할 수 있는 노트를 만들지 못했습니다.": ["ゲームに使えるノートを作れませんでした。", "Could not build any playable notes.", "未能生成可用于游戏的音符。", "未能產生可用於遊戲的音符。"],
    "MML이 비어 있습니다.": ["MMLが空です。", "The MML is empty.", "MML 为空。", "MML 是空的。"],
    "MIDI Base64 데이터가 올바르지 않습니다.": ["MIDI Base64 データが正しくありません。", "The MIDI Base64 data is invalid.", "MIDI Base64 数据无效。", "MIDI Base64 資料無效。"],
    "지원하지 않는 MIDI 데이터 형식입니다.": ["対応していない MIDI データ形式です。", "Unsupported MIDI data format.", "不支持的 MIDI 数据格式。", "不支援的 MIDI 資料格式。"],
    "선택한 설정으로 게임 노트를 만들지 못했습니다.": ["選んだ設定ではゲームのノートを作れませんでした。", "Could not build notes with these settings.", "所选设置无法生成游戏音符。", "所選設定無法產生遊戲音符。"],
    "노트로 칠 채널을 하나 이상 골라 주세요.": ["ノートにするチャンネルを1つ以上選んでください。", "Choose at least one channel for notes.", "请至少选择一个作为音符的声道。", "請至少選擇一個作為音符的聲道。"],
    "공용 기본 음원을 불러오는 중…": ["共通の基本音源を読み込み中…", "Loading the default sounds…", "正在加载默认音源…", "正在載入預設音源…"],
    "음원 로딩 {0}%": ["音源読み込み {0}%", "Loading sounds {0}%", "加载音源 {0}%", "載入音源 {0}%"],
    "공용 기본 음원 준비됨": ["基本音源の準備完了", "Default sounds ready", "默认音源已就绪", "預設音源已就緒"],
    "공용 기본 음원 준비 완료": ["基本音源の準備が完了しました", "Default sounds are ready", "默认音源准备完毕", "預設音源準備完成"],
    "간이 음원 사용": ["簡易音源を使用", "Using simple synth", "使用简易音源", "使用簡易音源"],
    "공용 기본 음원을 읽지 못해 간이 음원으로 재생합니다.": ["基本音源を読み込めなかったため、簡易音源で再生します。", "Could not load the default sounds, so a simple synth will play.", "无法加载默认音源，将使用简易音源播放。", "無法載入預設音源，將以簡易音源播放。"],
    "이 브라우저는 Web Audio를 지원하지 않습니다.": ["このブラウザは Web Audio に対応していません。", "This browser does not support Web Audio.", "此浏览器不支持 Web Audio。", "此瀏覽器不支援 Web Audio。"],
    "준비 중…": ["準備中…", "Preparing…", "准备中…", "準備中…"],
    "게임 시작 실패: {0}": ["ゲーム開始に失敗: {0}", "Could not start: {0}", "开始游戏失败: {0}", "開始遊戲失敗: {0}"],
    "재개 실패: {0}": ["再開に失敗: {0}", "Could not resume: {0}", "继续失败: {0}", "繼續失敗: {0}"],
    "{0} 파일을 마비노기 MML 6채널로 바꿔 만든 차트입니다. ": ["{0} ファイルをマビノギ MML 6チャンネルに変換して作った譜面です。", "Chart made by converting the {0} file to 6-channel Mabinogi MML. ", "由 {0} 文件转换为 6 声道洛奇 MML 后生成的谱面。", "由 {0} 檔轉換為 6 聲道瑪奇 MML 後產生的譜面。"],
    "선택한 난이도와 키 구성에 맞춰 음표 {0}개를 정리했습니다.": ["選んだ難易度とキー構成に合わせてノートを{0}個整理しました。", "Trimmed {0} notes to fit the difficulty and keys.", "按所选难度与键数整理了 {0} 个音符。", "依所選難度與鍵數整理了 {0} 個音符。"],
    "음정 흐름과 여러 채널을 함께 분석해 만든 리듬 차트입니다.": ["音の流れと複数のチャンネルをあわせて解析した譜面です。", "A chart built from the melody contour across all channels.", "综合分析音高走向与多个声道生成的谱面。", "綜合分析音高走向與多個聲道產生的譜面。"],
    "기본 음원을 준비하고 있습니다. 준비가 끝나기 전에도 시작 버튼을 누를 수 있습니다.": ["基本音源を準備しています。準備が終わる前でも開始できます。", "Preparing the default sounds. You can start before they finish.", "正在准备默认音源。准备完成前也可以开始。", "正在準備預設音源。準備完成前也可以開始。"],
    "기본 음원을 불러오지 못해 간이 음원으로 재생합니다.": ["基本音源を読み込めなかったため、簡易音源で再生します。", "Could not load the default sounds, so a simple synth will play.", "无法加载默认音源，将使用简易音源播放。", "無法載入預設音源，將以簡易音源播放。"],
    "연주 정보를 확인한 뒤 게임을 시작하세요.": ["演奏情報を確認してからゲームを始めてください。", "Check the play data, then start.", "确认演奏信息后开始游戏。", "確認演奏資訊後開始遊戲。"],
    "최고 기록 · {0} {1}점 · {2}%": ["ベスト記録 · {0} {1}点 · {2}%", "Best · {0} {1} · {2}%", "最高纪录 · {0} {1} 分 · {2}%", "最高紀錄 · {0} {1} 分 · {2}%"],
    "{0}키 {1} 기록 없음": ["{0}キー {1} 記録なし", "No record for {0} keys {1}", "{0} 键 {1} 暂无纪录", "{0} 鍵 {1} 尚無紀錄"],
    "노트 채널 {0}/{1}": ["ノートチャンネル {0}/{1}", "Note channels {0}/{1}", "音符声道 {0}/{1}", "音符聲道 {0}/{1}"],
    "북 · 심벌즈 노트 {0}개": ["太鼓・シンバルのノート {0}", "{0} drum · cymbal notes", "鼓 · 镲音符 {0} 个", "鼓 · 鈸音符 {0} 個"],
    "채보 미리보기 · {0}": ["譜面プレビュー · {0}", "Chart preview · {0}", "谱面预览 · {0}", "譜面預覽 · {0}"],
    "NEW RECORD! 이전 최고 {0}점": ["NEW RECORD! 前回のベスト {0}点", "NEW RECORD! Previous best {0}", "NEW RECORD! 之前最高 {0} 分", "NEW RECORD! 先前最高 {0} 分"],
    "NEW RECORD! 이 차트의 첫 기록입니다.": ["NEW RECORD! この譜面の初記録です。", "NEW RECORD! First record for this chart.", "NEW RECORD! 这是此谱面的首个纪录。", "NEW RECORD! 這是此譜面的第一筆紀錄。"],
    "최고 기록 {0} · {1}점": ["ベスト記録 {0} · {1}点", "Best {0} · {1}", "最高纪录 {0} · {1} 分", "最高紀錄 {0} · {1} 分"],
    "입력이 가운데값으로 {0}ms 늦었습니다. 노트 오프셋 {1} → {2}": ["入力が中央値で {0}ms 遅れていました。ノートオフセット {1} → {2}", "Your hits were {0}ms late (median). Note offset {1} → {2}", "输入中位数晚了 {0}ms。音符偏移 {1} → {2}", "輸入中位數晚了 {0}ms。音符偏移 {1} → {2}"],
    "입력이 가운데값으로 {0}ms 빨랐습니다. 노트 오프셋 {1} → {2}": ["入力が中央値で {0}ms 早すぎました。ノートオフセット {1} → {2}", "Your hits were {0}ms early (median). Note offset {1} → {2}", "输入中位数早了 {0}ms。音符偏移 {1} → {2}", "輸入中位數早了 {0}ms。音符偏移 {1} → {2}"],
    "ALL PERFECT! 모든 노트를 정확하게 연주했습니다.": ["ALL PERFECT! すべてのノートを正確に演奏しました。", "ALL PERFECT! Every note was spot on.", "ALL PERFECT! 所有音符都演奏得十分精准。", "ALL PERFECT! 所有音符都演奏得十分精準。"],
    "FULL COMBO! Perfect와 Great로 끝까지 콤보를 이어갔습니다.": ["FULL COMBO! Perfect と Great で最後までコンボをつなぎました。", "FULL COMBO! You kept the combo to the end with Perfect and Great.", "FULL COMBO! 以 Perfect 与 Great 将连击保持到最后。", "FULL COMBO! 以 Perfect 與 Great 將連擊保持到最後。"],
    "훌륭한 연주입니다. 조금만 더 다듬으면 완벽해질 것 같습니다.": ["素晴らしい演奏です。あと少しで完璧です。", "Great playing. A little more polish and it will be perfect.", "精彩的演奏。再打磨一下就完美了。", "精彩的演奏。再琢磨一下就完美了。"],
    "좋은 연주입니다. 배속을 조절해 다시 도전해 보세요.": ["良い演奏です。速度を調整して再挑戦してみましょう。", "Nice playing. Try again with a different note speed.", "不错的演奏。调整速度再挑战一次吧。", "不錯的演奏。調整速度再挑戰一次吧。"],
    "곡의 흐름을 익힌 뒤 다시 도전해 보세요.": ["曲の流れを覚えてから再挑戦してみましょう。", "Get to know the song, then try again.", "熟悉曲子的流程后再挑战吧。", "熟悉曲子的流程後再挑戰吧。"],
    "끄면 이 채널은 배경 연주만 하고 노트를 만들지 않습니다.": ["オフにするとこのチャンネルは伴奏だけになり、ノートを作りません。", "When off, this channel only plays in the background and makes no notes.", "关闭后此声道只作为伴奏，不生成音符。", "關閉後此聲道只作為伴奏，不產生音符。"],
    "{0}키": ["{0}キー", "{0} keys", "{0} 键", "{0} 鍵"],
    "키 입력…": ["キーを入力…", "Press a key…", "请按键…", "請按鍵…"],
    "{0}키 {1}번 레인": ["{0}キー レーン{1}", "{0} keys · lane {1}", "{0} 键 · 第 {1} 轨", "{0} 鍵 · 第 {1} 軌"],
    "{0}키 {1}번 레인에 쓸 키를 누르세요. (Esc: 취소)": ["{0}キーのレーン{1}に使うキーを押してください。(Esc: キャンセル)", "Press the key for lane {1} in {0} keys. (Esc: cancel)", "请按下 {0} 键第 {1} 轨要用的键。(Esc: 取消)", "請按下 {0} 鍵第 {1} 軌要用的鍵。(Esc: 取消)"],
    "키 바꾸기를 취소했습니다.": ["キーの変更をキャンセルしました。", "Key change cancelled.", "已取消更改按键。", "已取消變更按鍵。"],
    "{0}키 {1}번 레인: {2}": ["{0}キー レーン{1}: {2}", "{0} keys · lane {1}: {2}", "{0} 键 · 第 {1} 轨: {2}", "{0} 鍵 · 第 {1} 軌: {2}"],
    " ({0}번 레인과 바꿈)": [" (レーン{0}と入れ替え)", " (swapped with lane {0})", " (与第 {0} 轨互换)", " (與第 {0} 軌互換)"],
    "모든 키 구성을 기본 키로 되돌렸습니다.": ["すべてのキー構成を初期のキーに戻しました。", "All key layouts were reset to the defaults.", "已将所有键位恢复为默认。", "已將所有鍵位恢復為預設。"],
    "노트 오프셋을 {0}로 바꿨습니다.": ["ノートオフセットを {0} に変更しました。", "Note offset changed to {0}.", "已将音符偏移改为 {0}。", "已將音符偏移改為 {0}。"],
    "아직 연 곡이 없습니다. 파일을 열거나 연주 정보에서 MML을 적용하면 여기에 남습니다.": ["まだ開いた曲がありません。ファイルを開くか演奏情報で MML を適用するとここに残ります。", "No songs yet. Songs you open or apply in Play data will appear here.", "还没有打开过的曲目。打开文件或在演奏信息中应用 MML 后会显示在这里。", "還沒有開啟過的曲目。開啟檔案或在演奏資訊中套用 MML 後會顯示在這裡。"],
    "{0}채널": ["{0}チャンネル", "{0} channels", "{0} 个声道", "{0} 個聲道"],
    "{0}을(를) 다시 열었습니다.": ["{0} を再び開きました。", "Reopened {0}.", "已重新打开 {0}。", "已重新開啟 {0}。"],
    "불러오기 실패: {0}": ["読み込みに失敗: {0}", "Could not load: {0}", "载入失败: {0}", "載入失敗: {0}"],
    "{0} 불러오는 중…": ["{0} を読み込み中…", "Loading {0}…", "正在载入 {0}…", "正在載入 {0}…"],
    "채널 {0}개는 6채널을 넘어 뺐습니다": ["6チャンネルを超えた {0} チャンネルは除きました", "{0} channels beyond 6 were left out", "超出 6 个声道的 {0} 个声道已略去", "超出 6 個聲道的 {0} 個聲道已略去"],
    "불러오는 중…": ["読み込み中…", "Loading…", "载入中…", "載入中…"],
    "지원하지 않는 파일입니다.": ["対応していないファイルです。", "Unsupported file.", "不支持的文件。", "不支援的檔案。"],
    "MML과 6개 채널의 악기를 확인한 뒤 적용하세요.": ["MML と6チャンネルの楽器を確認してから適用してください。", "Check the MML and the 6 channel instruments, then apply.", "确认 MML 与 6 个声道的乐器后再应用。", "確認 MML 與 6 個聲道的樂器後再套用。"],
    "MML 채널 {0}개": ["MMLチャンネル {0}", "{0} MML channels", "MML 声道 {0} 个", "MML 聲道 {0} 個"],
    "소리 나는 MML 채널 {0}개": ["音の出る MML チャンネル {0}", "{0} audible MML channels", "发声的 MML 声道 {0} 个", "發聲的 MML 聲道 {0} 個"],
    "MML 확인 필요": ["MML の確認が必要", "Check the MML", "需要检查 MML", "需要檢查 MML"],
    "{0}키 · {1} · 노트 {2}개 차트를 만들었습니다.": ["{0}キー · {1} · ノート {2} の譜面を作りました。", "Built a {0}-key {1} chart with {2} notes.", "已生成 {0} 键 · {1} · {2} 个音符的谱面。", "已產生 {0} 鍵 · {1} · {2} 個音符的譜面。"],
    "연주 정보를 적용했습니다.": ["演奏情報を適用しました。", "Play data applied.", "已应用演奏信息。", "已套用演奏資訊。"],
    "노트 오프셋 {0} · 노트 판정 시점을 앞뒤로 조절합니다.": ["ノートオフセット {0} · ノートの判定タイミングを前後に調整します。", "Note offset {0} · shift the judgement timing earlier or later.", "音符偏移 {0} · 前后调整音符判定时机。", "音符偏移 {0} · 前後調整音符判定時機。"],
    "노트 오프셋 {0}": ["ノートオフセット {0}", "Note offset {0}", "音符偏移 {0}", "音符偏移 {0}"],
    "노트 오프셋을 {0}로 설정했습니다.": ["ノートオフセットを {0} に設定しました。", "Note offset set to {0}.", "已将音符偏移设为 {0}。", "已將音符偏移設為 {0}。"],
    "난이도 {0}로 변경했습니다.": ["難易度を {0} に変更しました。", "Difficulty changed to {0}.", "难度已改为 {0}。", "難度已改為 {0}。"],
    "난이도 변경 실패: {0}": ["難易度の変更に失敗: {0}", "Could not change difficulty: {0}", "更改难度失败: {0}", "變更難度失敗: {0}"],
    "{0}키 구성으로 변경했습니다.": ["{0}キー構成に変更しました。", "Switched to {0} keys.", "已改为 {0} 键。", "已改為 {0} 鍵。"],
    "키 구성 변경 실패: {0}": ["キー構成の変更に失敗: {0}", "Could not change keys: {0}", "更改键数失败: {0}", "變更鍵數失敗: {0}"],
    "노트 배속 {0}": ["ノート速度 {0}", "Note speed {0}", "音符速度 {0}", "音符速度 {0}"],
    "전체 화면 전환 실패: {0}": ["全画面の切り替えに失敗: {0}", "Could not toggle full screen: {0}", "切换全屏失败: {0}", "切換全螢幕失敗: {0}"],
    "독립 페이지에서는 브라우저 탭을 닫아 주세요.": ["単独ページではブラウザのタブを閉じてください。", "On its own page, just close the browser tab.", "独立页面请直接关闭浏览器标签页。", "獨立頁面請直接關閉瀏覽器分頁。"],
    "연주 정보를 받았습니다.": ["演奏情報を受け取りました。", "Play data received.", "已收到演奏信息。", "已收到演奏資訊。"],
    "연주 정보 불러오기 실패: {0}": ["演奏情報の読み込みに失敗: {0}", "Could not load play data: {0}", "载入演奏信息失败: {0}", "載入演奏資訊失敗: {0}"],
    "{0} 준비됨": ["{0} 準備完了", "{0} ready", "{0} 已就绪", "{0} 已就緒"],
    "언어를 바꾸면 페이지를 다시 엽니다.": ["言語を変えるとページを開き直します。", "Changing the language reloads the page.", "更改语言会重新打开页面。", "變更語言會重新開啟頁面。"],

    // ---- 파일 읽기(source-loader.js) ----
    "MabiIcco 파일에서 MML을 찾지 못했습니다.": ["MabiIcco ファイルに MML が見つかりませんでした。", "No MML was found in the MabiIcco file.", "未在 MabiIcco 文件中找到 MML。", "未在 MabiIcco 檔中找到 MML。"],
    "3MLE 파일에서 채널을 찾지 못했습니다.": ["3MLE ファイルにチャンネルが見つかりませんでした。", "No channels were found in the 3MLE file.", "未在 3MLE 文件中找到声道。", "未在 3MLE 檔中找到聲道。"],
    "파일에서 MML@ … ; 형식의 MML을 찾지 못했습니다.": ["ファイルに MML@ … ; 形式の MML が見つかりませんでした。", "No MML in the MML@ … ; form was found in the file.", "未在文件中找到 MML@ … ; 格式的 MML。", "未在檔案中找到 MML@ … ; 格式的 MML。"],
    "MIDI 변환기를 불러오지 못했습니다.": ["MIDI 変換器を読み込めませんでした。", "Could not load the MIDI converter.", "无法加载 MIDI 转换器。", "無法載入 MIDI 轉換器。"],
    "MIDI에서 연주할 음표를 찾지 못했습니다.": ["MIDI に演奏するノートが見つかりませんでした。", "No playable notes were found in the MIDI.", "未在 MIDI 中找到可演奏的音符。", "未在 MIDI 中找到可演奏的音符。"],
    "파일이 없습니다.": ["ファイルがありません。", "No file.", "没有文件。", "沒有檔案。"],
    "공용 파일 변환기를 불러오지 못했습니다.": ["共通ファイル変換器を読み込めませんでした。", "Could not load the file converter.", "无法加载文件转换器。", "無法載入檔案轉換器。"],
  };

  // 태그가 섞인 문단(data-i18n-html). 한국어는 HTML 그대로 둔다.
  const H = {
    instrumentHint: {
      ja: "チャンネルごとにマビノギの楽器を選びます。<strong>ノート</strong>をオフにしたチャンネルはノートを作らず伴奏だけになります。",
      en: "Pick a Mabinogi instrument for each channel. Channels with <strong>Notes</strong> turned off only play in the background.",
      "zh-CN": "为每个声道选择洛奇乐器。关闭<strong>音符</strong>的声道不生成音符，只作为伴奏。",
      "zh-TW": "為每個聲道選擇瑪奇樂器。關閉<strong>音符</strong>的聲道不產生音符，只作為伴奏。"
    },
    offsetHelp: {
      ja: "ノートが音より早く届くなら <strong>+</strong>、遅く届くなら <strong>-</strong> 方向に調整してください。音楽の再生タイミングは変わらず、ノートと判定のタイミングだけが動きます。",
      en: "If notes arrive before the sound, move toward <strong>+</strong>; if they arrive after it, move toward <strong>-</strong>. Only the notes and judgement move; the music timing stays the same.",
      "zh-CN": "音符比声音先到就往 <strong>+</strong> 调，晚到就往 <strong>-</strong> 调。音乐播放时机不变，只移动音符与判定时机。",
      "zh-TW": "音符比聲音先到就往 <strong>+</strong> 調，晚到就往 <strong>-</strong> 調。音樂播放時機不變，只移動音符與判定時機。"
    },
    keyHint: {
      ja: "レーンのボタンを押してから使うキーを押してください。同じキー構成ですでに使っているキーを選ぶと、2つのレーンのキーを入れ替えます。<kbd>Esc</kbd> は一時停止キーのため選べません。",
      en: "Click a lane button, then press the key to use. Picking a key already used in the same layout swaps the two lanes. <kbd>Esc</kbd> is the pause key and cannot be used.",
      "zh-CN": "点选轨道按钮后按下要使用的键。在同一键数中选择已使用的键时，会互换两个轨道的键。<kbd>Esc</kbd> 是暂停键，无法选择。",
      "zh-TW": "點選軌道按鈕後按下要使用的鍵。在同一鍵數中選擇已使用的鍵時，會互換兩個軌道的鍵。<kbd>Esc</kbd> 是暫停鍵，無法選擇。"
    },
    helpControls: {
      ja: "初期のキーは 4キー <kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd>、5キー <kbd>D</kbd><kbd>F</kbd><kbd>SPACE</kbd><kbd>J</kbd><kbd>K</kbd>、6キー <kbd>S</kbd><kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> で、右上の <strong>⚙ 設定</strong> で変更できます。画面のレーンを直接押しても構いません。",
      en: "Default keys are <kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd> for 4 keys, <kbd>D</kbd><kbd>F</kbd><kbd>SPACE</kbd><kbd>J</kbd><kbd>K</kbd> for 5 and <kbd>S</kbd><kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> for 6. Change them in <strong>⚙ Settings</strong> at the top right. You can also tap the lanes on screen.",
      "zh-CN": "默认键位为 4 键 <kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd>、5 键 <kbd>D</kbd><kbd>F</kbd><kbd>SPACE</kbd><kbd>J</kbd><kbd>K</kbd>、6 键 <kbd>S</kbd><kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd>，可在右上角 <strong>⚙ 设置</strong> 中更改。也可以直接点按屏幕上的轨道。",
      "zh-TW": "預設鍵位為 4 鍵 <kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd>、5 鍵 <kbd>D</kbd><kbd>F</kbd><kbd>SPACE</kbd><kbd>J</kbd><kbd>K</kbd>、6 鍵 <kbd>S</kbd><kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd>，可在右上角 <strong>⚙ 設定</strong> 中變更。也可以直接點按畫面上的軌道。"
    },
    helpDifficulty: {
      ja: "HARD は使えるノートを最も多く使います。NORMAL は1秒に入力4回ほど、EASY は2回ほどを超えないよう、表拍・長い音・大きな音を中心に残し、混み合った区間だけを減らします。同時押しも NORMAL は2つ、EASY は1つまでです。スタート画面で4・5・6キーを自由に選べ、演奏情報でチャンネルごとに <strong>ノート</strong> をオフにすると伴奏だけにできます。",
      en: "HARD uses as many notes as the lanes allow. NORMAL keeps to about 4 hits per second and EASY about 2, keeping downbeats, long notes and loud notes and thinning only the busy parts. Chords go up to 2 notes on NORMAL and 1 on EASY. Choose 4, 5 or 6 keys on the start screen, and turn off <strong>Notes</strong> for a channel in Play data to keep it as background music.",
      "zh-CN": "HARD 会尽可能多地使用音符。NORMAL 每秒约不超过 4 次输入，EASY 约 2 次，优先保留正拍、长音与强音，只精简密集的段落。同时按键 NORMAL 最多 2 个，EASY 最多 1 个。可在开始画面自由选择 4·5·6 键，在演奏信息中关闭某声道的 <strong>音符</strong> 即可只作伴奏。",
      "zh-TW": "HARD 會盡可能多地使用音符。NORMAL 每秒約不超過 4 次輸入，EASY 約 2 次，優先保留正拍、長音與強音，只精簡密集的段落。同時按鍵 NORMAL 最多 2 個，EASY 最多 1 個。可在開始畫面自由選擇 4·5·6 鍵，在演奏資訊中關閉某聲道的 <strong>音符</strong> 即可只作伴奏。"
    },
    helpNotes: {
      ja: "2拍(<code>L2</code>)以上の音はロングノートです。マビノギはすべての音を3秒で離すため、ロングノートも音が鳴る3秒までです。太鼓・シンバルのチャンネルはすべて通常ノートで、太鼓は左、シンバルは右のレーンに置かれます。ロングノートは始点でキーを押し、最後まで押し続けてください。",
      en: "Notes of 2 beats (<code>L2</code>) or longer become long notes. Mabinogi releases every note after 3 seconds, so long notes also last at most 3 seconds. Drum and cymbal channels are always tap notes: drums go on the left lanes, cymbals on the right. Press a long note at its start and hold it to the end.",
      "zh-CN": "2 拍(<code>L2</code>)以上的音为长音符。洛奇所有音在 3 秒后松开，因此长音符最多也只到发声的 3 秒。鼓与镲声道全部为单音符，鼓放在左侧轨道，镲放在右侧轨道。长音符需在起点按下并按住到最后。",
      "zh-TW": "2 拍(<code>L2</code>)以上的音為長音符。瑪奇所有音在 3 秒後放開，因此長音符最多也只到發聲的 3 秒。鼓與鈸聲道全部為單音符，鼓放在左側軌道，鈸放在右側軌道。長音符需在起點按下並按住到最後。"
    },
    helpScore: {
      ja: "Perfect と Great のときだけコンボが続きます。すべて Perfect なら 100,000点で、通常ノートの判定の重みは Perfect 1.5、Great 1、Good 0.8、ロングノートは通常ノートの2倍の重みで計算します。",
      en: "Only Perfect and Great keep the combo. All Perfect scores 100,000. Tap notes weigh Perfect 1.5, Great 1 and Good 0.8; long notes count twice as much.",
      "zh-CN": "只有 Perfect 与 Great 才能延续连击。全部 Perfect 为 100,000 分，单音符判定权重为 Perfect 1.5、Great 1、Good 0.8，长音符按单音符的 2 倍权重计算。",
      "zh-TW": "只有 Perfect 與 Great 才能延續連擊。全部 Perfect 為 100,000 分，單音符判定權重為 Perfect 1.5、Great 1、Good 0.8，長音符按單音符的 2 倍權重計算。"
    },
    helpOffset: {
      ja: "機器やブラウザの環境で音と入力のタイミングがずれるときに使います。ノートが音より早ければ <code>+</code>、遅ければ <code>-</code> 方向に合わせてください。1曲終えると結果画面が入力タイミングの中央値から合わせる値を教えてくれ、<strong>オフセットに反映</strong> ですぐに適用できます。",
      en: "Use this when your device or browser makes sound and input drift apart. If notes come before the sound, move toward <code>+</code>; if after, toward <code>-</code>. After each song the results screen suggests a value from your median timing, and <strong>Apply to offset</strong> applies it at once.",
      "zh-CN": "当设备或浏览器导致声音与输入时机错开时使用。音符比声音早就往 <code>+</code> 调，晚就往 <code>-</code> 调。每首曲子结束后，结果画面会根据输入时机的中位数给出建议值，点 <strong>应用到偏移</strong> 即可立即套用。",
      "zh-TW": "當裝置或瀏覽器導致聲音與輸入時機錯開時使用。音符比聲音早就往 <code>+</code> 調，晚就往 <code>-</code> 調。每首曲子結束後，結果畫面會依輸入時機的中位數給出建議值，點 <strong>套用到偏移</strong> 即可立即套用。"
    },
    helpRecords: {
      ja: "曲・キー数・難易度ごとにベストスコアとランクをこのブラウザに保存し、スタート画面に表示します。ノートチャンネルの設定を変えると別の譜面として記録します。最近開いた曲は <strong>最近の曲</strong> から開き直せます。",
      en: "Your best score and rank are saved in this browser for each song, key count and difficulty, and shown on the start screen. Changing the note channels counts as a different chart. Reopen songs from <strong>Recent songs</strong>.",
      "zh-CN": "按曲目、键数与难度在此浏览器中保存最高分与等级，并显示在开始画面。更改音符声道设置会作为另一个谱面记录。最近打开的曲目可在 <strong>最近的曲目</strong> 中重新打开。",
      "zh-TW": "依曲目、鍵數與難度在此瀏覽器中保存最高分與等級，並顯示在開始畫面。變更音符聲道設定會作為另一個譜面記錄。最近開啟的曲目可在 <strong>最近的曲目</strong> 中重新開啟。"
    },
    helpOther: {
      ja: "<kbd>Esc</kbd> で一時停止できます。上部の速度は音楽の速さではなく、ノートが近づく時間を調整します。",
      en: "Press <kbd>Esc</kbd> to pause. The speed at the top changes how fast notes approach, not the music tempo.",
      "zh-CN": "按 <kbd>Esc</kbd> 可暂停。上方的速度调整的是音符接近的时间，而不是音乐速度。",
      "zh-TW": "按 <kbd>Esc</kbd> 可暫停。上方的速度調整的是音符接近的時間，而不是音樂速度。"
    }
  };

  // "기타"(악기)와 "기타"(그 밖)가 겹치므로 악기 이름은 instrument()로 따로 찾는다.
  const INSTRUMENT_KEYS = { guitar: "기타 " };

  const lang = detect();
  const langIndex = { ja: 0, en: 1, "zh-CN": 2, "zh-TW": 3 }[lang];

  function format(text, values) {
    if (!values) return text;
    const list = Array.isArray(values) ? values : [values];
    return String(text).replace(/\{(\d+)\}/g, (match, index) => (list[Number(index)] != null ? String(list[Number(index)]) : match));
  }

  function t(ko, values) {
    const key = String(ko ?? "");
    const row = langIndex == null ? null : D[key];
    return format(row ? row[langIndex] : key, values);
  }

  function instrument(id, koName) {
    const key = INSTRUMENT_KEYS[id] || koName;
    if (langIndex == null) return koName;
    return D[key]?.[langIndex] || koName;
  }

  function number(value, options) {
    return Number(value || 0).toLocaleString(NUMBER_LOCALE[lang] || "en-US", options);
  }

  function translateTextNode(node) {
    const raw = node.nodeValue;
    const trimmed = raw.replace(/\s+/g, " ").trim();
    if (!trimmed || !/[가-힣]/.test(trimmed)) return;
    const translated = t(trimmed);
    if (translated === trimmed) return;
    const lead = /^\s*/.exec(raw)[0] ? " " : "";
    const tail = /\s*$/.exec(raw)[0] ? " " : "";
    node.nodeValue = lead + translated + tail;
  }

  function apply(root = document.body) {
    document.documentElement.lang = HTML_LANG[lang] || "en";
    if (lang === "ko" || !root) return;
    for (const element of root.querySelectorAll("[data-i18n-html]")) {
      const html = H[element.dataset.i18nHtml]?.[lang];
      if (html) element.innerHTML = html;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || parent.closest("script, style, textarea, [data-i18n-html], [data-i18n-skip]")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(translateTextNode);
    for (const element of root.querySelectorAll("[title], [aria-label], [placeholder]")) {
      for (const attribute of ["title", "aria-label", "placeholder"]) {
        const value = element.getAttribute(attribute);
        if (value && /[가-힣]/.test(value)) element.setAttribute(attribute, t(value.trim()));
      }
    }
    // 검색용 접미사(seo-title.js)는 다른 제품처럼 그대로 붙는다.
    document.title = lang === "ja" ? "モビビーツ | MobiBeats" : "MobiBeats";
  }

  function setLanguage(next) {
    const value = normalize(next);
    if (!value) return;
    try { localStorage.setItem(LANGUAGE_KEY, value); } catch (_) {}
    try {
      const url = new URL(location.href);
      url.searchParams.set("lang", value);
      url.hash = "";
      location.replace(url.href);
    } catch (_) {
      location.reload();
    }
  }

  window.MobiBeatsI18n = Object.freeze({
    lang,
    langs: LANGS,
    languageNames: LANGUAGE_NAMES,
    locale: NUMBER_LOCALE[lang] || "en-US",
    t,
    instrument,
    number,
    apply,
    setLanguage
  });

  document.documentElement.lang = HTML_LANG[lang] || "en";
})();
