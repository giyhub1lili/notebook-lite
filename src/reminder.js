function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getTauri() {
  return window.__TAURI__ || null;
}

function getInvoke() {
  const t = getTauri();
  if (!t) return null;
  if (typeof t.invoke === "function") return t.invoke.bind(t);
  if (t.tauri && typeof t.tauri.invoke === "function") return t.tauri.invoke.bind(t.tauri);
  if (t.core && typeof t.core.invoke === "function") return t.core.invoke.bind(t.core);
  return null;
}

function getListen() {
  const t = getTauri();
  if (!t) return null;
  if (t.event && typeof t.event.listen === "function") return t.event.listen.bind(t.event);
  return null;
}

function getCurrentWindow() {
  const t = getTauri();
  if (!t) return null;
  if (t.window && typeof t.window.getCurrent === "function") return t.window.getCurrent();
  if (t.window && typeof t.window.getCurrentWindow === "function") return t.window.getCurrentWindow();
  return null;
}

let invoke = null;
let listen = null;
let appWindow = null;

const els = {
  title: document.getElementById("title"),
  content: document.getElementById("content"),
  dueAt: document.getElementById("dueAt"),
  status: document.getElementById("status"),
  completeBtn: document.getElementById("completeBtn"),
  snoozeBtn: document.getElementById("snoozeBtn"),
  hideBtn: document.getElementById("hideBtn")
};

let currentNote = null;

function formatDate(ms) {
  if (!ms) return "-";
  return new Date(ms).toLocaleString();
}

function render(note) {
  if (!note) return;
  els.title.textContent = note.title || "未命名记录";
  els.content.textContent = note.content || "";
  els.dueAt.textContent = `到期：${formatDate(note.due_at_ms)}`;
  els.status.textContent = note.status === "completed" ? "已完成" : "待完成";
}

async function complete() {
  if (!invoke) return;
  if (!currentNote) return;
  try {
    await invoke("complete_note", { id: currentNote.id });
    if (appWindow && typeof appWindow.hide === "function") await appWindow.hide();
  } catch (err) {
    console.error(err);
    alert(`完成失败：${String(err)}`);
  }
}

async function snooze() {
  if (!invoke) return;
  if (!currentNote) return;
  try {
    await invoke("snooze_note", { id: currentNote.id, hours: 1 });
    if (appWindow && typeof appWindow.hide === "function") await appWindow.hide();
  } catch (err) {
    console.error(err);
    alert(`延迟失败：${String(err)}`);
  }
}

async function bootstrap() {
  els.completeBtn.addEventListener("click", complete);
  els.snoozeBtn.addEventListener("click", snooze);
  els.hideBtn.addEventListener("click", async () => {
    if (appWindow && typeof appWindow.hide === "function") await appWindow.hide();
  });

  for (let i = 0; i < 40; i++) {
    if (getTauri()) break;
    await sleep(50);
  }

  invoke = getInvoke();
  listen = getListen();
  appWindow = getCurrentWindow();

  if (listen) {
    listen("reminder", (event) => {
      currentNote = event.payload;
      render(currentNote);
    });
  }
}

bootstrap();
