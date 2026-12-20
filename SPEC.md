# 海外ポーカー大会まとめサイト 仕様書

Dec 20, 2026 · @どー

## 0. このドキュメントの使い方

この仕様書をMarkdownで書き出し、空のフォルダに `SPEC.md` として置いてからClaude Codeに読ませる。フェーズ1から順に作らせ、各フェーズの完了条件（11章）で確認する。

### 手順

1. この仕様書をMarkdown形式でダウンロードし、`SPEC.md` という名前で保存する。5章の図はMarkdownに入らない場合があるが、同じ内容を文章でも書いてある
2. 新しいフォルダ（例: `overseas-poker`）に `SPEC.md` と、下の `CLAUDE.md` を置く
3. そのフォルダでClaude Codeを起動し、下の「最初の指示文」を貼る
4. フェーズごとに動作を確認し、問題なければ次のフェーズへ進める

### 用意するアカウント

| サービス | 用途 | 費用 |
| --- | --- | --- |
| GitHub | コード置き場と定期実行（GitHub Actions） | 無料（公開リポジトリ） |
| Cloudflare | サイトの公開 | 無料 |
| Anthropic Console | AI巡回用のAPIキー | 従量課金（月数ドルの想定、9章） |
| Googleフォーム | 誤り報告の受付 | 無料 |

### 最初の指示文（Claude Codeに貼る）

```text
SPEC.md を読んでください。読み終えたら、実装前に「前提として置いたこと」と「確認したいこと」を箇条書きで出してください。
私の回答のあと、フェーズ1（サンプルデータで動く静的サイト）から実装を始めてください。
各フェーズの最後に、SPEC.md の完了条件を1つずつ自己チェックして結果を報告してください。
大会データは推測で埋めず、不明な値は null にしてください。
```

### CLAUDE.md（プロジェクトの常設ルール）

```markdown
# 海外ポーカー大会まとめ（日本語サイト）
- 仕様は SPEC.md が正。変える時は先に提案する
- 大会データを推測で埋めない。不明は null。数値には必ず sourceUrl を付ける
- 日本国内開催とオンライン大会は収録しない
- オンラインカジノ・オンラインポーカー運営サイトへのリンク、ボーナス、オンラインサテライト情報を一切出さない（config/blocked-domains.yaml）
- 大会名・イベント名・会場名は英語の原文のまま。画面の文言は日本語
- 広告・アフィリエイト・スポンサー枠・有料機能は初期リリースでは入れない（入れるときは SPEC.md 10章のルールに従う）
- 変更後は npm run validate と npm test を通してからコミットする
```

## 1. 目的と対象範囲

日本のプレイヤーが、海外のライブ（対面）ポーカー大会を予算と時期で探せる日本語サイトを作る。データはAIが公式情報を定期的に巡回して更新し、人は例外だけを確認する。

### 対象

- 日本国外で開催されるライブトーナメントのシリーズ（フェスティバル）と、その中の各イベント
- 最初は主要ツアー（WSOP、WPT、EPT、APT、Triton）から始め、アジア太平洋の中規模シリーズへ広げる
- 開催予定は向こう約12か月分。推定に使う過去の開催実績は直近3年分まで

### 対象外（やらないこと）

- 日本国内で開催される大会。主催が海外ブランドでも、開催国が日本なら除外する（例: JOPT）
- オンライン大会、オンラインサテライト、入金ボーナスなど、オンラインギャンブルにつながる情報
- キャッシュゲーム情報、会員登録、コメント・掲示板

### 想定ユーザー

- 海外遠征を考えている日本のアマチュア〜セミプロ
- 「3月にアジアで、バイイン10万円以内の大会は？」のように、時期・地域・予算で探す人

## 2. 画面と機能

画面は4つに絞る。トップで条件に合う大会を探し、カレンダーで時期を眺め、シリーズ詳細でスケジュールと公式リンクを確かめる流れにする。

| 画面 | URL | 役割 |
| --- | --- | --- |
| 大会を探す（トップ） | `/` | フィルターで自分に合う大会を探す |
| カレンダー | `/calendar` | 月ごとに開催シリーズを一覧する |
| シリーズ詳細 | `/series/{seriesId}` | スケジュール全体、公式リンク、過去実績 |
| このサイトについて | `/about` | 免責、データの作り方、プライバシー |

### 大会を探す（トップ）

- 上部にフィルター、下に結果を出す。結果はシリーズ単位のカードで、カード内に条件に合うイベントを最大3件と「ほか◯件」を出す
- カードの表示項目: シリーズ名（英語）、国旗と都市、会期、バイインの幅（約◯万〜◯万円）、メインイベントの目安（参加・優勝賞金）、バッジ、★ボタン
- 並び替え: 開催日が近い順（既定）、バイインが安い順、優勝賞金の目安が大きい順
- フィルターの状態はURLのクエリに保存し、共有やブックマークができるようにする
- 0件のときは「バイイン上限を1段階上げる」など、条件をゆるめる候補を出す

| フィルター | 形式 | 選択肢 |
| --- | --- | --- |
| 期間 | プリセット＋期間指定 | 今月、3か月以内、6か月以内、期間指定 |
| 地域 | チップ（複数選択） | アジア、ヨーロッパ、北米、オセアニア、中南米、その他。展開すると国を選べる |
| バイイン（円換算） | プリセット＋最小・最大入力 | 〜3万円、3〜10万円、10〜30万円、30〜100万円、100〜300万円、300万円〜 |
| ゲーム | チップ | NLH、PLO（4〜6枚）、ミックス、ショートデック、その他 |
| 種類 | チップ | メインイベント、ハイローラー、サイドイベント |
| キーワード | テキスト | 大会名、会場名、都市名（日本語・英語どちらでも） |
| ★のみ | トグル | お気に入りだけを表示 |

### カレンダー

