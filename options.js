const $ = (id) => document.getElementById(id);

const EXPECTED = [
  ["狀態", "select"],
  ["原文句子", "rich_text"],
  ["網址", "url"],
  ["熟悉度", "select"],
  ["複習次數", "number"]
];

async function load() {
  const cfg = await getConfig();
  $("token").value = cfg.token;
  const id = cfg.databaseId || cfg.dataSourceId;
  $("dburl").value = id ? id : "";
  if (cfg.schema) showColumns(cfg.schema, cfg.titleProp);
}

function showColumns(schema, titleProp) {
  const ul = $("cols");
  ul.replaceChildren();
  const add = (ok, text) => {
    const li = document.createElement("li");
    li.className = ok ? "ok" : "skip";
    li.textContent = (ok ? "✓ " : "－ ") + text;
    ul.append(li);
  };
  add(!!titleProp, "標題欄：" + (titleProp || "找不到"));
  for (const [name, type] of EXPECTED) {
    if (schema[name] === type) add(true, name);
    else if (schema[name]) add(false, name + "（類型不符，會略過）");
    else add(false, name + "（沒有這個欄位，會略過）");
  }
}

$("toggle").addEventListener("click", () => {
  const t = $("token");
  t.type = t.type === "password" ? "text" : "password";
  $("toggle").textContent = t.type === "password" ? "顯示" : "隱藏";
});

$("save").addEventListener("click", async () => {
  const result = $("result");
  $("cols").replaceChildren();
  const id = extractNotionId($("dburl").value);
  if (!id) {
    result.className = "status err";
    result.textContent = "看不懂這個網址，請貼上 Notion 資料庫的連結。";
    return;
  }
  result.className = "status";
  result.textContent = "測試中…";
  // 換了資料庫時清掉舊的欄位資訊
  const prev = await getConfig();
  const changed = id !== prev.databaseId && id !== prev.dataSourceId;
  await saveConfig({
    token: $("token").value.trim(),
    databaseId: changed ? id : prev.databaseId || id,
    dataSourceId: changed ? "" : prev.dataSourceId,
    schema: changed ? null : prev.schema
  });
  const res = await chrome.runtime.sendMessage({ type: "test-connection" });
  result.textContent = res.message;
  result.className = "status " + (res.ok ? "ok" : "err");
  if (res.ok && res.schema) showColumns(res.schema, res.titleProp);
});

chrome.commands.getAll((cmds) => {
  const c = cmds.find((x) => x.name === "add-selection");
  $("shortcut").textContent = c && c.shortcut ? c.shortcut : "（未設定）";
});

load();
