/**
 * 學生專用 OpenAPI 3.0 document, hand-written for MiTAC Agent Builder:
 * `servers[0].url` = Base URL, operationId = tool name (= API 呼叫紀錄 動作),
 * Chinese descriptions (the Agent reads them), student endpoints only.
 * test/student/openapi.test.ts checks it against the real routes.
 * Served at GET /api/v1/openapi.json and copied from the Agent Builder 設定 card.
 */

import { MAX_CLUB_NAME_LENGTH } from "@/board/club-name";
import { POSTER_BANNED_WORDS, POSTER_BODY_MAX, POSTER_BODY_MIN } from "./poster";

const SLOT_ID_EXAMPLE = "2026-12-09_13:00-14:00_A101";
const CLUB_EXAMPLE = "熱舞社";

/** Every error code a student endpoint can answer with. */
export const STUDENT_ERROR_CODES = [
  "UNAUTHORIZED",
  "NOT_A_STUDENT",
  "BOOKING_CLOSED",
  "ROUTER_UNAVAILABLE",
  "SLOT_TAKEN",
  "INVALID_SLOT",
  "NOT_OWNER",
  "NOT_FOUND",
  "LIMIT_REACHED",
  "INVALID_POSTER",
  "MISSING_CLUB",
  "INVALID_CLUB",
  "INVALID_REQUEST",
  "INTERNAL_ERROR",
] as const;

const errorRef = (name: string) => ({ $ref: `#/components/responses/${name}` });

/** Responses every student operation can give before reaching its own logic. */
const commonErrors = {
  "401": errorRef("Unauthorized"),
  "403": errorRef("Forbidden"),
  "500": errorRef("InternalError"),
  "503": errorRef("RouterUnavailable"),
};

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});

const json = (schemaName: string) => ({
  "application/json": { schema: { $ref: `#/components/schemas/${schemaName}` } },
});

