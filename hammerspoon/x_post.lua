-- x_post.lua
-- fx-reviewアプリ（とれみる）の「100日チャレンジ」X投稿を、ローカルHTTPブリッジ経由で
-- Chromeを自動操作して投稿する。
--
-- 使い方:
--   ローカルHTTPブリッジ (127.0.0.1:CONFIG.bridgePort): fx-reviewアプリの
--   「X投稿文（100日チャレンジ）」画面で、Geminiが生成した投稿文をユーザーが
--   承認すると、ここに投稿を依頼する。
--
-- 導入手順は hammerspoon/README.md を参照。rakuten_fx.lua と同じ考え方・構成。

local CONFIG = {
  chromeBundleID = "com.google.Chrome",
  pollInterval   = 0.5,
  pollTimeout    = 20.0,
  postConfirmTimeout = 15.0,
  composeUrl     = "https://x.com/compose/post",

  -- ローカルHTTPブリッジ（fx-reviewアプリとの連携）。rakuten_fx.lua とは別ポート
  bridgePort = 17392,
  -- フロントエンドのオリジン。本番URLを使う場合はここに追加する
  allowedOrigins = {
    ["http://localhost:5173"] = true,
    ["http://127.0.0.1:5173"] = true,
  },
}

------------------------------------------------------------
-- ChromeでJSを実行し、戻り値を文字列で返す（対象: フロントウィンドウのアクティブタブ）
------------------------------------------------------------
local function runJS(js)
  local escaped = js:gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('\n', ' ')
  local script = string.format([[
tell application "Google Chrome"
  set res to execute active tab of front window javascript "%s"
  return res as string
end tell
]], escaped)
  local ok, result = hs.osascript.applescript(script)
  return ok, tostring(result or "")
end

------------------------------------------------------------
-- X（x.com / twitter.com）のタブを探して前面に出す。見つからなければ
-- 投稿作成画面を新しいタブで開く（ユーザーがログイン済みの前提）。
------------------------------------------------------------
local function focusOrOpenXTab(onDone)
  local findScript = [[
tell application "Google Chrome"
  set found to false
  repeat with w in windows
    set i to 0
    repeat with t in tabs of w
      set i to i + 1
      if (URL of t contains "x.com") or (URL of t contains "twitter.com") then
        set active tab index of w to i
        set index of w to 1
        set found to true
        activate
        exit repeat
      end if
    end repeat
    if found then exit repeat
  end repeat
  return found
end tell
]]
  local ok, result = hs.osascript.applescript(findScript)
  if ok and result == true then
    onDone(true)
    return
  end

  -- 見つからない場合は、投稿作成画面を新しいタブで開く
  local openScript = string.format([[
tell application "Google Chrome"
  if (count of windows) = 0 then
    make new window
  end if
  tell front window
    set newTab to make new tab with properties {URL:"%s"}
  end tell
  activate
  return true
end tell
]], CONFIG.composeUrl)
  local ok2, result2 = hs.osascript.applescript(openScript)
  onDone(ok2 and result2 == true)
end

------------------------------------------------------------
-- 条件を満たすまでポーリングする共通ヘルパー。
-- checkJS は 'OK' / 'WAIT' / 'ERROR:...' のいずれかを返す文字列を返すこと。
------------------------------------------------------------
local function waitAndRun(checkJS, timeoutSec, onDone)
  local elapsed = 0
  local timer
  timer = hs.timer.doEvery(CONFIG.pollInterval, function()
    elapsed = elapsed + CONFIG.pollInterval
    local ok, result = runJS(checkJS)
    if ok and result == "OK" then
      timer:stop()
      onDone(true, "OK")
    elseif ok and result:sub(1, 6) == "ERROR:" then
      timer:stop()
      onDone(false, result)
    elseif elapsed >= timeoutSec then
      timer:stop()
      onDone(false, "ERROR:タイムアウト")
    end
  end)
end

------------------------------------------------------------
-- 投稿本文欄（contenteditable）にテキストを入力する。
--
-- Xの投稿欄はReactベースのリッチエディタ（Lexical）で、textContentやvalueを
-- 直接書き換えても入力が反映されない（Reactの内部状態と同期しない）。
--
-- document.execCommand('insertText'/'insertParagraph', ...) は改行を認識せず、
-- Enterキー相当も拾わないことが分かった（実際には1行に潰れる）。
-- 一方、人がコピー&ペーストで改行入りテキストを貼ると正しく複数行になる。
-- Lexicalはペースト（paste イベント）側で改行をきちんと解釈して段落分けする
-- ため、ここでは ClipboardEvent('paste') を合成して貼り付けを再現する。
------------------------------------------------------------
local function fillComposeBox(text, onDone)
  local b64 = hs.base64.encode(text)
  local checkJS = string.format([[
(function() {
  var box = document.querySelector('[data-testid="tweetTextarea_0"]');
  if (!box) return 'WAIT';
  box.focus();
  box.click();
  document.execCommand('selectAll', false, null);
  document.execCommand('delete', false, null);
  var decoded = decodeURIComponent(escape(window.atob('%s')));
  if (typeof DataTransfer === 'undefined' || typeof ClipboardEvent === 'undefined') {
    return 'ERROR:このブラウザは貼り付けの合成に対応していません';
  }
  var dt = new DataTransfer();
  dt.setData('text/plain', decoded);
  var evt = new ClipboardEvent('paste', {
    clipboardData: dt,
    bubbles: true,
    cancelable: true
  });
  box.dispatchEvent(evt);
  return 'OK';
})();
]], b64)
  waitAndRun(checkJS, CONFIG.pollTimeout, onDone)
