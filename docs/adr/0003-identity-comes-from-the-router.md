# 學生與教師的身分都來自 router，本系統不自建登入

狀態：proposed。教師登入的期限和登出依 router ADR 0114 修改（VC-235）。

課堂上全班共用一個 MiTAC Agent Builder 空間；API 工具與 MCP Server 只能各設一次，靠單一金鑰分不出學生。router 成為 OAuth 授權伺服器（router ADR 0094），學生在 Agent Builder 第一次用工具時輸入邀請碼與暱稱（或 Google），平台替每位學生保存他這堂課的課堂金鑰。

- **學生**：學生介面一律從 `Authorization: Bearer` 取得課堂金鑰，向 router 的 Key Check 確認（快取 60 秒，同 vans-mcp-server），得到學生、班級與顯示名稱。介面不再收 `student_id`，也不收堂課 id。教師的個人金鑰在學生介面一律 403，教師示範學生流程時改用課堂金鑰。金鑰過期或課堂未開始回 401，轉述 router 的說明。
- **教師**：後台以 router 的 `openid teacher` 登入（Google，限教師與管理員），只取得身分，不取得任何金鑰。登入狀態放在簽章 cookie，不建登入資料表。每次請求用本系統的服務憑證向 router 查這位教師可管理的班級（快取 60 秒）；教師被拿走班級，一分鐘內就管不到。
- 本系統只存學生 id 與顯示名稱（每次 Key Check 更新），不存任何 router 金鑰。

## 教師登入跟著 Router Sign-in（router ADR 0114）

教師在本系統的登入掛在 router 的一次 Router Sign-in 下面。Router Sign-in 結束時，本系統在 60 秒內跟著登出。

- **cookie 存 `sid`**：教師 cookie 存 ID token 的 `sid`，放在使用者 id 旁邊。ID token 沒有 `sid` 時，登入失敗。沒有 `sid` 的舊 cookie 當作登出，教師再登入一次。
- **Teacher Classes 帶 `sid`**：每次查班級都帶 `sid`。60 秒快取只存通過的答案，快取以使用者 id 和 `sid` 分開。
- **拒絕就登出**：router 的任何拒絕（`signed_out`、不是教師或管理員）都清掉教師 cookie。介面回 401；後台頁面經 `/auth/session-ended` 清 cookie，再回首頁顯示「請先登入」。router 中斷時保留 cookie，照舊回 503。
- **關瀏覽器就失效**：教師 cookie 沒有 `Max-Age`。真正的期限由 Router Sign-in 決定（2 小時）。cookie 裡簽章的 12 小時上限保留，只在 router 中斷時限制 cookie 的使用。
- **登出到 router**：`POST /auth/logout` 照舊檢查 Origin，清掉教師 cookie，再用 303 導到 router 的 end-session endpoint（`/oauth/logout`），帶 `client_id` 和本系統首頁作為 `post_logout_redirect_uri`。router 結束 Router Sign-in，再導到 Google 登出，不回本系統。

## Considered Options

- **每位學生一個 Agent Builder 空間、各貼自己的金鑰**：放棄，神通未必能開，且全班共用空間時無效。
- **預約碼（學生到本系統換短碼，Agent 當參數帶入）**：放棄，碼會出現在對話與提示詞裡，且只解決預約，不解決 MCP。
- **教師貼個人金鑰登入，或 router 把個人金鑰交給後台**：放棄，長期金鑰會離開 router、存進本系統。
- **後台自建 Google 登入，再用 email 向 router 查班級**：放棄，router 刻意不對外給 email。
- **登入狀態存資料表以便強制登出**：不做。router ADR 0114 讓每分鐘的 Teacher Classes 也檢查 Router Sign-in，所以 router 上的登出或撤銷一分鐘內就生效，本系統不需要自己的登入資料表。
- **教師 cookie 保留 12 小時的 `Max-Age`**：放棄。router 登出以後，cookie 還會留在瀏覽器裡；關瀏覽器也不會結束登入。
- **登出只清本系統的 cookie，回本系統首頁**：放棄。router 的登入還在，再按登入就直接出現「以 XXX 繼續」，共用電腦上不安全（router ADR 0114）。
