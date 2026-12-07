# Hammerspoonによるブラウザ自動操作（楽天FX CSV取得・X自動投稿）

[Hammerspoon](https://www.hammerspoon.org/) を使って、Chromeを自動操作する2つのスクリプト。

- `rakuten_fx.lua`: 楽天FX証券 WebTraderの約定照会・注文照会CSVを自動でダウンロードする
  - ホットキー（`cmd+shift+t`）で、約定照会→注文照会の順にCSVをダウンロードフォルダへ保存する
  - fx-reviewアプリの「CSV取り込み」画面からも呼び出せる（ローカルHTTPブリッジ）。開始日を指定して
    ボタンを1つ押すと、約定履歴→注文履歴の順にダウンロードして、そのままアプリ側で取り込みまで行う
- `x_post.lua`: fx-reviewアプリの「X投稿文（100日チャレンジ）」画面で承認した投稿文を、
  Xへ自動投稿する（ローカルHTTPブリッジ）

## 導入

1. [Hammerspoon](https://www.hammerspoon.org/) をインストールする
2. `~/.hammerspoon/init.lua` に、このフォルダの2つのスクリプトを読み込む行を足す

   ```lua
   dofile(os.getenv("HOME") .. "/path/to/fx-review/hammerspoon/rakuten_fx.lua")
   dofile(os.getenv("HOME") .. "/path/to/fx-review/hammerspoon/x_post.lua")
   ```

   （`path/to/fx-review` は、このリポジトリを置いた場所に置き換える。X自動投稿を使わない場合は
   `x_post.lua` の行は無くてよい）
3. Hammerspoonメニュー → **Reload Config**
4. 初回は、画面収録・アクセシビリティなどの権限をmacOSから求められるので許可する
5. Chromeで楽天FX WebTrader・Xにログインしておく（タブが開いていれば、裏のタブでもよい）

## 使い方（楽天FX CSV自動ダウンロード）

### ホットキーから

1. Chromeで楽天FX WebTraderにログインしておく
2. `cmd+shift+t` を押す
3. 開始日を入力する（例：`2026/11/01`）。終了日は指定しない（当日まで）
4. 約定照会・注文照会の順にCSVが `~/Downloads` に保存される

### fx-reviewアプリから

1. Chromeで楽天FX WebTraderにログインしておく（Hammerspoonが裏で操作する）
2. fx-reviewアプリの「CSV取り込み」画面を開く
3. 「楽天FXから自動取得」で開始日を入れて、「約定履歴・注文履歴を自動取得して取り込む」ボタンを押す
4. 約定履歴→注文履歴の順にダウンロードされ、確認なしでそのままfx-review側に取り込まれる
   （手でファイルを選んだり、内容を確認して「取り込む」を押したりする手間がない）
5. 取り込みが終わると、ChromeのタブもfxreviewアプリのタブへHammerspoonが自動で切り替える
   （`/focus-app`。見つからない場合は何もせず、WebTraderのタブが前面のままになる）

アプリ側は `http://127.0.0.1:17391` にローカルで待ち受けているHammerspoonのHTTPサーバーへ
リクエストする。フロントエンドの設定は `frontend/.env.example` の
`VITE_RAKUTEN_BRIDGE_URL` を参照。`npm run dev`（Viteの開発サーバー）で動かしているときは
既定で有効。本番ビルドで使いたい場合は `frontend/.env.local` に明示的に設定する。

## 使い方（X自動投稿・100日チャレンジ）

1. Chromeで `x.com`（または `twitter.com`）にログインしておく
2. fx-reviewアプリの「X投稿文（100日チャレンジ）」画面を開き、Geminiで投稿文を生成する
   （Gemini APIの呼び出しは `backend` の手元サーバー側。`backend/README` または
   `backend/.env.local.example` の `GEMINI_API_KEY` を参照）
3. 生成された投稿文を確認し、「承認して投稿」を押す
   - 内容が気に入らなければ修正指示を入れて再生成できる
4. Hammerspoonが、Xのタブを探して前面に出す（無ければ投稿作成画面を新しいタブで開く）→
   本文欄に投稿文を入力 → 投稿ボタンを押す、の順に自動操作する
5. 投稿が完了すると、アプリ側に完了が表示される

アプリ側は `http://127.0.0.1:17392` にローカルで待ち受けているHammerspoonのHTTPサーバーへ
リクエストする。フロントエンドの設定は `frontend/.env.example` の
`VITE_X_POST_BRIDGE_URL` を参照。`npm run dev`で動かしているときは既定で有効。

### 仕組み・注意点（X自動投稿）

- Xの投稿欄はReact製のリッチエディタのため、`document.execCommand('insertText', ...)` で
  ブラウザのネイティブな入力経路から文字を入れている（`textContent` の直接書き換えでは
  Reactの内部状態に反映されない）
- 投稿ボタンを押したあと、投稿欄が空になったこと（＝投稿が受理された）をもって完了とみなす。
  Xの画面構成が変わった場合はタイムアウトしてエラーになるので、その場合は手動で確認する
- 同時に投稿できるのは1件まで（進行中に次のリクエストが来ると「ほかの投稿が進行中です」エラー）
- Xのタブが見つからない場合は、ログイン済みである前提で投稿作成画面を新しいタブで自動的に開く
  （楽天FX側と違い、こちらは自動で開く。ログインしていなければそのまま入力に失敗する）
- `CONFIG.allowedOrigins`（`x_post.lua` 冒頭）に無いオリジンからのリクエストは拒否する。
  本番ドメインから使いたい場合はここに追加する

## 仕組み・注意点（楽天FX CSV自動ダウンロード）

- Chromeの実タブをAppleScript（`execute ... javascript`）で操作しているので、Chromeの
  ウィンドウ・タブ構成を大きく変えない（最小化やスペース移動は問題ない）
- ダウンロードは一度に1件まで（同時に複数リクエストが来たら、後から来た方は
  「ほかの取り込みが進行中です」エラーになる）
- ダウンロードしたファイルは、取り込み後 `~/Downloads/rakuten-imported/` に移動される
  （同じファイルを誤って二重に拾わないため）
- 楽天FX WebTraderのタブが見つからない場合は、エラーメッセージを返すだけで、
  Hammerspoon側で勝手にタブを開いたりログインしたりはしない
- `CONFIG.allowedOrigins`（`rakuten_fx.lua` 冒頭）に無いオリジンからのリクエストは拒否する。
  本番ドメインから使いたい場合はここに追加する
- `/focus-app` は、リクエストの `Origin` ヘッダーで始まるURLのChromeタブを探して前面に出す。
  fx-reviewアプリを開いているタブが無い（別オリジン・別ブラウザ等）場合は何もしない
- **Reload Config**（設定の再読み込み）のたびに古いHTTPサーバーを止めてから起動し直すので、
  何度リロードしてもポートが競合しない

## うまく繋がらないとき

1. `curl http://127.0.0.1:17391/health`（楽天FX）・`curl http://127.0.0.1:17392/health`（X投稿）を
   実行し、それぞれ `OK` が返るか確認する
2. 返らない場合は、Hammerspoonメニュー → **Console** でエラーが出ていないか確認する
   （よくある原因: `init.lua` の `dofile` に書いたパスが実際のクローン場所と違う）
3. それでも不安定な場合は、Hammerspoonを**一度完全に終了して起動し直す**
   （Reload Configではなくアプリごと再起動することで、ポートまわりの古い状態を確実にクリアできる）
