importScripts("notion.js");

const MENU_ID = "add-to-vocab";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: "加入單字庫：「%s」",
    contexts: ["selection"]
  });
  refreshBadge();
});

chrome.runtime.onStartup.addListener(refreshBadge);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID) addFromTab(tab, info.selectionText);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "add-selection") addFromTab(tab, null);
});

// ---------- 收集單字 ----------

// 這個函式會被注入到目前分頁執行：讀取反白文字、找出所在句子，並在頁面上加底色標記。
// 只在你按下右鍵選單或快捷鍵的那一刻、那一個分頁執行（activeTab 權限）。
function captureSelection() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  let raw = sel.toString().replace(/\s+/g, " ").trim();
  if (!raw) return null;
  const range = sel.getRangeAt(0);

  // 找出包住反白文字的區塊（段落、清單項目等）
  let node = range.commonAncestorContainer;
  if (node.nodeType !== 1) node = node.parentElement;
  let block = node;
  while (block && block !== document.body) {
    const d = getComputedStyle(block).display;
    if (d && !d.startsWith("inline") && d !== "contents") break;
    block = block.parentElement;
  }
  if (!block) block = document.body;

  let sentence = "";
  try {
    const pre = document.createRange();
    pre.selectNodeContents(block);
    pre.setEnd(range.startContainer, range.startOffset);
    const offset = pre.toString().length;
    const full = block.textContent || "";
    const selLen = range.toString().length;
    // 「Mr.」「e.g.」「U.S.」這類縮寫的句點不算句尾
    const ABBR = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|vs|etc|e\.g|i\.e|No|Fig|Inc|Ltd|Co|Corp|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|[A-Z])$/;
    const isAbbrDot = (i) => full[i] === "." && ABBR.test(full.slice(Math.max(0, i - 6), i));
    // 往前找句子開頭
    let start = 0;
    for (let i = offset - 1; i >= 0; i--) {
      const c = full[i];
      if (c === "\n") { start = i + 1; break; }
      if (/[.!?。！？]/.test(c) && i + 1 < full.length && /\s/.test(full[i + 1]) && !isAbbrDot(i)) { start = i + 1; break; }
    }
    // 往後找句子結尾
    let end = full.length;
    for (let i = offset + selLen; i < full.length; i++) {
      const c = full[i];
      if (c === "\n") { end = i; break; }
      if (/[.!?。！？]/.test(c) && !isAbbrDot(i) && (i + 1 >= full.length || /[\s"'”’)\]]/.test(full[i + 1]))) {
        end = i + 1;
        while (end < full.length && /["'”’)\]]/.test(full[end])) end++;
        break;
      }
    }
    sentence = full.slice(start, end).replace(/\s+/g, " ").trim();
    if (sentence.length > 500) {
      // 句子太長時，只留單字前後各約 200 字
      const rel = offset - start;
      const a = Math.max(0, rel - 200);
      sentence = (a > 0 ? "…" : "") + full.slice(start + a, start + rel + selLen + 200).replace(/\s+/g, " ").trim() + "…";
    }
  } catch (e) {
    sentence = "";
  }

  // 在頁面上標記（重新整理頁面後標記會消失，不影響已存的清單）
  try {
    const mark = document.createElement("mark");
    mark.setAttribute("data-vocab-mark", "1");
    mark.style.background = "#ffe58a";
    mark.style.color = "inherit";
    mark.style.borderRadius = "2px";
    mark.style.padding = "0 1px";
    range.surroundContents(mark);
    sel.removeAllRanges();
  } catch (e) {
    // 反白跨越多個元素時無法包起來，略過標記即可
  }

  return { word: raw, sentence, title: document.title };
}

function cleanWord(w) {
  return (w || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ""); // 去掉前後的標點與引號
}

async function addFromTab(tab, fallbackText) {
  if (!tab || tab.id === undefined) return;
  let captured = null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: captureSelection
    });
    captured = results && results[0] && results[0].result;
  } catch (e) {
    // 瀏覽器內建頁面、PDF 檢視器等無法注入，只用右鍵選單給的文字
    captured = null;
  }
  const word = cleanWord(captured ? captured.word : fallbackText);
  if (!word) {
    flashBadge("?", "#999999");
    return;
  }
  if (word.length > 60 || word.split(" ").length > 6) {
    flashBadge("長", "#d9822b"); // 反白太長，不像單字或片語
    return;
  }
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    word,
    sentence: captured ? captured.sentence : "",
    url: tab.url || "",
    title: (captured && captured.title) || tab.title || "",
    addedAt: new Date().toISOString()
  };
  const { pending = [] } = await chrome.storage.local.get("pending");
  const dup = pending.find((p) => p.word.toLowerCase() === word.toLowerCase());
  if (dup) {
    flashBadge("重", "#d9822b"); // 已經在清單裡
    return;
  }
  pending.push(item);
  await chrome.storage.local.set({ pending });
  flashBadge("+1", "#2f9e44");
}

// ---------- 工具列小圖示上的數字 ----------

async function refreshBadge() {
  const { pending = [] } = await chrome.storage.local.get("pending");
  await chrome.action.setBadgeBackgroundColor({ color: "#1c7ed6" });
  await chrome.action.setBadgeText({ text: pending.length ? String(pending.length) : "" });
}

async function flashBadge(text, color) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(refreshBadge, 1200);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.pending) refreshBadge();
});

// ---------- 上傳 ----------

let uploading = false;

async function uploadAll() {
  if (uploading) return { ok: false, message: "正在上傳中…" };
  uploading = true;
  try {
    const cfg = await getConfig();
    if (!isConfigured(cfg)) return { ok: false, message: "還沒連上 Notion，請先到設定頁貼上金鑰與單字庫網址。", needSetup: true };
    const { pending = [] } = await chrome.storage.local.get("pending");
    if (!pending.length) return { ok: true, message: "清單是空的。" };

    let done = 0;
    const failed = [];
    let lastError = "";
    for (const item of pending) {
      const r = await createWordPage(item, cfg);
      if (r.ok) {
        done++;
        // 每成功一筆就從清單移除，中途中斷也不會重複上傳
        const cur = (await chrome.storage.local.get("pending")).pending || [];
        await chrome.storage.local.set({ pending: cur.filter((p) => p.id !== item.id) });
      } else {
        failed.push(item.word);
        lastError = explainError(r);
        if (r.status === 401 || r.status === 403 || r.status === 404) break; // 設定問題，不必繼續試
      }
      await sleep(350); // Notion 限制每秒約 3 次請求
    }
    if (!failed.length) return { ok: true, message: "已上傳 " + done + " 個字到 Notion。" };
    return {
      ok: false,
      message: "已上傳 " + done + " 個，失敗 " + failed.length + " 個（留在清單中）。" + lastError
    };
  } finally {
    uploading = false;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "upload") {
    uploadAll().then(sendResponse, (e) => sendResponse({ ok: false, message: "上傳失敗：" + e.message }));
    return true; // 非同步回覆
  }
  if (msg && msg.type === "test-connection") {
    getConfig()
      .then(testConnection)
      .then(sendResponse, (e) => sendResponse({ ok: false, message: "連線失敗：" + e.message }));
    return true;
  }
  return false;
});
