# 社長行事曆是教師設定的模擬資料，不查 Google 日曆

狀態：accepted。

Agent Builder 的 PAR demo 要讓 agent 同時查兩件事：看板上的可借格，和社長哪天有事。原本社長的行事曆走 vans-mcp 的 `calendar_list_events`，查的是每個學生自己的 Google 日曆。結果每個學生的答案都不同，上課無法對答案；教師也無法控制資料（例如教師的日曆每個週三都有課，所以每天都「有事」）；學生還要先連 Google 帳號，可能遇到授權錯誤。

所以本系統自己存社長行事曆：教師在一個堂課裡新增或刪除社長有事，學生 API 多一個唯讀端點 `GET /president-calendar`（operationId `getPresidentCalendar`），用課堂金鑰查自己課堂的堂課。社長行事曆跟著堂課走：複製堂課時一起複製，重置堂課時留著，課堂已結束後只能看。它和可借格、教室無關，也不顯示在分享連結上。

## Considered Options

- **繼續用 vans-mcp 查學生自己的 Google 日曆**：放棄。答案因人而異，教師無法控制，還多一個授權失敗的來源。
- **查教師的 Google 日曆**：放棄。教師的真實行程會進到課堂，也不好安排示範要的資料。
- **把社長有事做成教師保留的一種**：放棄。社長有事不屬於任何教室或可借格，沒有可借格的日子也要能有事。

## Consequences

- OpenAPI 多一個工具，學生要在 Agent Builder 重新匯入 OpenAPI。
- 投影片第 53 頁與備用頁的 PAR demo 要把「社長日曆查 MCP」改成「同一個 API 的另一個端點」。
- 社長行事曆是模擬資料，不代表任何人的真實行程。
