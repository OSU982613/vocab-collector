// 與 Notion API 溝通的共用函式（背景程式與設定頁都會載入）。
// 只會連到 https://api.notion.com，不會把資料送到其他地方。

const NOTION_API = "https://api.notion.com/v1";
const NOTION_VERSION_NEW = "2025-09-03"; // 支援 data source 的新版 API
const NOTION_VERSION_OLD = "2022-06-28"; // 舊版 API，用 database_id 寫入

// 預設不含任何資料庫：每位使用者在設定頁貼上自己的單字庫網址
const DEFAULT_CONFIG = {
  token: "",
  dataSourceId: "",
  databaseId: "",
  apiMode: "new", // "new" 或 "old"，測試連線時自動判斷
  schema: null, // 測試連線時讀到的欄位 { 欄位名稱: 類型 }
  titleProp: "" // 標題欄位的名稱
};

async function getConfig() {
  const { config } = await chrome.storage.local.get("config");
  return { ...DEFAULT_CONFIG, ...(config || {}) };
}

async function saveConfig(partial) {
  const current = await getConfig();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ config: next });
  return next;
}

function isConfigured(cfg) {
  return !!(cfg && cfg.token && (cfg.dataSourceId || cfg.databaseId));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// 從貼上的 Notion 網址或 ID 取出 32 碼 ID，轉成帶連字號的格式
function extractNotionId(text) {
  const s = (text || "").trim();
  // 資料庫網址常見格式：notion.so/xxx/<32碼>?v=<32碼>，取 ? 之前的最後一組
  const beforeQuery = s.split("?")[0];
  // 先找連續 32 碼（網址常見），再找帶連字號的 UUID；都取最後一組，避免誤抓標題文字
  let all = beforeQuery.match(/(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi);
  if (!all) all = beforeQuery.match(/(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/gi);
  if (!all) return "";
  const h = all[all.length - 1].replace(/-/g, "").toLowerCase();
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
}

async function notionFetch(path, { method = "GET", body, token, version }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(NOTION_API + path, {
        method,
        headers: {
          Authorization: "Bearer " + token,
          "Notion-Version": version,
          "Content-Type": "application/json"
        },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      return { ok: false, status: 0, data: { message: e.message } };
    }
    if (res.status === 429) {
      // 太快了，依 Notion 指示稍等再試
      const wait = Number(res.headers.get("Retry-After") || 1) * 1000;
      await sleep(wait);
      continue;
    }
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  }
  return { ok: false, status: 429, data: { message: "Notion 請求太頻繁，請稍後再試" } };
}

function explainError(r) {
  const msg = (r.data && r.data.message) || "";
  if (r.status === 401) return "金鑰無效，請到設定頁重新貼上 Notion 整合的金鑰。";
  if (r.status === 404 || r.status === 403)
    return "找不到單字庫：請確認網址正確，並已在 Notion 把這個資料庫的存取權限開給你的整合。";
  if (r.status === 0) return "連不上 Notion，請檢查網路。";
  return "Notion 回應錯誤（" + r.status + "）：" + msg;
}

function readSchema(properties) {
  const schema = {};
  let titleProp = "";
  for (const [name, p] of Object.entries(properties || {})) {
    schema[name] = p.type;
    if (p.type === "title") titleProp = name;
  }
  return { schema, titleProp };
}

function plainTitle(arr) {
  return (arr || []).map((t) => t.plain_text).join("") || "（未命名）";
}

// 測試連線：依貼上的 ID 找出資料庫與欄位，並記住可用的 API 模式
async function testConnection(cfg) {
  if (!cfg.token) return { ok: false, message: "請先貼上金鑰。" };
  const id = cfg.databaseId || cfg.dataSourceId;
  if (!id) return { ok: false, message: "請貼上單字資料庫的網址。" };
  const opts = (version) => ({ token: cfg.token, version });

  // 1) 新版 API：把 ID 當資料庫，取得它底下的 data source
  let rDb = await notionFetch("/databases/" + id, opts(NOTION_VERSION_NEW));
  if (rDb.status === 401) return { ok: false, message: explainError(rDb) };
  let dsId = "";
  if (rDb.ok && Array.isArray(rDb.data.data_sources) && rDb.data.data_sources.length) {
    dsId = rDb.data.data_sources[0].id;
  } else if (!rDb.ok) {
    dsId = id; // 也可能貼的是 data source ID
  }
  if (dsId) {
    const rDs = await notionFetch("/data_sources/" + dsId, opts(NOTION_VERSION_NEW));
    if (rDs.ok) {
      const { schema, titleProp } = readSchema(rDs.data.properties);
      const dbId = (rDs.data.parent && rDs.data.parent.database_id) || (rDb.ok ? id : "");
      await saveConfig({ apiMode: "new", dataSourceId: dsId, databaseId: dbId, schema, titleProp });
      return { ok: true, message: "連線成功：" + plainTitle(rDs.data.title), schema, titleProp };
    }
  }

  // 2) 舊版 API
  const rOld = await notionFetch("/databases/" + id, opts(NOTION_VERSION_OLD));
  if (rOld.ok) {
    const { schema, titleProp } = readSchema(rOld.data.properties);
    await saveConfig({ apiMode: "old", databaseId: id, schema, titleProp });
    return { ok: true, message: "連線成功：" + plainTitle(rOld.data.title), schema, titleProp };
  }
  return { ok: false, message: explainError(rOld.status === 401 ? rOld : rDb.ok ? rOld : rDb) };
}

// 依資料庫實際有的欄位組出要寫入的內容；欄位不存在就略過
function buildProperties(item, cfg) {
  const schema = cfg.schema;
  const has = (name, type) => !schema || schema[name] === type;
  const titleName = cfg.titleProp || "單字";
  const sentence = (item.sentence || "").slice(0, 1900);
  const props = {};
  props[titleName] = { title: [{ text: { content: item.word.slice(0, 200) } }] };
  if (has("狀態", "select")) props["狀態"] = { select: { name: "待整理" } };
  if (has("熟悉度", "select")) props["熟悉度"] = { select: { name: "🔴 陌生" } };
  if (has("複習次數", "number")) props["複習次數"] = { number: 0 };
  if (has("原文句子", "rich_text")) props["原文句子"] = { rich_text: sentence ? [{ text: { content: sentence } }] : [] };
  if (item.url && /^https?:\/\//.test(item.url) && has("網址", "url")) props["網址"] = { url: item.url.slice(0, 1900) };
  return props;
}

async function createWordPage(item, cfg) {
  const properties = buildProperties(item, cfg);
  if (cfg.apiMode === "old" || !cfg.dataSourceId) {
    return notionFetch("/pages", {
      method: "POST",
      token: cfg.token,
      version: NOTION_VERSION_OLD,
      body: { parent: { database_id: cfg.databaseId }, properties }
    });
  }
  const r = await notionFetch("/pages", {
    method: "POST",
    token: cfg.token,
    version: NOTION_VERSION_NEW,
    body: { parent: { type: "data_source_id", data_source_id: cfg.dataSourceId }, properties }
  });
  if (!r.ok && r.status === 400 && cfg.databaseId && /parent|data_source/i.test((r.data && r.data.message) || "")) {
    // 新版格式不被接受時改用舊版
    const r2 = await notionFetch("/pages", {
      method: "POST",
      token: cfg.token,
      version: NOTION_VERSION_OLD,
      body: { parent: { database_id: cfg.databaseId }, properties }
    });
    if (r2.ok) await saveConfig({ apiMode: "old" });
    return r2;
  }
  return r;
}