- 月表示で、シリーズを開始日から終了日までの横棒で出す。地域ごとに色を分け、凡例を付ける
- 横棒を押すとシリーズ詳細へ移動する
- 地域・バイイン・★のフィルターはトップと共通にする
- スマホでは月ごとのリスト表示に切り替える
- 「カレンダーに追加（.ics）」と、全シリーズの購読用iCalフィードを用意する

### シリーズ詳細

- ヘッダー: シリーズ名、会場・都市・国、会期（現地日付）、日本との時差、通貨と換算レート、最終確認日時、バッジ
- ボタン: 公式サイト、公式スケジュール（PDFなど）、カレンダーに追加、★
- 注意ボックス: AIが集めた情報であることと、公式確認のお願い（8章の文面）
- メインイベントの要約: バイイン、保証額（GTD）、参加数の目安、優勝賞金の目安、根拠の年と出典リンク
- スケジュール表: 日付ごとにまとめる。列は「日付・開始時刻（現地）」「#」「イベント名（英語）」「バイイン（現地通貨＋約◯円）」「ゲーム」「形式」「GTD」「参加目安」「優勝目安」。ページ内でバイインとゲームを絞り込める。スマホではカード表示にする
- 過去の開催: 同シリーズ・同会場の過去開催の年、メインの参加数、優勝賞金、出典
- 「情報の誤りを報告」リンク

### このサイトについて

- 免責、データの作り方、推定の方法、更新頻度、プライバシーポリシー、法令に関する注意、依存症の相談窓口、問い合わせ先

### 追加する機能（最小限）

- ★お気に入り: ログイン不要。端末（localStorage）に保存し、読み書きは失敗しても画面が壊れないようにする
- カレンダー追加（.ics）とiCalフィード
- 最終確認日時と情報源の表示
- 誤り報告: Googleフォームへのリンク。シリーズ名とURLを事前入力する
- NEW・更新バッジ: 7日以内に追加・変更されたシリーズに付ける
- 日本との時差表示

### 入れない機能

- 会員登録、コメント、掲示板
- オンラインサテライトや入金ボーナスの案内（8章の法令上の理由）
- 航空券や為替のリアルタイム比較
- イベント単位の個別ページ（ファイル数が膨らむため。イベントはシリーズ詳細の中で見せる）
- 広告・アフィリエイト・スポンサー枠・有料機能（初期リリース。将来の候補は10章）

## 3. 表示ルール

画面の文言は日本語にし、大会名・イベント名・会場名は公式の英語表記のまま出す。金額は現地通貨の原額を主にして、円換算を「約」付きで添える。

| 項目 | ルール | 表示例 |
| --- | --- | --- |
| シリーズ名・イベント名・会場名 | 公式の英語表記のまま。翻訳しない | APT Jeju Classic 2027 / NLH Main Event |
| 国・都市 | 日本語と英語を併記 | 韓国・済州（Jeju） |
| バイイン | 現地通貨の原額を主、円換算を従で併記 | €5,000（約◯◯万円） |
| 円換算の丸め | 有効数字2桁で丸め、万・億で表記。1万円未満は百円単位 | 約3.2万円、約85万円、約1,200万円、約1.5億円 |
| 換算レート | 1日1回更新。画面下部にレートと日付を出す | 1 EUR = ◯◯円（YYYY-MM-DD時点） |
| 円換算できない通貨 | 為替データが無い通貨（Frankfurterがレートを出していない通貨など）は現地通貨だけを出し、円換算は「—」。円のバイイン条件では「判定できない」として結果から外し、その件数を出す | NT$◯◯,◯◯◯（円換算 —） |
| 日付・時刻 | すべて現地時間で出し「現地」と明記。シリーズのヘッダーに日本との時差を出す | 3/7（日）12:00 現地、日本より−8時間 |
| 複数日のDay 1 | まとめて出し、詳細は折りたたむ | Day 1A–1D（3/7–3/10） |
| 不明な値 | 「—」を出す。推測で埋めない | — |
| 推定値 | 「目安」ラベルと根拠（年・出典）を必ず付ける | 優勝 約◯◯万円（目安・2026年実績） |

### ステータスとバッジ

- シリーズの状態は「スケジュール未発表」「スケジュール公開」「開催中」「終了」「中止・延期」の5つ
- 「開催中」「まもなく（14日以内）」「NEW」「更新」は閲覧時の日付で判定する。毎日のビルドに頼らない
- 「NEW」は追加（firstSeenAt）から7日以内、「更新」は変更（lastChangedAt）から7日以内のシリーズに付ける

### 外部リンク

- 出すのは公式（主催者・会場）のページだけ。アグリゲーターやニュースサイトへのリンクは出さない
- 新しいタブで開き、`rel="noopener"` を付ける
- 広告・アフィリエイトのリンクは初期リリースでは置かない（入れるときのルールは10章）

### 見た目

- スマホを優先し、主な操作は片手で届く位置に置く
- 情報の密度を抑える。広告は初期リリースでは置かない（入れる場合も1画面に1枠まで）
- 地域の色分けはカレンダーとカードのアクセントだけに使う
- 文字のコントラストはWCAG AA以上にする

## 4. データモデル

データはリポジトリ内のJSONファイルで持ち、データベースは使わない。シリーズ1件を1ファイルにし、過去実績は「同シリーズ・同会場」の系譜（lineage）ごとに分ける。

### ファイル構成

```text
data/
  series/{seriesId}.json   シリーズ1件＝1ファイル（イベントを含む）
  history/{lineage}.json   同シリーズ・同会場の過去実績
  fx.json                  為替レート（1通貨あたりの円）
  _pending/                公式情報が見つからず保留中の候補（公開しない）
  _meta/state.json         URLごとのハッシュ、最終取得日時、実行ログ、API使用量
config/
  sources.yaml             巡回先リスト（7章）
  blocked-domains.yaml     リンクも保存も禁止するドメイン（8章）
  site.yaml                サイト名、誤り報告フォームのURLなど
```

### 型定義

同じ形をzodでも定義し、巡回側とサイト側で共有する。