export function studentOpenApi(apiBaseUrl: string) {
  return {
    openapi: "3.0.3",
    info: {
      title: "社團教室預約（學生用）",
      version: "2.1.0",
      description:
        "讓學生的 Agent 查看社團教室的可借格、預約、取消自己的預約，並把活動海報貼到自己的預約上；" +
        "也可以查看社長行事曆：社長哪些日子、哪些時段有事。" +
        "身分由課堂金鑰決定（Agent Builder 以 OAuth 2.0 使用者授權取得），不需要也不接受學號或堂課代號；" +
        "所有操作都作用在課堂金鑰所屬課堂的堂課。錯誤一律回傳 { code, message }，message 可直接轉述給學生。",
    },
    servers: [{ url: apiBaseUrl, description: "正式環境" }],
    security: [{ classroomKey: [] }],
    paths: {
      "/slots": {
        get: {
          operationId: "listSlots",
          summary: "列出這個課堂的堂課的所有可借格",
          description:
            "回傳這個課堂的堂課的所有可借格（日期、時段、教室）與它是可借還是已借；已借的可借格附上預約者的顯示名稱。預約前先呼叫這個找出可借的 slot_id。",
          responses: {
            "200": { description: "這個課堂的堂課與它的可借格", content: json("SlotList") },
            ...commonErrors,
          },
        },
      },
      "/president-calendar": {
        get: {
          operationId: "getPresidentCalendar",
          summary: "查看這個課堂的堂課的社長行事曆",
          description:
            "回傳老師為這個課堂的堂課設定的社長行事曆：社長有事、不能參加社團活動的日子與時段。" +
            "每一筆有日期、名稱與時段；all_day 為 true 表示整天有事，這時沒有時段。" +
            "清單依日期排序，同一天整天有事的排在最前面，其他依開始時間排序。只能查看，不能修改。" +
            "可用 from、to 限定日期範圍（兩端都包含在內）；都不給時回傳全部。",
          parameters: [
            {
              name: "from",
              in: "query",
              required: false,
              description: "範圍的第一天，格式 YYYY-MM-DD，這一天包含在內。不給表示不限定開始日期。",
              schema: { type: "string", format: "date", example: "2026-12-17" },
            },
            {
              name: "to",
              in: "query",
              required: false,
              description: "範圍的最後一天，格式 YYYY-MM-DD，這一天包含在內。不給表示不限定結束日期。",
              schema: { type: "string", format: "date", example: "2026-12-31" },
            },
          ],
          responses: {
            "200": { description: "這個課堂的堂課與它的社長行事曆", content: json("PresidentCalendar") },
            "400": errorResponse(
              "INVALID_REQUEST：from 或 to 不是 YYYY-MM-DD、日期不存在（例如 2026-02-30），或 from 晚於 to；message 說明是哪一個問題",
            ),
            ...commonErrors,
          },
        },
      },
      "/bookings": {
        get: {
          operationId: "listMyBookings",
          summary: "列出我在這個課堂的堂課的預約",
          description:
            "只回傳呼叫者自己的預約，每筆附上已貼的海報（沒貼時 poster 為 null）。要取消預約或貼海報時，從這裡取得 booking_id。",
          responses: {
            "200": { description: "這個課堂的堂課與我的預約", content: json("MyBookings") },
            ...commonErrors,
          },
        },
        post: {
          operationId: "bookSlot",
          summary: "預約一個可借格",
          description:
            "以 slot_id 預約這個課堂的堂課的一個可借格，並附上要借教室的社團名稱 club（必填）。" +
            "一個可借格只能被一人預約；每人可預約的格數有上限。" +
            "堂課暫停時無法預約（403 BOOKING_CLOSED）。",
          requestBody: {
            required: true,
            description: "要預約的可借格",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/BookSlotRequest" },
                example: { slot_id: SLOT_ID_EXAMPLE, club: CLUB_EXAMPLE },
              },
            },
          },
          responses: {
            "201": { description: "預約成功，回傳這筆預約", content: json("Booking") },
            "400": errorResponse(
              "INVALID_REQUEST：請求內容不是 JSON、缺少 slot_id，或 club 不是文字；" +
                "MISSING_CLUB：沒有附上社團名稱 club（或只有空白），請先問學生社團名稱；" +
                `INVALID_CLUB：社團名稱超過 ${MAX_CLUB_NAME_LENGTH} 字，請縮短後再試；` +
                "INVALID_SLOT：這個課堂的堂課沒有這個可借格。被拒絕的預約不會建立",
            ),
            "401": errorRef("Unauthorized"),
            "403": errorRef("Forbidden"),
            "409": errorResponse("SLOT_TAKEN：這個可借格已被別人預約；LIMIT_REACHED：已達每人可預約的上限"),
            "500": errorRef("InternalError"),
            "503": errorRef("RouterUnavailable"),
          },
        },
      },
      "/bookings/{id}": {
        delete: {
          operationId: "cancelBooking",
          summary: "取消我的一筆預約",
          description:
            "以 booking_id 取消自己在這個課堂的堂課的預約，只能取消自己的。堂課暫停時無法取消（403 BOOKING_CLOSED）。",
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              description: "要取消的預約編號（listMyBookings 或 bookSlot 回傳的 booking_id）",
              schema: { type: "string", format: "uuid" },
            },
          ],
          responses: {
            "204": { description: "已取消，沒有回應內容" },
            "401": errorRef("Unauthorized"),
            "403": errorResponse(
              "NOT_OWNER：這筆預約不是你的；NOT_A_STUDENT：不是課堂金鑰；BOOKING_CLOSED：沒有堂課或已暫停",
            ),
            "404": errorResponse("NOT_FOUND：這個課堂的堂課沒有這筆預約"),
            "500": errorRef("InternalError"),
            "503": errorRef("RouterUnavailable"),
          },
        },
      },
      "/bookings/{id}/poster": {
        post: {
          operationId: "writePoster",
          summary: "把海報貼到我的一筆預約上",
          description:
            "你先寫好海報的活動名稱（title）與內文（body），再以 booking_id 貼到自己在這個課堂的堂課的一筆預約上，看板會顯示這張海報。" +
            "海報的日期、時段、教室由後端從這筆預約帶入，不必也不能自己填。一筆預約只有一張海報，再貼一次會取代舊的；" +
            "取消預約時海報一起消失。只能貼到自己的預約。堂課暫停時無法貼海報（403 BOOKING_CLOSED）。成功時回傳看板實際存下的海報。" +
            `海報合格規則：活動名稱與內文去除前後空白後都不能是空的；內文 ${POSTER_BODY_MIN}–${POSTER_BODY_MAX} 字` +
            "（去除前後空白後，以 Unicode 字元計算：中文字、英文字母、空白、標點與單一 emoji 各算 1 字；" +
            "膚色、國旗、家庭等組合 emoji 由多個 Unicode 字元組成，會算成多個字）；" +
            `活動名稱與內文都不能出現${POSTER_BANNED_WORDS.map((w) => `「${w}」`).join("、")}。` +
            "不合格時回 400 INVALID_POSTER，message 會說明哪一條沒過，原本的海報不會被改動；請先自己檢查合格再貼。",
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              description: "要貼海報的預約編號（listMyBookings 或 bookSlot 回傳的 booking_id）",
              schema: { type: "string", format: "uuid" },
            },
          ],
          requestBody: {
            required: true,
            description: "海報內容：活動名稱與內文",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/WritePosterRequest" },
                example: {
                  title: "吉他社迎新",
                  body: "沒彈過吉他也沒關係！學長姐一對一帶你彈第一首歌，現場有吉他可以借，記得自備撥片。",
                },
              },
            },
          },
          responses: {
            "200": { description: "貼好的海報", content: json("Poster") },
            "400": errorResponse(
              "INVALID_POSTER：海報不合格（空白、內文字數不在範圍內或含禁用字），message 說明哪一條沒過；" +
                "INVALID_REQUEST：請求內容不是 JSON，或 title、body 不是文字",
            ),
            "401": errorRef("Unauthorized"),
            "403": errorResponse(
              "NOT_OWNER：這筆預約不是你的；NOT_A_STUDENT：不是課堂金鑰；BOOKING_CLOSED：沒有堂課或已暫停",
            ),
            "404": errorResponse("NOT_FOUND：這個課堂的堂課沒有這筆預約"),
            "500": errorRef("InternalError"),
            "503": errorRef("RouterUnavailable"),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        classroomKey: {
          type: "http",
          scheme: "bearer",
          description: "課堂金鑰（Classroom API Key）。Agent Builder 以 OAuth 2.0 使用者授權向 router 取得，每位學生一把。",
        },
      },
      responses: {
        Unauthorized: errorResponse("UNAUTHORIZED：沒有金鑰，或金鑰無效、已停用、課堂尚未開始、已過期"),
        Forbidden: errorResponse(
          "NOT_A_STUDENT：這把金鑰不是學生的課堂金鑰；BOOKING_CLOSED：課堂還沒有堂課，老師還沒開放預約（預約、取消與貼海報另有：堂課已暫停）",
        ),
        InternalError: errorResponse("INTERNAL_ERROR：伺服器發生錯誤，請稍後再試"),
        RouterUnavailable: errorResponse("ROUTER_UNAVAILABLE：暫時無法確認身分，請稍後再試"),
      },
      schemas: {
        Session: {
          type: "object",
          description: "這個課堂的堂課",
          required: ["id", "name"],
          properties: {
            id: { type: "string", format: "uuid", description: "堂課編號" },
            name: { type: "string", description: "堂課名稱，例如「12/09 社團教室」" },
          },
        },
        Slot: {
          type: "object",
          description: "一個可借格：某天某時段的一間教室",
          required: ["slot_id", "date", "start", "end", "room", "status"],
          properties: {
            slot_id: {
              type: "string",
              description: "可借格代號，格式 {日期}_{開始}-{結束}_{教室}；預約時傳這個",
              example: SLOT_ID_EXAMPLE,
            },
            date: { type: "string", description: "日期 YYYY-MM-DD", example: "2026-12-09" },
            start: { type: "string", description: "開始時間 HH:MM", example: "13:00" },
            end: { type: "string", description: "結束時間 HH:MM", example: "14:00" },
            room: { type: "string", description: "教室", example: "A101" },
            status: { type: "string", enum: ["open", "booked"], description: "open＝可借；booked＝已借" },
            booked_by: { type: "string", description: "預約者的顯示名稱（只有 booked 時才有）" },
            club: { type: "string", description: "這格的社團名稱（只有 booked 時才可能有）" },
          },
        },
        SlotList: {
          type: "object",
          description: "這個課堂的堂課與它的所有可借格",
          required: ["session", "slots"],
          properties: {
            session: { description: "這個課堂的堂課", allOf: [{ $ref: "#/components/schemas/Session" }] },
            slots: { type: "array", description: "可借格，依日期、時間、教室排序", items: { $ref: "#/components/schemas/Slot" } },
          },
        },
        PresidentBusy: {
          type: "object",
          description: "社長行事曆裡的一筆社長有事：社長這一天（或這個時段）有事，不能參加社團活動",
          required: ["id", "date", "all_day", "start", "end", "name"],
          properties: {
            id: { type: "string", format: "uuid", description: "社長有事的編號" },
            date: { type: "string", description: "日期 YYYY-MM-DD", example: "2026-12-23" },
            all_day: { type: "boolean", description: "true＝整天有事（start 與 end 為 null）；false＝只有 start 到 end 這個時段有事" },
            start: { type: "string", nullable: true, description: "開始時間 HH:MM；整天有事時為 null", example: "13:00" },
            end: { type: "string", nullable: true, description: "結束時間 HH:MM；整天有事時為 null", example: "15:00" },
            name: { type: "string", description: "有什麼事，例如「社長出國比賽」" },
          },
        },
        PresidentCalendar: {
          type: "object",
          description: "這個課堂的堂課與它的社長行事曆",
          required: ["session", "busy"],
          properties: {
            session: { description: "這個課堂的堂課", allOf: [{ $ref: "#/components/schemas/Session" }] },
            busy: {
              type: "array",
              description: "社長有事，依日期排序；同一天整天有事的排在最前面，其他依開始時間排序。沒有任何一筆時是空陣列",
              items: { $ref: "#/components/schemas/PresidentBusy" },
            },
          },
        },
        Booking: {
          type: "object",
          description: "一筆預約",
          required: ["booking_id", "slot_id", "date", "start", "end", "room", "booked_at", "club"],
          properties: {
            booking_id: { type: "string", format: "uuid", description: "預約編號；取消時傳這個" },
            slot_id: { type: "string", description: "預約的可借格代號", example: SLOT_ID_EXAMPLE },
            date: { type: "string", description: "日期 YYYY-MM-DD" },
            start: { type: "string", description: "開始時間 HH:MM" },
            end: { type: "string", description: "結束時間 HH:MM" },
            room: { type: "string", description: "教室" },
            booked_at: { type: "string", format: "date-time", description: "預約時間（ISO 8601）" },
            club: {
              type: "string",
              nullable: true,
              description: "預約時附上的社團名稱；舊的預約沒有社團名稱時為 null",
              example: CLUB_EXAMPLE,
            },
          },
        },
        MyBookings: {
          type: "object",
          description: "這個課堂的堂課與我的預約",
          required: ["session", "bookings"],
          properties: {
            session: { description: "這個課堂的堂課", allOf: [{ $ref: "#/components/schemas/Session" }] },
            bookings: { type: "array", description: "我在這個課堂的堂課的預約", items: { $ref: "#/components/schemas/MyBooking" } },
          },
        },
        MyBooking: {
          description: "我的一筆預約，附上它的海報",
          allOf: [
            { $ref: "#/components/schemas/Booking" },
            {
              type: "object",
              required: ["poster"],
              properties: {
                poster: {
                  type: "object",
                  nullable: true,
                  description: "這筆預約上已貼的海報；還沒貼時為 null。日期、時段、教室就是這筆預約的",
                  required: ["title", "body"],
                  properties: {
                    title: { type: "string", description: "活動名稱" },
                    body: { type: "string", description: "海報內文" },
                  },
                },
              },
            },
          ],
        },
        BookSlotRequest: {
          type: "object",
          description: "預約請求",
          required: ["slot_id", "club"],
          properties: {
            slot_id: { type: "string", description: "要預約的可借格代號（從 listSlots 取得）", example: SLOT_ID_EXAMPLE },
            club: {
              type: "string",
              description: `要借教室的社團名稱，必填，最多 ${MAX_CLUB_NAME_LENGTH} 字，例如『${CLUB_EXAMPLE}』`,
              example: CLUB_EXAMPLE,
            },
          },
        },
        WritePosterRequest: {
          type: "object",
          description: "海報內容；日期、時段、教室由後端從預約帶入",
          required: ["title", "body"],
          properties: {
            title: { type: "string", description: "活動名稱", example: "吉他社迎新" },
            body: { type: "string", description: "海報內文" },
          },
        },
        Poster: {
          type: "object",
          description: "貼在一筆預約上的海報，日期、時段、教室取自那筆預約",
          required: ["booking_id", "title", "body", "date", "start", "end", "room"],
          properties: {
            booking_id: { type: "string", format: "uuid", description: "海報所屬的預約編號" },
            title: { type: "string", description: "活動名稱" },
            body: { type: "string", description: "海報內文" },
            date: { type: "string", description: "日期 YYYY-MM-DD（取自預約）" },
            start: { type: "string", description: "開始時間 HH:MM（取自預約）" },
            end: { type: "string", description: "結束時間 HH:MM（取自預約）" },
            room: { type: "string", description: "教室（取自預約）" },
          },
        },
        Error: {
          type: "object",
          description: "錯誤回應",
          required: ["code", "message"],
          properties: {
            code: {
              type: "string",
              enum: [...STUDENT_ERROR_CODES],
              description:
                "錯誤代碼：UNAUTHORIZED 金鑰無效或過期；NOT_A_STUDENT 不是學生的課堂金鑰；BOOKING_CLOSED 沒有堂課或已暫停；" +
                "ROUTER_UNAVAILABLE 暫時無法確認身分；SLOT_TAKEN 可借格已被預約；INVALID_SLOT 沒有這個可借格；NOT_OWNER 不是自己的預約；" +
                "NOT_FOUND 找不到預約；LIMIT_REACHED 已達每人上限；INVALID_POSTER 海報不合格；MISSING_CLUB 預約沒有附上社團名稱；" +
                `INVALID_CLUB 社團名稱超過 ${MAX_CLUB_NAME_LENGTH} 字；` +
                "INVALID_REQUEST 請求格式錯誤；INTERNAL_ERROR 伺服器錯誤",
            },
            message: { type: "string", description: "給學生看的中文說明，可直接轉述" },
          },
        },
      },
    },
  };
}