end

------------------------------------------------------------
-- 貼り付け（paste）が実際に反映されたか確認する。
-- 1行目のテキストが含まれていれば入力できたとみなす（改行の有無までは見ない）。
------------------------------------------------------------
local function verifyComposeBoxFilled(firstLineB64, onDone)
  local checkJS = string.format([[
(function() {
  var box = document.querySelector('[data-testid="tweetTextarea_0"]');
  if (!box) return 'WAIT';
  // Xのエディタは日本語の行間にゼロ幅スペース等を挟むことがあり、完全一致での
  // 検索だと実際には貼り付けできているのに不一致になることがある。比較前に
  // そうした不可視文字を取り除いて緩やかに判定する。
  var normalize = function(s) {
    return (s || '').replace(/[​-‏﻿⁠]/g, '');
  };
  var firstLine = normalize(decodeURIComponent(escape(window.atob('%s'))));
  var text = normalize(box.innerText);
  if (firstLine !== '' && text.indexOf(firstLine) !== -1) return 'OK';
  // 完全一致しなくても、何らかの本文が入っていれば貼り付け自体は成功とみなす
  if (text.trim().length > 0) return 'OK';
  return 'WAIT';
})();
]], firstLineB64)
  waitAndRun(checkJS, 5.0, onDone)
end

------------------------------------------------------------
-- 投稿ボタン（無効化されていないもの）をクリックする
------------------------------------------------------------
local function clickPostButton(onDone)
  local checkJS = [[
(function() {
  var btn = document.querySelector('[data-testid="tweetButtonInline"]')
    || document.querySelector('[data-testid="tweetButton"]');
  if (!btn) return 'WAIT';
  if (btn.getAttribute('aria-disabled') === 'true') return 'WAIT';
  btn.click();
  return 'OK';
})();
]]
  waitAndRun(checkJS, CONFIG.pollTimeout, onDone)
end

------------------------------------------------------------
-- 投稿完了を確認する: 投稿欄が空になった（＝投稿が受理されてエディタがクリアされた）
-- ことをもって完了とみなす。UI変更・セッション切れ等で変化が無ければタイムアウト扱い。
------------------------------------------------------------
local function waitForPostConfirmed(onDone)
  local checkJS = [[
(function() {
  var box = document.querySelector('[data-testid="tweetTextarea_0"]');
  // 投稿欄自体が無くなった（遷移した）か、中身が空になっていれば完了とみなす
  if (!box) return 'OK';
  var text = (box.innerText || '').trim();
  if (text === '') return 'OK';
  return 'WAIT';
})();
]]
  waitAndRun(checkJS, CONFIG.postConfirmTimeout, onDone)
end

------------------------------------------------------------
-- 投稿完了後、「とれみる」（fx-reviewアプリ）のタブを探して前面に出す。
-- 見つからなければ何もしない（投稿自体の成否には影響させない）。
------------------------------------------------------------
local function focusAppTab(onDone)
  local script = [[
tell application "Google Chrome"
  set found to false
  repeat with w in windows
    set i to 0
    repeat with t in tabs of w
      set i to i + 1
      if (URL of t contains "localhost:5173") or (URL of t contains "127.0.0.1:5173") then
        set active tab index of w to i
        set index of w to 1
        set found to true
        activate
        exit repeat
      end if
    end repeat
    if found then exit repeat
  end repeat
  return found
end tell
]]
  local ok, result = hs.osascript.applescript(script)
  onDone(ok and result == true)
end

------------------------------------------------------------
-- HTTPブリッジ（fx-reviewアプリの「X投稿文（100日チャレンジ）」画面から呼ばれる）
--
-- POST /x-post            body: {"text":"投稿する本文"}
--                         -> {"ok":true,"jobId":"..."}  （202相当、即座に返す）
-- GET  /x-post/status?job=...
--                         -> {"ok":true,"status":"running"}
--                         -> {"ok":true,"status":"done"}
--                         -> {"ok":true,"status":"error","message":"..."}
--
-- ブラウザ操作は秒単位で時間がかかるため、POSTはジョブを起動するだけで
-- 即座に返し、進捗はジョブIDをキーにしたテーブルにためて、statusのポーリングで渡す。
------------------------------------------------------------
local jobs = {}
local jobSeq = 0
local postRunning = false

