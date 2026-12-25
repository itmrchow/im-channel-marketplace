# Telegram

[English](./README.md) | 繁體中文

透過 MCP server 把 Telegram bot 接上你的 Claude Code。

MCP server 以 bot 身分登入 Telegram，提供 Claude 回覆、加 reaction、編輯訊息等工具。你傳訊息給 bot 時，server 會把訊息轉發到你的 Claude Code session。

## 前置需求

- [Bun](https://bun.sh) — MCP server 跑在 Bun 上。安裝：`curl -fsSL https://bun.sh/install | bash`。

## 快速設定
> 以下是單一使用者 DM bot 的預設配對流程。群組與多使用者設定見 [ACCESS.md](./ACCESS.md)。

**1. 用 BotFather 建 bot。**

在 Telegram 開 [@BotFather](https://t.me/BotFather) 對話，送出 `/newbot`。BotFather 會問兩件事：

- **Name** — 顯示在聊天標題的名稱（隨意，可含空白）
- **Username** — 以 `bot` 結尾的唯一 handle（例：`my_assistant_bot`），會成為 bot 連結：`t.me/my_assistant_bot`

BotFather 回覆的 token 長得像 `123456789:AAHfiqksKZ8...` — 整串都是 token，含開頭數字與冒號一起複製。

**2. 安裝 plugin。**

以下是 Claude Code 指令 — 先執行 `claude` 進入 session。

安裝 plugin：
```
/plugin install telegram@im-channel-marketplace
/reload-plugins
```

**3. 把 token 交給 server。**

```
/telegram:configure 123456789:AAHfiqksKZ8...
```

會把 `TELEGRAM_BOT_TOKEN=...` 寫入 `~/.claude/channels/telegram/.env`（未設 `$TELEGRAM_STATE_DIR` 時的路徑；有設則 `.env` 放該目錄下）。也可以手動寫該檔案，或直接在 shell 環境設變數 — shell 優先。

> 要在同一台機器跑多個 bot（不同 token、各自的 allowlist），為每個實例把 `TELEGRAM_STATE_DIR` 指到不同目錄。

**4. 帶 channel 旗標重新啟動。**

不帶這個旗標 server 不會連線 — 離開 session 後重開：

```sh
claude --channels plugin:telegram@im-channel-marketplace
```

**5. 配對。**

Claude Code 用上一步方式跑起來後，在 Telegram DM 你的 bot — 它會回一組 6 字元配對碼。如果 bot 沒回應，確認 session 有帶 `--channels`。在 Claude Code session 內執行：

```
/telegram:access pair <code>
```

你的下一則 DM 就會送達 assistant。

> 與 Discord 不同，Telegram 沒有邀請進伺服器的步驟 — bot 直接接受 DM。配對流程會處理 user ID 查找，你完全不用碰數字 ID。

**6. 鎖起來。**

配對只是為了取得 ID。進得來之後就切到 `allowlist`，陌生人才不會收到配對碼回覆。請 Claude 幫你做，或直接 `/telegram:access policy allowlist`。

## 存取控制

見 **[ACCESS.md](./ACCESS.md)**：DM 政策、群組、mention 偵測、投遞設定、skill 指令、`access.json` schema。

速查：ID 是**數字 user ID**（用 [@userinfobot](https://t.me/userinfobot) 查自己的）。預設政策為 `pairing`。`ackReaction` 只接受 Telegram 固定的 emoji 白名單。

## Fork 增補功能

本 fork 在 upstream plugin 之上加了常駐 agent（例如跑在 VM tmux session 內）需要的運維功能：

- **訂閱式收訊（`poller.ts`）** — 獨立的 poller 是該 token 唯一的 `getUpdates` 消費者。它判斷每則 update 屬於哪個對話，再以 Server-Sent Events 推給服務該對話的 server 程序。server 本身不綁任何 port，改為主動連到 `127.0.0.1:7852`（可用 `TELEGRAM_POLLER_PORT` 覆寫）並以指數退避自動重連 —— 因此同一個 bot token 底下，多個對話可以各自跑自己的 agent session。
  - `TELEGRAM_STATE_DIR` 是 **poller 的必填項**且沒有預設值：未設就直接結束，避免測試或誤啟動的 process 繼承到預設路徑、用正式 bot token 長輪詢。server 程序仍維持預設 `~/.claude/channels/telegram`。
  - `AGENT_SCOPE` 指明本程序服務哪個對話（例：`telegram-dm-12345`）。值不合法時 server 仍照常提供 MCP 工具，但收不到任何訊息，並於 stderr 明講。
  - `MAX_SCOPES`（預設 10）限制同時存在的 session 數；超過上限時新的發話者會收到「目前容量已滿」，而不是再開一個 agent。
  - `SCOPE_SPAWN_BIN` 指向 host 端用來替尚無 session 的對話開 session 的腳本。未設則永遠不開新 session，並回覆發話者服務未完整設定。
  - launcher（`launch.sh`，由 `.mcp.json` 呼叫）選 runtime：arm64-linux 用 `tsx`(node)，其餘用 `bun`。
  - 排程 / 合成訊息注入已改由獨立的 `internal-inject` channel 負責，本 plugin 不再監聽 inject port。
- **Bot 層控制指令** — `/ctx`（context 用量）、`/clear`（清空 context）、`/restart`（重啟 agent）。由 bot 程序直接透過 tmux 驅動，agent 卡死或掛掉時仍然可用。僅限已配對的 owner。可用 `TELEGRAM_CONTROL_COMMANDS`（逗號分隔，例 `ctx,restart`）縮小 bot 層攔截的範圍 —— 未列入的指令會當成一般訊息轉給 agent，讓 skill 自行定義語意。未設 = 三個全攔，與先前行為相同。
- **啟動通知** — 重啟後 bot 會通知已配對 owner「agent 回來了」，列出載入的 plugin 版本並標記跨重啟有變動的項目。通知採原子 claim，多 channel 部署也只會發一次。
- **已讀回應** — inbound 訊息會收到 emoji reaction（預設 👀）作為「已讀」確認。在 `access.json` 用 `ackReaction` 設定（見 [ACCESS.md](./ACCESS.md)）；只接受 Telegram 固定的 emoji 白名單。
- **孤兒看門狗** — 父 agent 程序死亡時 server 自行退出（並處理 SIGHUP），不會殘留霸佔 token 的殭屍 bot 程序。

## 經 IM 重新驗證 Claude Code（`/reauth`）

poller 設了 `REAUTH_BIN`（指向 im-core 的 `scripts/reauth.sh`）時，會在分派前攔下兩個
指令，它們不會送進 agent：

- `/reauth` —— 限管理員、限私訊：在主機上啟動 `claude setup-token`，並把授權連結私訊給你。
- `/authcode <驗證碼>` —— 授權完成後，把頁面顯示的驗證碼貼回來（須在連結訊息寫明的時限內）。
  Telegram 會在讀取後刪除你這則訊息。

編輯後內容變成 /reauth、/authcode 的訊息會直接丟棄（不執行、不回話、不送進 agent）。要重送請傳新訊息。

非管理員不會收到任何回覆；管理員在群組送出會被告知改用私訊。管理員名單、計時與所有對主機的
寫入都在 im-core 執行器內，見 im-core 的 README。未設 `REAUTH_BIN` 時，兩個指令照一般文字分派。

## 每則訊息的第一行（JP-379）

bot 發給 user 的訊息第一行固定為 `[<狀態>] <session name>: <內容>`（半形方括號、半形冒號加一個空白），
讓 user 一眼看出訊息屬於哪個 session。狀態值固定清單：`[等核准]` `[等 approve]` `[等你]` `[已停下]`
`[異常結束]` `[已被擋下]` `[等你回覆]` `[回報]` `[系統]`。

plugin 自己寫的第一行，session name 顯示時半形 `:` `[` `]` 一律換成全形 `：` `［` `］`（只改顯示，不因此拒收）。
所以第一行的第一個 `] ` 與第一個 `: ` 一定是格式本身的分隔，`x] y: git status` 這種名字冒充不了內容：
顯示為 `[已被擋下] x］ y： git status: <摘要>`。自己組第一行的呼叫方（沒有綁定的請求，見下方）必須套同一條替換。
session name 仍不唯一：不得只靠第一行判斷訊息可不可信。

plugin 自己寫的部分：

| 訊息 | 第一行 | 開關 |
| --- | --- | --- |
| 已被擋下（帶綁定的核准請求） | `[已被擋下] <session_name>: <摘要>`，見下方「綁定」 | 一律開啟（屬核准功能） |
| 退回意見提示、「請用文字回覆意見」 | `[等你回覆] <session_name>: ...` | 一律開啟 |
| 「已結案、意見沒有被記錄」 | `[系統] <session_name>: ...` | 一律開啟 |
| poller 通知（容量已滿、暫時無法回應、服務未完整設定、reauth 回覆） | `[系統] tg-hub: ...` | `TELEGRAM_FIRST_LINE_FORMAT` |
| server.ts 系統回覆（配對、/start /help /status、/ctx /clear /restart、重啟完成通知） | `[系統] tg-hub: ...` | `TELEGRAM_FIRST_LINE_FORMAT` |
| server.ts 權限 relay | `[等核准] tg-hub: 權限確認 <tool_name>`（取代 `🔐 Permission: <tool_name>`；按鈕與結果標籤不變） | `TELEGRAM_FIRST_LINE_FORMAT` |

其他都由呼叫方負責：沒有綁定的核准請求照 `text` 原樣送出（第一行由呼叫方自己寫），session 經
`reply` / `edit_message` 送的文字一律不動。結果標籤（`[已允許]`、`[已在電腦處理]`、`[已逾時]` 等）
仍加在訊息末尾；第一行維持發送當下的狀態。

| 變數 | 預設 | 意思 |
| --- | --- | --- |
| `TELEGRAM_FIRST_LINE_FORMAT` | 未設（關閉） | `poller.ts` 與 `server.ts` 都讀。`1` 或 `true`（去空白、不分大小寫）時，上表標此開關的訊息加第一行；其他值一律維持原文，共用本 plugin 的其他 bot 不受影響。兩個程序都要設。兩者啟動時都會在 stderr 印出讀到的狀態：`telegram poller: first-line format on|off (unset)|off (value is not 1 / true) (TELEGRAM_FIRST_LINE_FORMAT)`（server.ts 開頭為 `telegram channel:`）。 |

## 回覆直送 session（session 直送模式）

兩端預設都關。打開後，user 在私訊中**引用回覆**某個 Claude session 發出的訊息時，那則回覆直接送到該
session，不經中控（對話 scope `telegram-dm-<user id>`）；session 收到的是一般的
`<channel source="telegram">` 訊息。其他情況一律照原本的路由。

**怎麼判斷要不要直送。** 在既有攔截（`/reauth` `/authcode`，接著核准按鈕與退回意見的引用回覆）之後，
下面全部成立才直送，否則照原本路由：

- 私訊中的新訊息（不是編輯、不是按按鈕），發話者在 `access.json` 的 `allowFrom`，且不是 `/` 開頭（指令仍給中控）；
- 引用回覆的是本 bot 發的訊息，且該則的 `message_id` 在訊息對照表裡有 `session_id`。對照若另記了
  `chat_id`，必須是同一個 chat（Telegram 的訊息編號是每個 chat 各自編）；
- 該 session 的 scope 此刻在線，且寫入成功。

poller 不會為此啟動任何 session：session 不在線就交給中控，喚醒 session 仍是中控的事。

**哪些 session 會訂閱。** 啟動環境裡既沒有 `AGENT_SCOPE`、也沒有 `TELEGRAM_STATE_DIR` 的 server
（`claude --bg` 與 `claude respawn` 啟動的一律如此）會讀下表的指標檔。指標開啟時，server 改用指標的
state 目錄（bot token、`access.json`、其 `.env` 裡的 poller port），以
`telegram-dm-s<session id 的 32 位 hex>` 訂閱；但只在確定本 session 能顯示 channel 訊息時才訂閱：
它自己的 claude 程序帶 `--channels plugin:telegram@<marketplace>` 啟動（讀該程序的 argv；只有當該程序是
`claude --bg` 的備用程序（`claude bg-spare --bg-spare …`，argv 看不到 session 旗標）時，才改讀 Claude Code
為這個 session 留的 job 記錄）。前景程序沒帶旗標時，不會因為有舊 job 記錄而被判成可顯示。判斷不了就不訂閱（沒帶 `--channels` 的 session 會 ack 後靜默丟掉訊息）。
中控與各 carrier scope 都帶 `AGENT_SCOPE`，完全不讀指標，行為不變。

此模式下 server 不宣告權限 relay（`claude/channel/permission`），不發配對確認與重啟完成通知（由中控的
server 負責），不把 `yes xxxxx` / `no xxxxx` 文字當權限回覆攔截，並附加 instructions 要求 session 回覆
帶 `session_name` 的訊息時，第一行用 `[回報] <session_name>: `（需要 user 回答時用 `[等你回覆] ...`）；
每則收到的訊息都帶 `session_name`，每次現讀 session 記錄。

判斷通過之前（判斷失敗則一直如此），`reply`、`react`、`edit_message`、`download_attachment` 一律回錯誤
（`session-direct 未啟用（<原因>）`），不碰 Telegram。收不到訊息的 session 也發不出訊息，等於回到此模式出現前
的狀態（那時這類 session 讀不到 bot token，server 直接退出）。

session 經 `reply` 送出的每則訊息（分段的每一段、每個附件；`edit_message` 不算）都以 tg-send 相同的行格式
`{message_id, session_id, session_name, sent_at}` 再加上送往的 `chat_id`，追加進訊息對照表，user 回覆它時就能送回同一個 session。
寫入失敗只記 log，不讓 reply 失敗。中控自己的回覆不記錄，回覆它們仍進中控。同一個 `message_id` 有多筆時以
最後一筆有效行為準。

| 設定 | 誰讀 | 意思 |
| --- | --- | --- |
| `TELEGRAM_SESSION_DIRECT` | `poller.ts`（環境或 `$TELEGRAM_STATE_DIR/.env`） | `1` / `true` 開啟路由。關閉時也拒絕所有 `telegram-dm-s…` 訂閱（HTTP 503），單邊設定的 session 不佔名額。啟動時印 `telegram poller: session-direct on (map <path>)\|off (<reason>)`。 |
| `TELEGRAM_MESSAGE_MAP_FILE` | `poller.ts`，以及直送模式的 `server.ts`（讀指標 `<stateDir>/.env`） | 訊息對照表的絕對路徑（JSON Lines `{message_id, session_id, ...}`，`chat_id` 選填）。開關開啟時必填，無預設。請放在 state 目錄的 `.env`，兩個程序才讀到同一個值：背景 session 看不到 poller 的啟動環境。poller 增量讀取（只讀上次之後新增的位元組）；壞行略過，含 JSON 合法但缺 `message_id` / `session_id` 的行。 |
| `~/.claude/channels/telegram-session-direct.json` | `server.ts` | `{"enabled": true, "stateDir": "<絕對路徑>"}`。用檔案而不是環境變數，因為背景與 respawn 的 session 拿不到啟動環境。不存在、格式錯、或 `enabled` 不是 `true` = 關閉。 |

**名額。** poller 決定要不要啟動 session 時，session scope 不計入 `MAX_SCOPES`，所以永遠擠不掉中控。
新的 session scope 只在總在線數小於 `MAX_SCOPES` 時可訂閱；超過時 poller 回 503，session 依退避重試，
期間對它的回覆送到中控。

限制：指標與「能否顯示 channel」的判斷讀 Claude Code 自己的檔案（`~/.claude/sessions/<pid>.json`、
`~/.claude/jobs/*/state.json`），不是公開介面；格式一變，session 就不再訂閱、回覆改送中控。指標一開，
所有啟動時沒帶 `AGENT_SCOPE` / `TELEGRAM_STATE_DIR` 的 session 都會載入中控的 bot token（現況是讀不到、server
直接退出）；但除非通過上面的判斷，它們的 Telegram 工具一律回錯誤。這些 server 都不會自己呼叫 `getUpdates`，
收訊只走 poller 訂閱。訊息對照表信任任何本機程序寫入的內容，與本 plugin 其他部分的邊界相同。不支援就地截斷
對照表（copytruncate 這類）：poller 會漏讀；要清理請用換檔（新檔取代舊檔）。手動開、沒帶 `--channels` 的 session
照舊走中控；要啟用就加上 `--channels plugin:telegram@<marketplace>`。

## 核准請求（inline 按鈕，loopback 介面）

預設關閉。poller 的 `TELEGRAM_APPROVAL_BUTTONS` 設為 `1` 或 `true` 時，本機程序可以請
bot 的擁有者用兩顆按鈕回答一個是非題，並讀回按了哪一顆。

決定在 Telegram 上產生、保管在 poller 程序內。下面的介面只能建立、查詢、取消、消耗已綁定的核准 ——
**沒有任何寫入決定的呼叫**，請求 body 內多帶的欄位一律忽略。

### 環境變數（`poller.ts` 讀取；可放環境或 `$TELEGRAM_STATE_DIR/.env`）

| 變數 | 預設 | 意思 |
| --- | --- | --- |
| `TELEGRAM_APPROVAL_BUTTONS` | 未設（關閉） | `1` 或 `true`（去空白、不分大小寫）才啟用。未設、空字串、`0`、`false` 與其他值一律關閉。 |
| `TELEGRAM_APPROVAL_TIMEOUT_SECONDS` | `86400` | 建立時沒帶 `timeout_seconds` 時，等按鈕的時間。 |
| `TELEGRAM_APPROVAL_COMMENT_TIMEOUT_SECONDS` | `300` | 建立時沒帶 `comment_timeout_seconds` 時，按「退回」後等意見的時間。 |
| `TELEGRAM_POLLER_PORT` | `7852` | 既有變數；介面掛在 poller 的埠上。 |
| `TELEGRAM_API_ROOT` | 未設 | 測試用：Bot API 位址，用來把 poller 指向本機的假伺服器。**只接受本機位址**（`127.0.0.1`、`localhost`、`[::1]`；`http` 或 `https`；URL 內不得帶帳密；尾端的 `/` 會自動去掉），所以 bot token 不可能經這個變數被送到機器以外。被採用時啟動會在 stderr 印 `WARNING TELEGRAM_API_ROOT is set`。其他值（別的主機、無法解析的 URL）一律忽略：poller 印 `TELEGRAM_API_ROOT ignored (<原因>)`（不印出該值本身），照舊連 Telegram 官方伺服器。與 `TELEGRAM_APPROVAL_BUTTONS` 開關無關。`server.ts` 也認同一個變數、規則相同（讀環境或 state `.env`），讓它的測試不必連 Telegram。 |

兩個逾時都接受小數，須大於 0 且不超過 604800（7 天）；不合法時在 stderr 警告並退回預設值。

開關關閉時 poller 行為與先前完全相同：下面四個路徑回 server 原本的 `404 not found`（純文字）、
不攔截任何 update、不讀 `access.json`、不寫狀態檔。本功能沒有改 `server.ts`，poller 與 server
新舊版本任意混搭都不受影響。

### 呼叫

位址：`http://127.0.0.1:<TELEGRAM_POLLER_PORT>`（只綁 loopback，無認證）。帶 `Origin` header 的請求（網頁發出的請求才會帶）
一律回 `403 {"error":"forbidden_origin"}`；`curl` 與腳本不會帶。請求與回應皆為 JSON
（`content-type: application/json`）；唯一的非 JSON 回應是功能關閉時的純文字 `404 not found`。

**建立 —— `POST /approvals`**

| body 欄位 | 必填 | 意思 |
| --- | --- | --- |
| `id` | 是 | 由呼叫方產生。`[A-Za-z0-9_-]{1,40}`。**必須不可預測**，見「呼叫方必須遵守的規則」。 |
| `text` | 是 | 顯示給 user 的文字。不可空白，最多 3500 字元。以純文字送出（不帶 `parse_mode`），不需跳脫。 |
| `kind` | 是 | `allow_deny`（按鈕：允許 / 拒絕）或 `approve_reject`（按鈕：approve / 退回）。 |
| `timeout_seconds` | 否 | 數字，`0 < n <= 604800`。 |
| `comment_timeout_seconds` | 否 | 數字，`0 < n <= 604800`。 |
| `binding_session` | 與 `binding_subject` 同時帶 | 呼叫方的 session id，`[A-Za-z0-9_-]{1,128}`（不可能含換行）。 |
| `binding_subject` | 與 `binding_session` 同時帶 | 這筆核准要放行的內容 —— Bash 呼叫就是指令全文。不可空白。兩個綁定欄位要嘛都帶、要嘛都不帶；都不帶 = 未綁定，永遠不能消耗。body 裡的 `binding_key` 一律忽略：key 不能由呼叫方指定。 |
| `session_name` | 否 | （JP-379）請求所屬 session 的名字，與 `claude agents --json` / ListAgents 看到的相同。字串、最多 3500 字元、不得含換行或控制字元（C0 含 tab / CR / LF、DEL、C1、U+2028 / U+2029、零寬字元、雙向文字控制字元，以及隱形的 U+00AD / U+061C / U+180E / U+E0000-E007F；與綁定區塊的跳脫共用同一份清單，見 `invisible-chars.ts`）：不合規一律回 `400`（不分有無綁定、不分 `kind`），不截斷也不清洗。未帶、`null`、空字串或只有空白 = `tg-hub`。顯示時 `:` `[` `]` 換全形。用於已被擋下的第一行與這筆請求後續訊息的第一行；隨請求落檔，poller 重啟後仍保留。查詢回應不帶此欄位。 |

**綁定（JP-374）。** 有綁定的請求由 poller 自己算 key：`sha256(binding_session + "\n" + binding_subject)`（十六進位），
並把 subject 顯示在訊息**最上方**、由 poller 寫的區塊裡，呼叫方的 `text` 排在後面。有綁定的請求就是被擋下的動作（JP-379），
所以第一行也全由 poller 組，呼叫方送的任何內容都到不了第一行：

```
[已被擋下] <session_name>: <摘要>
【綁定內容】由 poller 顯示，每行以「┃ 」開頭，機密已遮罩：
┃ <subject 第 1 行>
┃ <subject 第 2 行>
────────────
<text>
```

範例：`session_name: "OP-8820"`、`binding_subject: "git push --force origin main"`、`text: "分類器擋下了這個指令"`：

```
[已被擋下] OP-8820: git push --force origin main
【綁定內容】由 poller 顯示，每行以「┃ 」開頭，機密已遮罩：
┃ git push --force origin main
────────────
分類器擋下了這個指令
```

- `<摘要>` = 遮罩後 subject 的所有非空白行，依原順序以 ` ⏎ `（空白 + U+23CE + 空白）接成一行，最多 200 字（以 code point 計），
  超過截到 200 字加 `…`。subject 有多個非空白行且被截斷時，`…` 後再加 `（共 N 行）`（N = 非空白行數）；沒被截斷時全部行都已顯示，
  不加行數。空白行（含結尾換行）不算行數。例：subject 為 `ls` 換行 `rm -rf ~` 時顯示 `[已被擋下] OP-8820: ls ⏎ rm -rf ~`；
  第一行 250 字再接 `rm -rf ~` 時顯示前 200 字加 `…（共 2 行）`。subject 本身含字面 `⏎` 時畫面上分不出是原字元還是分隔，
  但它仍是被綁定的內容本身，不是呼叫端文字。完整內容一律看下方區塊逐行顯示。

- subject 每一行都以 `┃ ` 開頭，所以 `text` 裡的任何東西（長得一樣的假區塊、假分隔線）都冒充不了 subject；
  subject 裡長得像分隔線的行也一樣帶著標記。
- 先套機密遮罩（規則與 tg-notify 權限通知相同，見 `secret-mask.ts`），再把控制字元、零寬字元、雙向文字控制字元
  寫成 `[U+XXXX]`，讓它們無法隱藏或重排顯示內容。key 用原文算，所以只差在被遮機密段的兩個 subject key 不同、畫面相同。
- 遮罩也可能蓋掉不是機密的部分：`TOKEN=$(某指令)` 會顯示成 `TOKEN=*** ...)`。不該有機密的地方出現 `***`，就應該拒絕。
- subject 原文不落盤：poller 只保存 key 與遮罩後的顯示文字。
- 訊息絕不截斷：第一行、區塊加上 `text` 放不進一則 Telegram 訊息（4096 字元）時，建立直接回 `400`。

| 回應 | body | 何時 |
| --- | --- | --- |
| `201` | 該請求（格式見下），`status: "pending"` | 至少發給一位收件人。 |
| `400` | `{"error":"invalid_request","detail":"..."}` | 欄位缺漏 / 不合法（含 `session_name` 帶換行或控制字元）、有綁定的訊息放不進一則 Telegram 訊息、JSON 格式錯誤、body 超過 32 KB。沒有發出任何訊息。 |
| `409` | `{"error":"duplicate_id","request":{...}}` | id 已存在。回傳既有請求的現況，不重置、不重發。只有同一 id 仍在建立中時才沒有 `request`。**這不是你的請求**，見「呼叫方必須遵守的規則」。 |
| `502` | `{"error":"telegram_send_failed"}` | Telegram 全部發送失敗。不留下請求，該 id 可再用。 |
| `503` | `{"error":"no_recipient"}` | `access.json` 的 `allowFrom` 為空（或讀不到）。 |
| `503` | `{"error":"too_many_requests"}` | 已保有 200 筆請求。 |
| `404` 純文字 `not found` | | 功能關閉（或 poller 版本尚無此功能）。 |

#### 呼叫方必須遵守的規則

本機任何程序都能呼叫這個介面，而 id 是呼叫方自己選的。下面兩條規則用來避免把別人建立的請求當成自己的：

1. **每筆請求產生不可預測的 id** —— 至少 128 bit 隨機值，例如 `appr_$(openssl rand -hex 16)` 或去掉連字號的 UUID。
   給人看的字樣（ticket 編號、PR 編號）放在 `text`，不要放在 `id`。像 `spec-<ticket>` 這種猜得到的 id，
   別的程序可以搶先用同一個 id、配上看似無害的文字建立請求；user 核准的是那段文字，之後讀這個 id 的呼叫方
   卻會把它當成自己那件事的核准。
2. **`409` 代表這筆請求不是你建立的。** 不得輪詢它、不得採用它的結果、不得取消它。把這次建立視為失敗，換一個新的 id 重試。
   只對**自己拿到 `201`** 的 id 做 `GET` 或取消（續等時用當時記下的 id）。

訊息會發到 `access.json` 的 `allowFrom` 內**每一位** user 的私訊；先到的決定為準，所有副本一起改寫成結果。

**查詢 —— `GET /approvals/<id>`**

`200` 與該請求，或 `404 {"error":"not_found"}`（從未建立、建立失敗、狀態檔遺失、或結束滿 24 小時已清除）。

```json
{
  "id": "appr_3f9c1e7a5b2d4c6e8a0b1d2f3a4c5e6f",
  "kind": "approve_reject",
  "status": "denied",
  "decision": "reject",
  "comment": "範圍要再縮小，拿掉 X",
  "decided_via": "button",
  "created_at_ms": 1790927386899,
  "expires_at_ms": 1791013786899,
  "resolved_at_ms": 1790927400000
}
```

有綁定的請求，所有回傳該請求的回應都多一個欄位 `"binding_key": "<key>"`（不回傳 subject）；
未綁定的請求，欄位與上面完全相同。

| `status` | 意思 | `decision` | `comment` |
| --- | --- | --- | --- |
| `pending` | 等按鈕。 | `null` | `null` |
| `awaiting_comment` | 已按「退回」，等文字意見。尚未定案，請繼續輪詢；最後只會變成 `denied` 或 `cancelled`。 | `reject` | `null` |
| `approved` | 按了「允許」或 approve。 | `allow` / `approve` | `null` |
| `denied` | 按了「拒絕」，或「退回」已完成。 | `deny` / `reject` | `deny` 為 `null`；`reject` 為意見文字，逾時沒寫則為 `""` |
| `cancelled` | 經本介面取消。 | `null` | `null` |
| `expired` | 期限內沒人按。 | `null` | `null` |
| `consumed` | 原為 `approved`，已經由「消耗」用掉。終態，不再算核准。 | `allow` / `approve`（保留當初核准的按鈕當紀錄） | `null` |

判斷請以 `status` 為準，不要看 `decision`：`consumed` 的請求仍顯示當初核准的按鈕。

`decided_via` 記核准 / 退回的決定怎麼做出的：按按鈕為 `"button"`、打字回覆（見下方）為 `"text"`；
還沒決定，以及 `cancelled` / `expired` 為 `null`。按「退回」按鈕後打字補意見仍是 `"button"`；
打字「退回」後再補意見仍是 `"text"`。

**取消 —— `POST /approvals/<id>/cancel`**（不需 body）

| 回應 | 何時 |
| --- | --- |
| `200` 與該請求，`status: "cancelled"` | 原為 `pending` 或 `awaiting_comment`。Telegram 訊息改為 `[已在電腦處理]` 並移除按鈕。 |
| `200` 與該請求，狀態不變 | 已有結果（`approved` / `denied` / `expired` / `cancelled` / `consumed`）。保留原結果、不動訊息，重複取消是安全的。 |
| `404 {"error":"not_found"}` | 查無此 id。 |

**消耗 —— `POST /approvals/<id>/consume`**（JP-374）

把一筆核准用掉一次。body：`{"binding_session":"...","binding_subject":"..."}`（兩個都必填，格式同建立；其他欄位
（含 `binding_key`）忽略）。poller 由這兩個欄位重算 key，比對與轉換一步完成：只有重算出的 key 與保存的相同、
**且**狀態為 `approved`，才會轉為 `consumed`。
消耗只能拿走核准，永遠不會產生 `approved`；不改 Telegram 訊息。

| 回應 | 何時 |
| --- | --- |
| `200` 與該請求，`status: "consumed"` | 原為 `approved`，且 session 與 subject 都相符。之後不再算核准。 |
| `409 {"error":"binding_mismatch","request":{...}}` | 請求未綁定，或綁的是別的 session / subject（差一個字元就算）。不改任何東西 —— 核准不能借給別的內容用。 |
| `409 {"error":"already_consumed","request":{...}}` | 先前已消耗過。 |
| `409 {"error":"not_approved","request":{...}}` | 狀態為 `pending`、`awaiting_comment`、`denied`、`cancelled` 或 `expired`。不改任何東西。 |
| `503 {"error":"persist_failed","request":{...}}` | 原為 `approved` 且 session 與 subject 相符，但狀態檔寫不進去。**不得依這筆核准行事。** poller 執行期間它維持已用掉；重啟後可能回到最後落檔的 `approved`，此時可再成功消耗一次。不論哪種都最多用一次。 |
| `400 {"error":"invalid_request","detail":"..."}` | 缺 `binding_session` / `binding_subject` 或格式不合法、JSON 格式錯誤、body 超過 32 KB。 |
| `404 {"error":"not_found"}` | 查無此 id。 |

檢查依上表順序（先比 key、再看是否已消耗、最後看是否 approved）。核准後一直沒被消耗的請求維持
`approved`，直到按下按鈕滿 24 小時被清除。只有 `200` 代表呼叫方可以照做。

本機任何知道 session id 與 subject 的程序，都能消耗一筆不是自己要的核准。這只會拿走核准（真正的呼叫方會拿到
`already_consumed` 而不執行），不可能多給出核准。做不到的是「讓 user 核准一件事、再拿去放行另一件事」：key 代表的
subject，就是 user 按下按鈕的那則訊息最上方顯示的內容。

**其他** `/approvals` 底下的請求：路徑對但方法錯回 `405 {"error":"method_not_allowed"}`；路徑不存在回
`404 {"error":"not_found"}`。

```sh
curl -s -X POST http://127.0.0.1:7852/approvals \
  -d '{"id":"appr_3f9c1e7a5b2d4c6e8a0b1d2f3a4c5e6f","text":"JP-123 Spec 可以 approve 嗎？","kind":"approve_reject"}'
curl -s http://127.0.0.1:7852/approvals/appr_3f9c1e7a5b2d4c6e8a0b1d2f3a4c5e6f
curl -s -X POST http://127.0.0.1:7852/approvals/appr_3f9c1e7a5b2d4c6e8a0b1d2f3a4c5e6f/cancel
curl -s -X POST http://127.0.0.1:7852/approvals/appr_3f9c1e7a5b2d4c6e8a0b1d2f3a4c5e6f/consume \
  -d '{"binding_session":"<session id>","binding_subject":"<建立時送的 subject>"}'
```

### user 看到什麼、什麼才算決定

- 按鈕要同時符合三件事才算數：按的人在 `allowFrom` 內（驗的是按的人，不是訊息所在的聊天室）、
  該按鈕屬於這筆請求的 `kind`、按鈕掛在 poller 為這筆請求發出的訊息上。其餘一律只回應、不採用。
- 請求離開 `pending` 之後再按都不會改變結果，包含按「退回」後改按 approve。
- 「允許」/「拒絕」/ approve 立即定案；訊息變成原文加上 `[已允許]`、`[已拒絕]` 或 `[已 approve]`，按鈕移除。
- 「退回」讓請求進入 `awaiting_comment`，bot 另發一則提示請 user 回覆。意見 = `allowFrom` 內的人
  **引用回覆**該提示（或原請求訊息）的文字。這則回覆由 poller 吃掉，**不會**轉給任何 session。
  非文字的回覆會收到「[等你回覆] <session_name>: 請用文字回覆意見。」並繼續等。等意見逾時則記為 `denied`、`comment: ""`。
- `pending` 的 `approve_reject` 請求也可以打字決定：`allowFrom` 內的人**引用回覆**該請求訊息，
  比對時去頭尾空白、不分大小寫。整則等於 `approve` 或 `核准` -> 等同按 approve。以 `退回` 或 `reject`
  開頭、且關鍵字後面是結尾、空白或標點 -> 等同按「退回」：後面有文字就去掉開頭的空白與標點、當意見直接記為
  `denied`；只有關鍵字時跟按鈕一樣請 user 補意見。這則回覆由 poller 吃掉，bot 回一句
  「[系統] <session_name>: 已認列打字回覆：[已 approve]」（或 `[已退回]`），訊息改寫與按按鈕相同。
  其他文字（`rejected`、提問）、回覆 `allow_deny` 請求或已不是 `pending` 的請求、編輯過的訊息、
  沒有引用任何訊息的一般訊息，照舊轉給 session。
- 以 `/` 開頭的回覆一律不算意見、照常轉送，所以等意見期間 `/restart` 這類 bot 指令照樣有效。
- 請求已結案（等意見逾時、被取消）後才引用回覆提示訊息：不記錄、也不轉給 session，bot 回一句
  「[系統] <session_name>: 這筆請求已經結案，這則意見沒有被記錄。」。
- 一般訊息、回覆其他訊息、其他 callback data（含 `perm:` 權限按鈕）照舊轉給 session。
- 逾時的請求訊息改為 `[已逾時]`。
- 改訊息失敗不會讓決定消失；以查詢結果為準。

### 重啟與狀態

請求同步寫入 `$TELEGRAM_STATE_DIR/approvals.json`（權限 0600，先落檔並 fsync 再改 Telegram 訊息；寫檔失敗只記 log，
記憶體內的結果在下次重啟前仍有效 —— 消耗例外：寫檔失敗回 `503 persist_failed`，不回 `200`），只有 poller 讀寫。poller 重啟後結果保留，等待中的請求仍可用原本的按鈕完成，不重發訊息。停機期間按下的按鈕在
重啟後處理；期間跨過期限的請求變成 `expired`。檔案遺失或讀不了時 poller 從空狀態啟動（壞檔保留為
`approvals.json.corrupt-<時間戳>`），先前的 id 查詢為 `not_found`。
綁定 key、遮罩後的顯示文字與 `consumed` 跟其他欄位一樣跨重啟保留。JP-374 之前寫的狀態檔照常載入（其中的請求視為未綁定）；
JP-374 之前版本的 poller 讀到含 `consumed` 請求的檔案時，會判為讀不了而從空狀態啟動 —— 不會當成核准。

## 提供給 assistant 的工具

| 工具 | 用途 |
| --- | --- |
| `reply` | 發訊息到聊天室。帶 `chat_id` + `text`，可選 `reply_to`（訊息 ID，原生引用回覆）與 `files`（絕對路徑附件）。圖片（`.jpg`/`.png`/`.gif`/`.webp`）以照片形式發送、有行內預覽；其他類型以文件發送。單檔上限 50MB。文字自動分段；檔案在文字之後以獨立訊息送出。可選 `buttons` + `requester_message_id`，見 [reply 的確認按鈕](#reply-的確認按鈕)。回傳送出的訊息 ID。 |
| `react` | 對訊息（依 ID）加 emoji reaction。**只接受 Telegram 固定白名單**（👍 👎 ❤ 🔥 👀 等）。 |
| `edit_message` | 編輯 bot 先前發出的訊息。適合「處理中…」→ 結果的進度更新。僅限 bot 自己的訊息。 |

Inbound 訊息會自動觸發輸入指示 — assistant 處理回應期間，Telegram 會顯示「botname 正在輸入…」。

## reply 的確認按鈕

`reply` 可以在訊息下方掛選項按鈕，確認不必再靠使用者打字。不帶下面兩個參數時，`reply`
行為和原本一樣。

| 參數 | 說明 |
| --- | --- |
| `buttons` | 選項文字，一個選項一顆按鈕，例：`["確認","取消"]`。1 到 25 個，每個最多 80 字（emoji 算兩字），單行、不可空白、不可重複。超出限制時工具回錯誤、什麼都不送，不會截斷。 |
| `requester_message_id` | 帶 `buttons` 時必填：發起操作那個人傳來的訊息的 `message_id`，外掛用它查出發起人。這個 server 啟動後沒在本聊天室收過該訊息時回錯誤，請使用者再傳一次。 |

整則訊息共用一組按鈕。文字拆成多則時只有最後一則有按鈕（且每段上限少 300 字，留給結果文字）。
工具回傳的結尾是 `buttons on id: <message_id> (requester user_id: <id>)`：記下這個訊息 ID
對應哪個操作，並確認發起人是你要的那個人。

**依按鈕結果動作前**，兩件事都要核對：標籤帶 `button_choice`，而且它的 `message_id` 就是你那次
`reply` 回報的那一個。

**誰能按：** 發起人與 admin。admin 由 im-core 的 `im_is_admin` 判定，server 的環境需要有
`IM_CORE_DIR` 與 `AGENT_SCOPES_DIR`（角色放在資料庫時另需 `ONCALL_ROLES_DB_URL` /
`ONCALL_A0_USER_ID`）。缺少、查詢失敗或超過 2 秒時只認發起人。其他人按只看到
「只有發起的人或管理員可以按」，什麼都不會發生。

**按鈕只在自己那則訊息上有效。** 把按鈕資料送到別則訊息會被拒絕：不改寫任何訊息，也不送進對話。

**只算一次、3 分鐘內有效：** 第一個被受理的按下先把結果送進對話，再移除按鈕、在訊息上寫出誰選了什麼。
3 分鐘沒人按就移除按鈕、寫上「按鈕已失效，請重新操作」，不會送任何東西進對話。重啟也會讓按鈕
失效：有人第一次按時才改寫訊息。對還在等按的訊息呼叫 `edit_message` 會撤掉按鈕。改寫訊息失敗時，
下一次有人按會再試。

**對話收到的內容：** content 是 `按鈕結果：<選項>`，`<channel>` 標籤帶下列屬性：

| 屬性 | 值 |
| --- | --- |
| `button_choice` | 按下的選項文字（`"`、`<`、`>` 換成外形相近的字元）。 |
| `button_index` | 在 `buttons` 裡的位置，從 0 起算。 |
| `button_pressed_by` | `requester` 或 `admin`。 |
| `message_id` | 掛按鈕的那則訊息。 |
| `requester_message_id` | 呼叫 `reply` 時傳的值。 |
| `requester_id` | 該訊息 ID 查到的發起人。 |
| `chat_id` | 對話。 |
| `user`、`user_id` | 按的人。`user` 是 username，沒有時是使用者 ID。 |
| `ts` | 受理時間。 |

只有帶 `button_choice` 屬性的標籤是按鈕按下。打字或引用回覆寫出同樣的內容不會有這個屬性；任何文字裡
寫出的 `<channel` 標籤，送進對話前會先失效（`<` 換成 `‹`）。

同時帶 `files` 時先送附檔再送文字，讓按鈕留在最後一則。session 直送模式帶 `buttons` 會回錯誤：
按下事件回不到那個 session。

權限請求的按鈕是另一套機制，不受影響。

## 照片

Inbound 照片會下載到 `~/.claude/channels/telegram/inbox/`（未設 `$TELEGRAM_STATE_DIR` 時的路徑；有設則 `inbox/` 放該目錄下），且本機路徑會附在 `<channel>` 通知內，assistant 可直接 `Read`。Telegram 會壓縮照片 — 需要原始檔時，改用文件方式傳送（長按 → Send as File）。

## 沒有歷史與搜尋

Telegram Bot API **不提供**訊息歷史與搜尋。bot 只看得到抵達當下的訊息 — 沒有 `fetch_messages` 工具。assistant 需要更早的上下文時，會請你貼上或摘要。

也因此沒有針對歷史訊息的 `download_attachment` 工具 — 照片在抵達時就立即下載，因為之後沒有辦法再取。
