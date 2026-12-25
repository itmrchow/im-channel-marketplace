# Discord

[English](./README.md) | 繁體中文

透過 MCP server 把 Discord bot 接上你的 Claude Code。

Bot 收到訊息時，MCP server 會轉發給 Claude，並提供回覆、加 reaction、編輯訊息等工具。

## 前置需求

- [Bun](https://bun.sh) — MCP server 跑在 Bun 上。安裝：`curl -fsSL https://bun.sh/install | bash`。

## 快速設定
> 以下是單一使用者 DM bot 的預設配對流程。群組與多使用者設定見 [ACCESS.md](./ACCESS.md)。

**1. 建立 Discord application 與 bot。**

到 [Discord Developer Portal](https://discord.com/developers/applications) 點 **New Application**，取個名字。

側欄進 **Bot**，給 bot 一個 username。

往下捲到 **Privileged Gateway Intents**，開啟 **Message Content Intent** — 不開的話 bot 收到的訊息內容會是空的。

**2. 產生 bot token。**

同樣在 **Bot** 頁面，往上捲到 **Token** 按 **Reset Token**。複製 token — 只會顯示一次，留到步驟 5 使用。

**3. 邀請 bot 進一個伺服器。**

Discord 不允許你 DM 一個與你沒有共同伺服器的 bot。

進 **OAuth2** → **URL Generator**，勾選 `bot` scope。在 **Bot Permissions** 勾選：

- View Channels
- Send Messages
- Send Messages in Threads
- Read Message History
- Attach Files
- Add Reactions

Integration type 選 **Guild Install**。複製 **Generated URL** 開啟，把 bot 加進任一個你所在的伺服器。

> 純 DM 使用理論上不需要任何權限 — 但現在先開好，之後要用伺服器頻道時就不用回頭補。

**4. 安裝 plugin。**

以下是 Claude Code 指令 — 先執行 `claude` 進入 session。

安裝 plugin：
```
/plugin install discord@im-channel-marketplace
/reload-plugins
```

**5. 把 token 交給 server。**

```
/discord:configure MTIz...
```

會把 `DISCORD_BOT_TOKEN=...` 寫入 `~/.claude/channels/discord/.env`。也可以手動寫該檔案，或直接在 shell 環境設變數 — shell 優先。

> 要在同一台機器跑多個 bot（不同 token、各自的 allowlist），為每個實例把 `DISCORD_STATE_DIR` 指到不同目錄。

**6. 帶 channel 旗標重新啟動。**

不帶這個旗標 server 不會連線 — 離開 session 後重開：

```sh
claude --channels plugin:discord@im-channel-marketplace
```

**7. 配對。**

Claude Code 用上一步方式跑起來後，在 Discord DM 你的 bot — 它會回一組配對碼。如果 bot 沒回應，確認 session 有帶 `--channels`。在 Claude Code session 內執行：

```
/discord:access pair <code>
```

你的下一則 DM 就會送達 assistant。

**8. 鎖起來。**

配對只是為了取得 ID。進得來之後就切到 `allowlist`，陌生人才不會收到配對碼回覆。請 Claude 幫你做，或直接 `/discord:access policy allowlist`。

## 存取控制

見 **[ACCESS.md](./ACCESS.md)**：DM 政策、伺服器頻道、mention 偵測、投遞設定、skill 指令、`access.json` schema。

速查：ID 是 Discord **snowflake**（純數字 — 開 Developer Mode 後右鍵 → Copy ID）。預設政策為 `pairing`。伺服器頻道採逐頻道 ID 手動開通。

## Fork 增補功能

本 fork 在 upstream plugin 之上加了常駐 agent（例如跑在 VM tmux session 內）需要的運維功能：

- **訂閱式收訊（`discord-poller.ts`）** — 一個 bot token 只允許一條 gateway 連線，所以由獨立的 poller 代表整個平台持有它。它判斷每個事件屬於哪個對話，再以 Server-Sent Events 推給服務該對話的 server 程序。server 本身不綁任何 port、對外一律走 REST —— 因此同一個 bot token 底下，多個對話可以各自跑自己的 agent session。
  - `DISCORD_STATE_DIR` 是 **poller 的必填項**且沒有預設值：未設就直接結束，避免測試或誤啟動的 process 繼承到預設路徑、用正式 bot token 搶走 gateway。server 程序仍維持預設 `~/.claude/channels/discord`。
  - `AGENT_SCOPE` 指明本程序服務哪個對話（例：`discord-dm-12345`）。值不合法時 server 仍照常提供 MCP 工具，但收不到任何訊息，並於 stderr 明講。
  - server 主動連到 `127.0.0.1:7853`（可用 `DISCORD_POLLER_PORT` 覆寫），並以指數退避自動重連。
  - 原本的 `/inject` HTTP endpoint（`DISCORD_INJECT_PORT`）已移除 —— server 現在不綁任何 port。本機程序要把文字推進 session 改用 `internal-inject` channel。
  - poller 自行判斷 gateway 是否還活著：連續 5 分鐘既沒收到 heartbeat ACK 也沒收到任何事件，就判定為殭屍連線（socket 還 ESTABLISHED、邏輯層已死），主動結束程序交由 supervisor 重建。這是緩解而非修復 —— 函式庫自己的自救鏈路最壞約 77 秒就會走完，實際觀察到的數小時無聲代表有一個尚未定位的失效點；在病因不明時，重建整個程序是唯一不依賴病因就能恢復的手段。每次檢查結果與所有 gateway 事件（`shardError` / `shardDisconnect` / `shardReconnecting` / `shardResume` / `shardReady`，加上函式庫的 `debug` 通道，僅濾掉每次心跳的 ACK 那行）都寫入 stderr，下次復發時 journal 裡才有可追查的軌跡。
  - 提及身分組（role mention）不再觸發 bot：比對 role 需要 gateway 的成員快取，訂閱端沒有。請直接 @ bot，或改用 `mentionPatterns` regex —— 見 `ACCESS.md`。
- **Bot 層控制指令** — `/ctx`（context 用量）、`/clear`（清空 context）、`/restart`（重啟 agent）。由 bot 程序直接透過 tmux 驅動，agent 卡死或掛掉時仍然可用。僅限已配對的 owner。可用 `DISCORD_CONTROL_COMMANDS`（逗號分隔，例 `ctx,restart`）縮小 bot 層攔截的範圍 —— 未列入的指令會當成一般訊息轉給 agent，讓 skill 自行定義語意。未設 = 三個全攔，與先前行為相同。
- **啟動通知** — 重啟後 bot 會通知已配對 owner「agent 回來了」，列出載入的 plugin 版本並標記跨重啟有變動的項目。通知採原子 claim，多 channel 部署也只會發一次。
- **已讀回應** — inbound 訊息會收到 emoji reaction（預設 👀）作為「已讀」確認。在 `access.json` 用 `ackReaction` 設定（見 [ACCESS.md](./ACCESS.md)）。
- **孤兒看門狗** — 父 agent 程序死亡時 server 自行退出（並處理 SIGHUP），不會殘留霸佔 token 的殭屍 bot 程序。

## 經 IM 重新驗證 Claude Code（`/reauth`）

poller 設了 `REAUTH_BIN`（指向 im-core 的 `scripts/reauth.sh`）時，會在分派前攔下兩個
指令，它們不會送進 agent：

- `/reauth` —— 限管理員、限私訊：在主機上啟動 `claude setup-token`，並把授權連結私訊給你。
- `/authcode <驗證碼>` —— 授權完成後，把頁面顯示的驗證碼貼回來（須在連結訊息寫明的時限內）。
  Discord 不允許 bot 刪除你在私訊中的訊息；流程結束後這個驗證碼即作廢。

非管理員不會收到任何回覆；管理員在群組送出會被告知改用私訊。管理員名單、計時與所有對主機的
寫入都在 im-core 執行器內，見 im-core 的 README。未設 `REAUTH_BIN` 時，兩個指令照一般文字分派。

## 提供給 assistant 的工具

| 工具 | 用途 |
| --- | --- |
| `reply` | 發訊息到頻道。帶 `chat_id` + `text`，可選 `reply_to`（訊息 ID，原生引用回覆）與 `files`（絕對路徑附件）— 最多 10 檔、各 25MB。自動分段；附件掛在第一段。可選 `buttons` + `requester_message_id`，見 [reply 的確認按鈕](#reply-的確認按鈕)。回傳送出的訊息 ID。 |
| `react` | 對任一訊息（依 ID）加 emoji reaction。Unicode emoji 直接用；自訂 emoji 需 `<:name:id>` 格式。 |
| `edit_message` | 編輯 bot 先前發出的訊息。適合「處理中…」→ 結果的進度更新。僅限 bot 自己的訊息。 |
| `fetch_messages` | 拉取頻道近期歷史（由舊到新），每次上限 100 則。每行含訊息 ID 供 `reply_to` 使用；帶附件的訊息標記 `+Natt`，引用回覆會帶被引用訊息的 `reply_to: <id>`。Discord 不對 bot 開放搜尋 API，這是唯一的回看方式。 |
| `download_attachment` | 依訊息 ID 下載該訊息全部附件到 `~/.claude/channels/discord/inbox/`。回傳檔案路徑 + 中繼資料。`fetch_messages` 顯示某訊息有附件時使用。 |
| `get_message` | 依 ID 取回單一訊息的完整內容 — 作者、ISO 時間戳、全文、附件的名稱/類型/大小。用來讀取 inbound 引用回覆（`reply_to_message_id`）指向的訊息。訊息已刪除、遺失或不可讀時回傳明確的「unavailable」說明（不是錯誤）。 |

Inbound 訊息會自動觸發輸入指示 — assistant 處理回應期間，Discord 會顯示「botname 正在輸入…」。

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
| `user`、`user_id` | 按的人。兩者都是使用者 ID：按鈕事件不帶名稱。 |
| `ts` | 受理時間。 |

只有帶 `button_choice` 屬性的標籤是按鈕按下。打字或引用回覆寫出同樣的內容不會有這個屬性；任何文字裡
寫出的 `<channel` 標籤，送進對話前會先失效（`<` 換成 `‹`）。

權限請求的按鈕是另一套機制，不受影響。

## Inbound 訊息欄位

每則 inbound 訊息以 `<channel source="discord" ...>` 通知送達，其屬性攜帶結構化中繼資料：

| 欄位 | 意義 |
| --- | --- |
| `chat_id` | 頻道 ID — 回覆時傳回給 `reply`。 |
| `message_id` | 本則訊息 ID — 可作為 `reply_to` 做原生引用回覆。 |
| `user` / `user_id` | 傳送者的 username 與 snowflake ID。 |
| `ts` | ISO 8601 時間戳。 |
| `attachment_count` / `attachments` | 訊息帶附件時出現 — 名稱/類型/大小清單。 |
| `reply_to_message_id` | 傳送者引用回覆時出現 — 被引用訊息的 ID。傳給 `get_message` 可讀取被引用訊息全文。 |
| `reply_to_user` | 被引用訊息的作者（`me` = bot 自己）。被引用訊息取不到（例如已刪除）時省略。名稱中的 `"`/`<`/`>` 會以相似字元取代，確保中繼資料屬性不被破壞。 |

引用參照放在中繼資料（而非訊息文字）內，傳送者打出相似字串也無法偽造。它只帶被引用的 ID 與作者 — 不含行內預覽；assistant 需要時呼叫 `get_message(chat_id, reply_to_message_id)` 讀取被引用訊息的完整內容。這讓每則 inbound 通知保持精簡（大段被引用文字不會撐爆通知），且永遠能取得全文而非截斷片段。

## 附件

附件**不會**自動下載。`<channel>` 通知會列出每個附件的名稱、類型、大小 — assistant 真的需要檔案時再呼叫 `download_attachment(chat_id, message_id)`。下載落在 `~/.claude/channels/discord/inbox/`。

透過 `fetch_messages` 找到的歷史訊息附件同樣走此路徑（帶附件的訊息標記 `+Natt`）。