```ts
type Region = 'asia' | 'europe' | 'north_america' | 'oceania' | 'latin_america' | 'other';

interface Series {
  id: string;                 // "apt-jeju-classic-2027"
  lineage: string;            // 同シリーズ・同会場の系譜キー "apt-jeju-classic@jeju"
  name: string;               // 公式の英語表記 "APT Jeju Classic 2027"
  tour: string | null;        // "APT" | "EPT" | "WPT" | "WSOP" | "Triton"。独立系は null
  venue: {
    name: string;             // "LES A Casino"
    city: string;             // "Jeju"
    cityJa: string | null;    // "済州"。抽出時にAIが付ける。不明なら英語のみ表示（国名は Intl.DisplayNames で日本語化）
    country: string;          // ISO 3166-1 alpha-2。"JP" は保存しない
    timezone: string;         // IANA "Asia/Seoul"
  };
  region: Region;
  startDate: string;          // YYYY-MM-DD（現地）
  endDate: string;
  currency: string | null;    // ISO 4217 "KRW"。金額がまだ発表されていなければ null
  status: 'announced' | 'schedule_published' | 'ongoing' | 'completed' | 'cancelled' | 'postponed';
  officialUrl: string;        // 表示する公式ページ
  scheduleUrl: string | null; // スケジュールのページやPDF
  sources: string[];          // 抽出に使ったURL（表示しないものも含む）
  lastCheckedAt: string;      // ISO 8601
  lastChangedAt: string;
  firstSeenAt: string;        // 最初に登録した日時（ISO 8601）。NEWバッジの判定に使う
  confidence: 'high' | 'medium' | 'low';
  events: TournamentEvent[];
}

interface TournamentEvent {
  id: string;                 // `${seriesId}--${eventNo ?? slug}`
  eventNo: string | null;     // "#12"
  name: string;               // 英語の原文 "NLH Main Event"
  eventKey: string;           // 正規化キー "main-event" | "high-roller" | "mystery-bounty" など（6章で使う）
  kind: 'main_event' | 'high_roller' | 'super_high_roller' | 'side_event' | 'satellite' | 'other';
  game: 'NLH' | 'PLO' | 'PLO5' | 'PLO6' | 'MIXED' | 'SHORT_DECK' | 'OTHER' | null; // 出典に書かれていなければ null（メインイベントでも NLH と決めつけない）
  formats: string[];          // 're-entry' | 'freezeout' | 'bounty' | 'mystery-bounty' | 'turbo' | '6-max' | 'ladies' | 'seniors' など
  startDate: string;          // 最初のDay 1の日付
  startTime: string | null;   // "12:00"（現地）
  flights: { label: string; date: string; time: string | null }[];
  buyIn: number | null;       // 総額（現地通貨）
  fee: number | null;         // 内訳が分かる場合の手数料
  currency: string;
  guarantee: number | null;
  startingStack: number | null;
  levelMinutes: number | null;
  sourceUrl: string;
}

interface PastResult {
  lineage: string;
  year: number;
  seriesName: string;         // その年の名称
  eventKey: string;
  eventName: string;
  game: string;
  buyIn: number;
  currency: string;
  entries: number | null;     // エントリー数（リエントリーを含む）
  prizePool: number | null;
  firstPrize: number | null;
  sourceUrl: string;          // 必須
  retrievedAt: string;
}

interface FxRates {
  date: string;               // レートの基準日
  provider: string;           // "frankfurter"
  jpyPerUnit: Record<string, number>; // 1通貨あたりの円。例: { "USD": <円>, "EUR": <円> }
}
```

### lineage（系譜）の決め方

