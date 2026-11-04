const $ = (id) => document.getElementById(id);
let clearArmed = false;

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (_) {
    return "";
  }
}

// 用 textContent 組畫面，不用 innerHTML，避免網頁內容被當成程式碼執行
function sentenceWithMark(sentence, word) {
  const frag = document.createDocumentFragment();
  if (!sentence) return frag;
  const i = sentence.toLowerCase().indexOf(word.toLowerCase());
  if (i < 0) {
    frag.append(sentence);
    return frag;
  }
  const b = document.createElement("b");
  b.textContent = sentence.slice(i, i + word.length);
  frag.append(sentence.slice(0, i), b, sentence.slice(i + word.length));
  return frag;
}

async function render() {
  const { pending = [], config } = await chrome.storage.local.get(["pending", "config"]);
  const hasToken = !!(config && config.token && (config.dataSourceId || config.databaseId));
  $("setup").hidden = hasToken;
  $("count").textContent = pending.length + " 個待上傳";
  $("upload").disabled = !pending.length || !hasToken;
  $("upload").textContent = pending.length ? "上傳到 Notion（" + pending.length + "）" : "上傳到 Notion";
  $("clear").disabled = !pending.length;
  $("empty").hidden = pending.length > 0;

  const list = $("list");
  list.replaceChildren();
  for (const item of pending.slice().reverse()) {
    const li = document.createElement("li");
    const top = document.createElement("div");
    top.className = "row";
    const w = document.createElement("span");
    w.className = "word";
    w.textContent = item.word;
    const src = document.createElement("span");
    src.className = "src";
    src.textContent = hostOf(item.url);
    src.title = item.title || item.url;
    const del = document.createElement("button");
    del.className = "del";
    del.title = "從清單移除";
    del.setAttribute("aria-label", "移除 " + item.word);
    del.textContent = "×";
    del.addEventListener("click", () => removeItem(item.id));
    top.append(w, src, del);
    li.append(top);
    if (item.sentence) {
      const s = document.createElement("p");
      s.className = "sentence";
      s.append(sentenceWithMark(item.sentence, item.word));
      li.append(s);
    }
    list.append(li);
  }
}

async function removeItem(id) {
  const { pending = [] } = await chrome.storage.local.get("pending");
  await chrome.storage.local.set({ pending: pending.filter((p) => p.id !== id) });
}

function setStatus(text, kind) {
  const el = $("status");
  el.textContent = text;
  el.className = "status " + (kind || "");
}

$("upload").addEventListener("click", async () => {
  $("upload").disabled = true;
  setStatus("上傳中…", "");
  const res = await chrome.runtime.sendMessage({ type: "upload" });
  setStatus(res.message, res.ok ? "ok" : "err");
  if (res.needSetup) chrome.runtime.openOptionsPage();
  render();
});

$("clear").addEventListener("click", async () => {
  if (!clearArmed) {
    clearArmed = true;
    $("clear").textContent = "再按一次確認清除";
    $("clear").classList.add("danger");
    setTimeout(() => {
      clearArmed = false;
      $("clear").textContent = "全部清除";
      $("clear").classList.remove("danger");
    }, 3000);
    return;
  }
  await chrome.storage.local.set({ pending: [] });
  clearArmed = false;
  $("clear").textContent = "全部清除";
  $("clear").classList.remove("danger");
  setStatus("清單已清空。", "");
});

for (const id of ["settings", "openOptions"]) {
  $(id).addEventListener("click", (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });
}

chrome.commands.getAll((cmds) => {
  const c = cmds.find((x) => x.name === "add-selection");
  if (c && c.shortcut) $("shortcut").textContent = c.shortcut;
  else if (c) $("shortcut").textContent = "（快捷鍵未設定）";
});

chrome.storage.onChanged.addListener(render);
render();