local function newJobId()
  jobSeq = jobSeq + 1
  return tostring(os.time()) .. "-" .. tostring(jobSeq)
end

local function finishJobError(jobId, message)
  jobs[jobId] = { status = "error", message = message }
  postRunning = false
end

local function finishJobDone(jobId)
  jobs[jobId] = { status = "done" }
  postRunning = false
end

local function runPostJob(jobId, text)
  focusOrOpenXTab(function(found)
    if not found then
      finishJobError(
        jobId,
        "Xのタブを開けませんでした。Chromeにログイン済みか確認してください。"
      )
      return
    end

    hs.timer.doAfter(1.0, function()
      fillComposeBox(text, function(ok1, msg1)
        if not ok1 then
          finishJobError(
            jobId,
            "投稿欄への入力に失敗しました（" .. msg1:gsub("ERROR:", "")
              .. "）。Xの画面構成が変わった可能性があります。"
          )
          return
        end

        local firstLine = text:match("^[^\n]*") or text
        local firstLineB64 = hs.base64.encode(firstLine)

        hs.timer.doAfter(0.3, function()
          verifyComposeBoxFilled(firstLineB64, function(okV, _msgV)
            if not okV then
              finishJobError(
                jobId,
                "投稿欄への貼り付けを確認できませんでした。"
                  .. "Xの画面構成が変わった可能性があります。"
              )
              return
            end

            clickPostButton(function(ok2, msg2)
              if not ok2 then
                finishJobError(
                  jobId,
                  "投稿ボタンを押せませんでした（" .. msg2:gsub("ERROR:", "")
                    .. "）。セッション切れ、または画面構成の変更の可能性があります。"
                )
                return
              end

              waitForPostConfirmed(function(ok3, _msg3)
                if not ok3 then
                  finishJobError(
                    jobId,
                    "投稿ボタンは押しましたが、完了を確認できませんでした。"
                      .. "Xの画面を確認し、投稿されていなければもう一度試してください。"
                  )
                  return
                end
                focusAppTab(function(_focused)
                  finishJobDone(jobId)
                end)
              end)
            end)
          end)
        end)
      end)
    end)
  end)
end

local function corsHeaders(origin)
  if not CONFIG.allowedOrigins[origin] then return {} end
  return {
    ["Access-Control-Allow-Origin"] = origin,
    ["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS",
    ["Access-Control-Allow-Headers"] = "Content-Type",
    ["Vary"] = "Origin",
  }
end

-- Reload Config のたびに古いHTTPサーバーを確実に止めてから起動し直す（rakuten_fx.luaと同じ理由）
if _G.__xPostBridge then
  pcall(function() _G.__xPostBridge:stop() end)
  _G.__xPostBridge = nil
end

local bridge = hs.httpserver.new(false, false)
bridge:setPort(CONFIG.bridgePort)
bridge:setInterface("127.0.0.1")
bridge:setCallback(function(method, path, headers, body)
  local origin = headers["Origin"] or headers["origin"] or ""
  local allowed = CONFIG.allowedOrigins[origin] == true
  local cors = corsHeaders(origin)
  local basePath = path:match("^[^?]+") or path

  if method == "OPTIONS" then
    return "", 204, cors
  end

  if basePath == "/health" then
    return "OK", 200, cors
  end

  if not allowed then
    return hs.json.encode({ ok = false, message = "forbidden origin" }), 403, cors
  end

  if basePath == "/x-post" and method == "POST" then
    local ok, parsed = pcall(hs.json.decode, body)
    if not ok or type(parsed) ~= "table" then
      return hs.json.encode({ ok = false, message = "リクエストを読めませんでした" }), 400, cors
    end
    local text = parsed.text
    if type(text) ~= "string" or text == "" then
      return hs.json.encode({ ok = false, message = "text がありません" }), 400, cors
    end
    if postRunning then
      return hs.json.encode({ ok = false, message = "ほかの投稿が進行中です。少し待ってから試してください" }), 409, cors
    end

    local jobId = newJobId()
    jobs[jobId] = { status = "running" }
    postRunning = true
    runPostJob(jobId, text)
    return hs.json.encode({ ok = true, jobId = jobId }), 200, cors
  end

  if basePath == "/x-post/status" and method == "GET" then
    local jobId = path:match("job=([^&]+)")
    local job = jobId and jobs[jobId]
    if not job then
      return hs.json.encode({ ok = false, message = "job not found" }), 404, cors
    end
    if job.status == "running" then
      return hs.json.encode({ ok = true, status = "running" }), 200, cors
    end
    local result
    if job.status == "error" then
      result = hs.json.encode({ ok = true, status = "error", message = job.message })
    else
      result = hs.json.encode({ ok = true, status = "done" })
    end
    jobs[jobId] = nil
    return result, 200, cors
  end

  return hs.json.encode({ ok = false, message = "not found" }), 404, cors
end)
bridge:start()
_G.__xPostBridge = bridge

hs.alert.show("X自動投稿ツール 読み込み完了", nil, nil, 3)