- 「シリーズ名から年を除いたもの」と「開催都市」で作る。例: `ept-barcelona@barcelona`、`apt-taipei@taipei`
- 同じ都市でも名前が違えば別の系譜にする。APT Jeju Classic（1月）とAPT Jeju（10月）は別扱い
- 移転で都市が変わったら新しい系譜にする。WSOP Europeは2026年にPragueへ移ったため、Prague開催分だけを参照する（[PokerNews](https://www.pokernews.com/news/2025/12/2026-wsop-europe-schedule-released-new-home-new-dates-50239.htm)）
- 同じ都市内で会場だけ変わった場合は同じ系譜とし、画面に「会場変更あり」と出す

### 検証ルール（保存前に必ず通す）

1. 開催国が `JP` なら除外する（国内大会）
2. オンライン開催（会場が online、名称に Online を含むなど）は除外する
3. 必須項目: name、startDate、endDate、officialUrl、各イベントの sourceUrl。金額（buyIn・guarantee）があるときは通貨（currency）も必須
4. 日付: start ≦ end。イベント日はシリーズ会期の前後1日以内。2年以上先の日付は要確認に回す
5. 金額: buyIn > 0、通貨はISO 4217。1シリーズの通貨は原則と1種類
6. 過去実績: firstPrize ≦ prizePool ≦ entries × buyIn × 1.05、entries ≧ 2、sourceUrl 必須
7. リンク: blocked-domains.yaml に該当するURLは保存しない
8. 大きな変化（イベント数が30%以上減った、会期が変わった、既存シリーズが消えた）は自動公開せず、要確認PRに回す

## 5. 自動更新パイプライン

巡回はGitHub Actionsで毎日動かし、内容が変わったページだけをAIに読ませる。検証に通った変更は自動で公開し、怪しい変更は人が確認してから公開する。

*Diagram: 変化があった時だけAIが読み、怪しい変更は人が確認してから公開する (自動更新の流れ · 5ステップ、分岐2か所)*

変化のないページではAIを呼ばないので費用がかからず、検証に落ちた変更は公開前に止まる。為替の更新と大会後の結果収集は、別のジョブで同じように動く。

### ジョブと実行タイミング

GitHubのcronはUTCで書く。すべてのジョブに同じ `concurrency` グループを付けてコミットの衝突を防ぎ、手動実行（workflow\_dispatch）もできるようにする。

| ジョブ | 実行（日本時間） | cron（UTC） | 内容 |
| --- | --- | --- | --- |
| crawl.yml | 毎日3:00。月曜は全シリーズ、それ以外の日は開催30日前〜開催中のシリーズだけ | `0 18 * * *` | 発見、取得、差分判定、AI抽出、検証、コミットまたは要確認PR |
| results.yml | 毎日4:00 | `0 19 * * *` | 終了から3〜10日のシリーズの結果を取り、`data/history/` に保存 |
| fx.yml | 毎日9:30 | `30 0 * * *` | 為替を更新する。crawl.yml の最終成功日が8日以上前ならIssueを作る |
| ci.yml | PRの作成・更新時 | — | 型チェック、テスト、データ検証、ビルド、禁止ドメインのリンク検査 |

### 1回の巡回の流れ（crawl.yml）

1. 発見: 公式サイトのスケジュール一覧と発見用カレンダーから、未登録のシリーズ候補を探す。候補ごとに公式ページを探して紐づけ、見つからなければ `_pending/` に置く
2. 取得: 各シリーズのスケジュールページやPDFを取得し、本文をMarkdownに変換する
3. 差分判定: 変換後の本文のハッシュを `_meta/state.json` の値と比べる。同じなら次のシリーズへ進み、AIは呼ばない
4. AI抽出: Haiku 5.5に4章のスキーマで構造化出力させる。検証に落ちたらSonnet 5.5で1回だけやり直す
5. 検証: 4章の検証ルールを通し、日本開催とオンラインのものは捨てる
6. 反映: 問題がなければ `data/` を更新してmainにコミットする。大きな変化や検証エラーは、差分の説明付きで要確認PRかIssueにする
7. 公開: mainへのコミットをきっかけに、Cloudflareが自動でビルドして公開する

### AIへの指示（抽出プロンプトの要点）

- 入力: ページ本文（Markdown）、取得元URL、シリーズの既知情報（名前・会期・通貨）
- ルール: 書かれている事実だけを抜き出し、書かれていない項目は null にする。金額は数字だけ（通貨記号とカンマは除く）、日付はYYYY-MM-DD、イベント名は原文のまま
- 除外: オンライン開催のイベント、オンラインサテライト、ボーナスや紹介コードに関する記述
- 出力: 4章の型に合うJSONだけ。説明文は返さない

### 失敗したとき

- 取得の失敗（404やタイムアウト）は3回まで再試行する。だめなら前回のデータを残し、最終確認日時は更新しない
- 同じページで抽出の失敗が3回続いたら、Issueを作って人に知らせる
- 実行上限（API呼び出し回数・検索回数）に達したら、その時点で止めてIssueを作る

## 6. 参加数・優勝賞金の目安の出し方

目安は「同じシリーズ・同じ会場（都市）」の直近の開催実績だけから、プログラムで計算する。AIに数字を予想させない。根拠データがなければ「—」を出す。

### 参照する過去実績の選び方

1. 同じ lineage（同シリーズ・同都市）の、直近3年以内の実績だけを使う
2. その中から eventKey と game が同じイベントを選ぶ（例: main-event と NLH）
3. eventKey が一致しなければ、game と形式（バウンティやターボの有無）が同じで、バイインの差が±25%以内のものを選ぶ
4. 候補が複数あれば最も新しい年を使う。見つからなければ目安は出さず「初開催・データなし」とする

### 計算式

Nはエントリー数、Bはバイイン、Pは賞金プール、Gは今回の保証額（GTD）、1stは優勝賞金。prevは前回、nowは今回を表す。

```latex
\hat{N} = N_{\mathrm{prev}}
\qquad
r = \frac{P_{\mathrm{prev}}}{N_{\mathrm{prev}} \times B_{\mathrm{prev}}}
\qquad
\hat{P} = \max\left(\hat{N} \times B_{\mathrm{now}} \times r,\ G_{\mathrm{now}}\right)
\qquad
\widehat{\mathrm{1st}} = \mathrm{1st}_{\mathrm{prev}} \times \frac{\hat{P}}{P_{\mathrm{prev}}}
```

- r は「前回、バイインのうち賞金プールに入った割合」。手数料率が分からなくても過去実績から求まる
- 前回の賞金プールが不明なら、優勝の目安は「前回の優勝賞金 × 今回バイイン ÷ 前回バイイン」とする
- 前回の優勝賞金が不明なら、優勝の目安は出さない（配当率を仮定して作らない）
- バウンティ系イベントの優勝賞金にはバウンティ分を含めず、画面にもその旨を注記する

### 表示

- 一覧カード: 「参加 約2,400」「優勝 約◯◯万円」。エントリー数は上から2桁で丸める
- シリーズ詳細: 「前回 2,354エントリー（2026年）」のように実数と年を出し、出典へリンクする
- ツールチップ: 「同じシリーズ・同じ会場の前回の実績から計算した目安です。実際の結果とは異なります。」
- 「参加数」はリエントリーを含むエントリー数であることを、このサイトについてページで説明する

### 計算例（単体テストにそのまま使う）

| 項目 | 値 |
| --- | --- |
| 対象 | EPT Paris 2027 Main Event（バイイン €5,000、発表ベース） |
| 参照 | EPT Paris 2026 Main Event（€5,300、1,474エントリー、賞金プール €7,075,200、優勝賞金 €1,148,600） |
| r | 0.90566 |
| 推定プール | €6,674,717（前回の0.9434倍） |
| 優勝の目安 | €1,083,585（前回の優勝賞金 €1,148,600 × 0.9434） |

参加数だけの例: APT Taipei 2027 Main Event は、APT Taipei 2026 Main Event の2,354エントリーを使って「約2,400」と出す。

出典: EPT Paris 2026の実績は[pokerfuse](https://pokerfuse.com/cdn2)、2027年のMain Eventバイイン引き下げは[PokerNews](https://www.pokernews.com/news/2026/11/pokerstars-reveals-2027-ept-schedule-buy-in-changes-52777.htm)、APT Taipeiの参加数は[Somuchpoker](https://somuchpoker.com/news/apt-2027-schedule-jeju-taipei)。

### テストで確かめるケース

- 一致する過去実績がない → 参加・優勝とも null
- バイインが±25%の境界ちょうど → 一致扱い
- GTDが推定プールを上回る → GTDを使う
- 前回の賞金プールが不明 → バイイン比で計算
- 前回の優勝賞金が不明 → 優勝は null
- 別都市の同名シリーズ（例: EPT Barcelona）は参照しない

## 7. 情報源と取得ルール

大会の中身は公式サイトから取り、アグリゲーターは新しいシリーズを見つけるためだけに使う。画面に出すリンクも公式だけにする。

### 初期の巡回先（config/sources.yaml）

| 種類 | 名前 | URL | 使い方 |
| --- | --- | --- | --- |
| 公式 | WSOP（Las Vegas、Europe、Paradise、Circuit） | https://www.wsop.com | スケジュールと結果 |
| 公式 | WPT（World Poker Tour） | https://www.worldpokertour.com | スケジュールと結果 |
| 公式 | EPT・PokerStars LIVE | https://www.pokerstarslive.com | スケジュールと結果 |
| 公式 | APT（Asian Poker Tour） | https://www.theasianpokertour.com | スケジュールと結果 |
| 公式 | Triton Poker | https://triton-series.com | スケジュールと結果 |
| 発見用 | Somuchpoker 大会カレンダー（アジア太平洋） | https://somuchpoker.com/poker-calendar | 新シリーズの発見のみ。リンクは出さない |
| 発見用 | PokerNews 大会カレンダー | https://www.pokernews.com/poker-tournaments/ | 新シリーズの発見のみ。リンクは出さない |
| 発見用 | Card Player 大会カレンダー（米国中心） | https://www.cardplayer.com/poker-tournaments/ | 新シリーズの発見のみ。リンクは出さない |

- 初回の実装時に全URLの生存確認（応答コードとリダイレクト先）を行い、変わっていれば sources.yaml を直す。Tritonは tritonpokerseries.com の表記もあるため特に確認する
- 公式サイトにはオンラインのサテライト案内が混じることがある。表示するのはライブ大会のページだけにし、8章の禁止ドメインにかかるリンクは保存しない

```yaml
# config/sources.yaml の1件分の例
- id: apt
  name: Asian Poker Tour
  kind: official            # official | discovery
  url: https://www.theasianpokertour.com
  region: asia
  schedulePages: []         # 見つかったスケジュールページは自動で追記する
```

### 取得のルール

- robots.txt に従い、禁止されたパスは取りに行かない
- 同じドメインへのアクセスは1秒に1回以下にし、User-Agentに連絡先URLを入れる
- ログインが必要なページとCAPTCHAのあるページは取りに行かない
- 取るのは事実（日付、金額、人数、会場名）だけ。説明文・画像・ロゴは転載しない
- 結果データベース（The Hendon Mobなど）は自動巡回しない。過去実績は公式の結果ページから取る
- 公式の情報源が見つからない候補は `_pending/` に置き、公開しない
- JavaScriptで描画されるページは、通常の取得で中身が空のときだけPlaywrightで描画する
- PDFのスケジュールはPDFのままClaudeに渡す。画像しかないスケジュールは画像として渡し、confidence を medium にする

### 動作確認用のサンプル（フェーズ1で手入力する）

2026年12月20日時点で発表済みの2027年シリーズ。会期は現地日付で、ニュース記事から取った値なので、本番データは公式サイトで取り直す。

| シリーズ | 会期 | 会場・都市 | 出典 |
| --- | --- | --- | --- |
| APT Jeju Classic 2027 | 2027-01-22〜01-31 | LES A Casino（韓国・済州） | [Somuchpoker](https://somuchpoker.com/news/apt-jeju-classic-2027-festival-preview) |
| WPT LA Poker Classic 2027 | 2027-01-15〜03-07 | Commerce Casino（米国・ロサンゼルス近郊） | [PokerNews](https://pokernews.com/news/2026/09/wpt-la-poker-classic-return-52488.htm) |
| EPT Paris 2027 | 2027-02-09〜02-20 | Le Palais des Congrès（フランス・パリ） | [Somuchpoker](https://somuchpoker.com/news/ept-2027-schedule-dates-main-event-buy-in) |
| Triton ONE Jeju 2027 | 2027-02-25〜03-07 | LES A Casino（韓国・済州） | [Somuchpoker](https://somuchpoker.com/events-calendar/triton/2027/triton-one-jeju-2027) |
| Triton Super High Roller Series Jeju 2027 | 2027-03-07〜03-20 | LES A Casino（韓国・済州） | [Somuchpoker](https://somuchpoker.com/events-calendar/triton/2027/triton-super-high-roller-series-jeju-2027) |
| APT Taipei 2027 | 2027-04-21〜05-03 | Red Space（台湾・台北） | [Somuchpoker](https://somuchpoker.com/events-calendar/apt/2027/apt-taipei-2027) |
| EPT Monte-Carlo 2027 | 2027-04-21〜05-01 | モナコ・モンテカルロ | [公式](https://www.pokerstarslive.com/ept/montecarlo/)（PokerNewsの記事は05-02としているが公式を採用） |
| Triton Super High Roller Series Montenegro 2027 | 2027-05-09〜05-24 | Maestral Resort & Casino（モンテネグロ・ブドヴァ） | [Somuchpoker](https://somuchpoker.com/events-calendar/triton/2027/triton-super-high-roller-series-montenegro-2027) |
| APT Incheon 2027 | 2027-08-11〜08-22 | Paradise City（韓国・仁川） | [Somuchpoker](https://somuchpoker.com/news/apt-incheon-2027-dates-main-event-guarantee) |
| EPT Barcelona 2027 | 2027-08-15〜08-28 | スペイン・バルセロナ | [PokerNews](https://www.pokernews.com/news/2026/11/pokerstars-reveals-2027-ept-schedule-buy-in-changes-52777.htm) |

2027年のWSOP（ラスベガス）は、この時点では日程未発表（[PokerNews](https://www.pokernews.com/tours/wsop/2027-wsop/schedule.htm)）。未発表のシリーズを画面でどう見せるかの確認にも使える。

## 8. 免責文と法令対応

AIが集めた情報であることと公式確認のお願いを、全ページに出す。オンラインギャンブルへの誘導になり得る要素は、リンク・広告・文章のすべてから外す。

### サイトに載せる文面

| 場所 | 文面 |
| --- | --- |
| 全ページのフッター | 本サイトの大会情報は、AIが公開情報をもとに自動で収集・整理したものです。日程・バイイン・賞金・ストラクチャーなどは、変更や誤りを含む可能性があります。参加や渡航の前に、必ず各大会の公式情報をご確認ください。円換算額は参考値です（為替レート: {fxDate}時点）。 |
| シリーズ詳細の上部 | この情報はAIによる自動収集です（最終確認: {lastCheckedAt}）。最新・正確な情報は公式サイトでご確認ください。［公式サイトを開く］ |
| 目安のツールチップ | 参加数・優勝賞金の目安は、同じシリーズ・同じ会場の過去の実績から機械的に計算したもので、実際の結果を保証するものではありません。 |
| 広告表記（収益化を始めてから。ヘッダー下またはフッター） | 本サイトは広告（PR）を掲載しています。 |
| 法令の注意（フッターと「このサイトについて」） | 日本国内からオンラインカジノやオンラインポーカーで賭博をすることは犯罪です。本サイトは海外で開催されるライブ（対面）大会の情報だけを扱い、オンラインギャンブルへの案内は行いません。 |
| 年齢と現地のルール（「このサイトについて」） | 入場や参加の年齢制限、必要な身分証などは国・会場ごとに異なります。現地の法令と会場のルールに従ってください。 |
| 相談窓口（「このサイトについて」） | ギャンブルのことで悩んでいる方は、[依存症対策全国センターの相談窓口](https://www.ncasa-japan.jp/you-do/treatment/treatment-map/)をご利用ください。 |
| 権利の表記（「このサイトについて」） | 大会名・ツアー名は各権利者の商標です。本サイトは各主催者と提携していません。 |

### 法令とルール（実装に反映するもの）

1. オンラインギャンブルへの誘導の禁止: 2025年に改正されたギャンブル等依存症対策基本法の第9条の2（2025年9月25日施行）は、ネットで不特定の人に違法オンラインギャンブルのサイトを示すことと、そこへ誘導する情報を発信することを禁じている（[条文](https://www.shugiin.go.jp/Internet/itdb_housei.nsf/html/housei/21720250625076.htm)、[総務省資料](https://www.soumu.go.jp/main_content/001029943.pdf)）。実装では次を守る
   - オンラインポーカー・カジノ運営会社のドメインを `config/blocked-domains.yaml` に入れ、リンク・保存・アフィリエイトのすべてで拒否する
   - ビルド時に全ページのリンクを検査し、該当が1件でもあればビルドを失敗させる
   - オンラインサテライト、入金ボーナス、紹介コード、オンライン大会は、抽出データに含まれていても捨てる
   - 主催者がオンライン運営会社でも、リンク先はライブ大会の案内ページに限る
2. 日本国内からのオンラインカジノでの賭博は犯罪とされ、検挙例もある（[熊本県の案内](https://www.pref.kumamoto.jp/soshiki/39/247116.html)）。フッターの注意文はこれをもとにしている
3. ステマ規制: 2023年10月1日から、アフィリエイト広告であることが分かる表記が必要になった（[A8.netの案内](https://support.a8.net/ec/news/202308_01.pdf)）。広告を入れるときは、リンクの近くに「PR」を出し、サイト全体の広告表記も置く
4. プライバシー: アクセス解析（収益化後は広告の計測も）で外部にデータを送ることを、プライバシーポリシーに書く
5. 著作権: 公式サイトや記事の文章・画像は使わず、事実だけを表の形で載せる
6. 収益化前の確認: オンライン関連の扱いには解釈の幅がある。収益化の前に、この分野に詳しい弁護士に一度確認してもらう

```yaml
# config/blocked-domains.yaml（例。運用しながら追加する）
- ggpoker.com
- natural8.com
- pokerstars.com      # オンライン本体。ライブ情報の pokerstarslive.com は許可
- wptglobal.com
- 888poker.com
- partypoker.com
- coinpoker.com
```

## 9. 技術構成・無料公開先・ランニングコスト

サイトは静的サイトとしてCloudflareに無料で置き、巡回はGitHub Actionsで動かす。お金がかかるのはClaude APIの利用料だけで、想定の規模なら月約4ドルに収まる。

### 構成

| 役割 | 採用するもの | 理由 |
| --- | --- | --- |
| サイト生成 | Astro（静的出力）＋TypeScript | ページが軽く、検索エンジンに強い |
| 見た目 | Tailwind CSS | 素早く整った見た目にできる |
| フィルター | Preactの小さな部品（Astroのアイランド） | 必要な部分だけJavaScriptを読む |
| カレンダー | FullCalendar（MITライセンスの標準プラグイン: dayGrid、list） | 複数日の横棒とスマホ用リスト表示が揃っている |
| 巡回スクリプト | Node.js（LTS）＋TypeScript、@anthropic-ai/sdk、zod、cheerio、Readability＋Turndown（HTML→Markdown）、Playwright（必要時のみ） | サイトと型を共有できる |
| AI | Claude API。抽出はHaiku 5.5、検証に落ちたらSonnet 5.5で再実行 | 安く、構造化出力でJSONの形を固定できる |
| 定期実行 | GitHub Actions（cron） | 公開リポジトリなら無料 |
| 公開 | Cloudflare Workers（静的アセット）。Cloudflare Pagesでも可 | 無料で、静的ファイルへのリクエストが無制限 |
| 為替 | Frankfurter API v2（各国の中央銀行などの公表レートをまとめた値） | 無料・キー不要・商用利用可 |
| アクセス解析 | Cloudflare Web Analytics | 無料でプライバシー重視 |
| 誤り報告 | Googleフォーム | サーバー不要 |

### AIの使い方

- APIの構造化出力（`output_config.format` に `type: "json_schema"`）でスキーマを渡し、返ってくるJSONの形を固定する（[Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)）
- 抽出の指示は「ページに書かれていることだけを抽出し、書かれていなければ null」とする
- 新しいシリーズの発見と過去の結果探しにはAPIのWeb検索ツールを使い、1回の実行ごとに上限回数を決める
- Haiku 5.5は入力10万トークン以下だと単価が安い。長いページは10万トークン未満に分割して渡す
- モデル名は `config/site.yaml` に置き、コードに直接書かない

### 公開先の選び方

- Cloudflareの静的アセットは、リクエストが無料かつ無制限（[Cloudflare Docs](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations)）。無料プランは1バージョンあたり2万ファイル、1ファイル25MiBまで（[Limits](https://developers.cloudflare.com/workers/platform/limits)）
- CloudflareはWorkersを主力のアプリ基盤としており、Pagesの用途の多くをWorkersでまかなえる（[Cloudflare Docs](https://developers.cloudflare.com/pages/llms-full.txt)）。Pagesを使う場合も、無料プランで月500回までビルドでき、毎日の更新に足りる（[Pages Limits](https://developers.cloudflare.com/pages/platform/limits)）
- Vercelの無料（Hobby）プランは非商用に限られ、アフィリエイトが主目的のサイトや広告の掲載は商用扱いになる（[Vercel](https://vercel.com/docs/v2/platform/fair-use-policy)）。後で収益化する可能性があるので使わない
- 最初は無料の `*.workers.dev` のアドレスで公開する。収益化の前に独自ドメイン（有料）へ移すと、ASPの審査や信頼の面で有利
- イベントごとの個別ページを作らないのは、このファイル数の上限に備えるため

### GitHub Actions

- 公開リポジトリでは、GitHubの標準ランナーの利用が無料（[GitHub Docs](https://docs.github.com/en/actions/reference/usage-limits-billing-and-administration)）
- 公開リポジトリの定期実行は、60日間リポジトリに動きがないと自動で止まる。最終実行日を監視し、止まっていたらIssueを作る仕組みを入れる
- APIキーはGitHubのSecretsに入れ、コードやログに出さない

### ランニングコスト

Claude APIの料金は、100万トークンあたりHaiku 5.5が入力0.10ドル・出力0.50ドル（入力10万トークン以下）、Sonnet 5.5が入力2ドル・出力10ドル。Web検索は1,000回あたり10ドルで、Web取得ツールは追加料金なし（2026年12月20日時点、[料金表](https://platform.claude.com/docs/en/about-claude/pricing)）。

| 処理（月あたり） | 想定量 | 概算 |
| --- | --- | --- |
| ページ抽出（Haiku 5.5） | 80回 × 入力2万・出力3千トークン | $0.28 |
| 再実行（Sonnet 5.5） | 8回 × 入力2万・出力3千トークン | $0.56 |
| Web検索の手数料 | 100回 | $1.00 |
| 検索結果の読み込み（Sonnet 5.5） | 100万トークン | $2.00 |
| 合計 | — | 約$3.84 |

- Cloudflare、GitHub（公開リポジトリ）、Frankfurterは無料。独自ドメインだけは任意で有料
- 暴走防止として、1回の実行あたりのAPI呼び出し回数と検索回数の上限を設定ファイルに置き、超えたら止めてIssueを作る。Anthropic Console側でも利用上限を設定しておく

### 性能と品質

- スマホのLighthouseで各指標90点以上
- 検索用インデックス（向こう12か月のイベント一覧）は圧縮後300KB以下を目安にする
- schema.orgのEvent（JSON-LD）、サイトマップ、OGPを出力する
- 単体テスト: 円換算と丸め、目安の計算、検証ルール。E2Eテスト: フィルターとカレンダーの基本操作

## 10. 収益化（初期リリースでは入れない）

初期リリースでは、広告・アフィリエイト・スポンサー枠・有料機能を入れない。まず使ってもらい、アクセス数が見えてから下の候補を上から順に検討する。判断材料になる訪問数と人気ページは、9章のCloudflare Web Analyticsで初期から取っておく。

### 候補（始めやすい順）

| 方法 | 中身 | 始める目安 | 注意 |
| --- | --- | --- | --- |
| 投げ銭 | フッターと「このサイトについて」に応援リンクを1つ置く（noteのチップ、OFUSEなど） | いつでも | noteはカード払いで手数料5%、残りから利用料10%、振込1回270円（[note](https://www.help-note.com/hc/ja/articles/360011358873)） |
| 楽天アフィリエイト | シリーズ詳細に「旅行の準備（PR）」枠を足し、開催都市の楽天トラベル（ホテル・航空券）へリンクする | 開催都市ごとのリンクを作れたら（サイト審査なし） | 利用額の1%（観光体験は専用リンクで2%）。対象はクリック後の最初の予約で、予約日の翌々月末までに利用が終わるもの。海外宿泊はBooking.comとRakuten Travel Xchangeが扱う地域だと対象外（[楽天トラベル](https://travel.rakuten.co.jp/affiliate/guide/)）。開催が近いシリーズにだけ出し、都市ごとに対象か確かめる |
| 海外のアフィリエイト | Agoda・Trip.com（ホテル）、Airalo（eSIM）、ポーカー学習ツール（Poker Academyなど）。まとめて申請できる[Travelpayouts](https://www.travelpayouts.com/blog/?p=30932)もある | 楽天の対象外になる開催都市が多いとき | Trip.comはホテル5.5%・航空券1%（[Awin](https://ui.awin.com/merchant-profile/22405?pid=51861)）、Airaloは10%が目安（[Airalo](https://www.airalo.com/m/resources/airalo-affiliate-program)）、Poker Academyは20〜30%の継続報酬（[Poker Academy](https://poker.academy/affiliates)）。ギャンブル関連とみなされ、審査で断られることがある |
| スポンサー枠 | 「スポンサー（PR）」枠を1つ、月額で直接売る。相手はポーカースクールやコーチ、国内のポーカー店、遠征ツアーを扱う旅行会社、日本からの参加者を増やしたい海外の大会主催者など | 月間の訪問数を示せるようになってから | オンラインポーカー・カジノの関係先は受けない。大会の並び順や目安の数字はスポンサーで変えない |
| ツアー提携 | 大会に合わせた遠征ツアーを旅行会社が企画・販売し、サイトはリンクで紹介して成果報酬や掲載料を受け取る | スポンサー枠と同じ頃 | リンクで紹介して成果報酬を受け取るだけなら旅行業に当たらない、とした観光庁の回答例がある。問い合わせに個別に応じて特定の業者を勧めると媒介に当たり、登録が要る（[観光庁、2024年](https://www1.mlit.go.jp:8088/appli/content/001742196.pdf)） |
| 有料記事・メンバーシップ | noteで遠征ガイド（カジノでの登録、両替、現地の移動など）を有料記事にする。または月額メンバーシップで新着大会の週報を出す | 常連の読者がついてから | サイトに会員機能を作らずに済む。手数料は投げ銭と同じ。大会情報そのものは無料のまま |
| 表示型の広告 | AdSenseなどで広告を自動で出す | 訪問数が十分になってから | Googleが配信を絞るのはオンラインギャンブルのコンテンツで、例はオンラインカジノやそれを宣伝するまとめ・アフィリエイトサイト（[Google](https://support.google.com/publisherpolicies/answer/10437963)）。画面が散らかるので最後に検討する |

数字は2026年12月20日に各社の案内で確かめたもの。始めるときに規約で取り直す。

### やらないこと

- オンラインポーカー・カジノ（GGPoker、PokerStars、Natural8、WPT Globalなど）の広告、アフィリエイト、ボーナスコード、オンラインサテライトの案内。日本向けには違法になりうる（8章）
- ステーキング（大会への出資）の仲介
- 大会の並び順や参加数・賞金の目安を、お金で変える有料掲載

### 入れるときのルール

1. 始める前に、オンラインカジノ規制に詳しい弁護士に確認する
2. 広告や紹介リンクの近くに「PR」を出し、サイト全体の広告表記（8章の文面）も置く
3. リンクには `rel="sponsored nofollow noopener"` を付ける
4. 枠は1画面に1つまで。置き場所はシリーズ詳細と「このサイトについて」を基本にする
5. 枠の中身は `config/affiliates.yaml` で管理し、URLが空の枠は出さない
6. リンク先のドメインが `blocked-domains.yaml` に当たればビルドを失敗させる
7. プライバシーポリシーに、広告や計測の事業者と送るデータを書き足す

## 11. 実装フェーズと完了条件

5つのフェーズに分けて作る。画面を先に完成させ、AI巡回はその後につなぐ。各フェーズは、完了条件をすべて満たしてから次へ進む。

| フェーズ | 作るもの | 完了条件 |
| --- | --- | --- |
| 1. 画面の骨組み | Astroのサイト、4画面、フィルター、カレンダー、免責文、7章のサンプル10シリーズ（手入力）、Cloudflareへの公開 | 公開URLで4画面が動く。フィルターを組み合わせても結果が正しく絞れる。幅375pxのスマホで崩れない。全ページに免責文が出る |
| 2. 為替と円換算 | 為替の毎日更新、円換算と丸め、レートの日付表示 | 3章の丸めの例どおりに表示される。為替APIが落ちても、直前のレートで表示が続く |
| 3. AI巡回 | sources.yaml、取得・差分判定・AI抽出・検証・コミット／要確認PR、実行回数の上限、失敗時のIssue | 主要5ツアーの公式サイトから、サンプルと同じシリーズを自動で取り込める。変化のないページではAIを呼ばない。検証に落ちた変更は公開されず要確認PRになる |
| 4. 過去実績と目安 | 終了後の結果収集、過去3年分の初回取り込み、6章の計算と表示 | 6章のテストケースがすべて通る。出典のない実績が保存されない |
| 5. 仕上げ | ★お気に入り、.icsとiCalフィード、JSON-LD・サイトマップ・OGP、「このサイトについて」とプライバシーポリシー、アクセス解析、誤り報告フォーム | 禁止ドメインのリンクを入れるとビルドが失敗する。スマホのLighthouseが各指標90点以上 |

### 公開前チェック（人が確認する）

- [ ] 8章の文面が所定の場所にすべて出ている
- [ ] 日本開催とオンライン大会が1件も載っていない
- [ ] オンラインポーカー・カジノへのリンクが0件（ビルドの検査結果で確認）
- [ ] サンプルの10シリーズを公式サイトと見比べ、日付とバイインが合っている
- [ ] Anthropic Consoleと設定ファイルの両方で、APIの利用上限を設定した
- [ ] 誤り報告フォームから送信して、届くことを確かめた
- [ ] 検索エンジン除け（noindex と robots.txt の Disallow）を外した。このチェックが終わるまでは `config/site.yaml` の `noindex: true` で付けておく

## 変更履歴

- 2026-12-20: Series に `firstSeenAt` を追加し、NEW と更新を区別。円換算できない通貨の表示を追加。公開前チェックまで noindex を付けることを追加（所有者の承認済み）
- 2026-12-20: Series.currency と TournamentEvent.game を null 可に変更し、検証ルール3を「金額があるときは通貨が必須」に変更。EPT Monte-Carlo 2027 の会期を公式どおり 05-01 終了に訂正（所有者の承認済み）
