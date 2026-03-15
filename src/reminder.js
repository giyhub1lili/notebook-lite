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

function getEmit() {
  const t = getTauri();
  if (!t) return null;
  if (t.event && typeof t.event.emit === "function") return t.event.emit.bind(t.event);
  return null;
}

function getConvertFileSrc() {
  const t = getTauri();
  if (!t) return null;
  if (t.tauri && typeof t.tauri.convertFileSrc === "function") return t.tauri.convertFileSrc.bind(t.tauri);
  if (t.core && typeof t.core.convertFileSrc === "function") return t.core.convertFileSrc.bind(t.core);
  return null;
}

function getFsReadBinaryFile() {
  const t = getTauri();
  if (!t) return null;
  if (t.fs && typeof t.fs.readBinaryFile === "function") return t.fs.readBinaryFile.bind(t.fs);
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
let notesDir = "";
let emit = null;
const imageCache = new Map();

const els = {
  title: document.getElementById("title"),
  content: document.getElementById("content"),
  imgRow: document.getElementById("imgRow"),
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

function isAbsPath(p) {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\");
}

function imageAbsPath(p) {
  if (!p) return "";
  if (isAbsPath(p)) return p;
  const base = (notesDir || "").replace(/[\\\/]+$/, "");
  if (!base) return p;
  const rel = String(p).replace(/\//g, "\\");
  return `${base}\\${rel}`;
}

function fileSrcForImage(p) {
  const cached = imageCache.get(p);
  if (cached) return cached;
  return "";
}

async function preloadImagePaths(paths) {
  const readBinaryFile = getFsReadBinaryFile();
  const toLoad = (paths || []).filter((p) => p && !imageCache.has(p));
  if (!toLoad.length) return;

  if (invoke) {
    try {
      const res = await invoke("read_images_data_urls", { paths: toLoad });
      for (const item of res || []) {
        if (!item || !item.path || !item.data_url) continue;
        imageCache.set(item.path, item.data_url);
      }
      return;
    } catch (e) {
      console.warn("read_images_data_urls failed; fallback to fs.readBinaryFile", e);
    }
  }

  if (!readBinaryFile) return;

  await Promise.all(
    toLoad.map(async (p) => {
      try {
        const abs = imageAbsPath(p);
        const bytes = await readBinaryFile(abs);
        const u8 = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes);
        const blob = new Blob([u8]);
        const url = URL.createObjectURL(blob);
        imageCache.set(p, url);
      } catch (e) {
        console.warn("preload image failed", p, e);
      }
    })
  );
}

function render(note) {
  if (!note) return;
  els.title.textContent = note.title || "未命名记录";
  els.content.textContent = note.content || "";
  els.dueAt.textContent = `到期：${formatDate(note.due_at_ms)}`;
  els.status.textContent = note.status === "completed" ? "已完成" : "待完成";

  const imgs = (note.images || []).slice(0, 3);
  if (els.imgRow) {
    els.imgRow.innerHTML = imgs
      .map((p, idx) => {
        const src = fileSrcForImage(p);
        if (!src) return "";
        return `<img src="${src}" alt="图片${idx + 1}" loading="lazy" />`;
      })
      .join("");
  }
}

async function complete() {
  if (!currentNote) {
    await ensureCurrentNote();
  }
  if (!currentNote) {
    alert("未获取到当前提醒内容，请关闭提醒窗口后稍等再次触发。");
    return;
  }
  try {
    if (invoke) {
      await invoke("complete_note", { id: currentNote.id });
    } else if (emit) {
      await emit("note_action", { kind: "complete", id: currentNote.id });
    } else {
      alert("Tauri API 不可用，无法完成。");
      return;
    }
    if (appWindow && typeof appWindow.hide === "function") await appWindow.hide();
  } catch (err) {
    console.error(err);
    alert(`完成失败：${String(err)}`);
  }
}

async function snooze() {
  if (!currentNote) {
    await ensureCurrentNote();
  }
  if (!currentNote) {
    alert("未获取到当前提醒内容，请关闭提醒窗口后稍等再次触发。");
    return;
  }
  try {
    if (invoke) {
      await invoke("snooze_note", { id: currentNote.id, hours: 1 });
    } else if (emit) {
      await emit("note_action", { kind: "snooze", id: currentNote.id, hours: 1 });
    } else {
      alert("Tauri API 不可用，无法延迟。");
      return;
    }
    if (appWindow && typeof appWindow.hide === "function") await appWindow.hide();
  } catch (err) {
    console.error(err);
    alert(`延迟失败：${String(err)}`);
  }
}

async function ensureCurrentNote() {
  if (currentNote) return;
  if (!invoke) return;
  try {
    const note = await invoke("get_last_reminder");
    if (note) {
      currentNote = note;
      await preloadImagePaths((currentNote.images || []).slice(0, 3));
      render(currentNote);
    }
  } catch (e) {
    // ignore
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
  emit = getEmit();
  appWindow = getCurrentWindow();

  if (invoke) {
    try {
      notesDir = (await invoke("get_notes_dir")) || "";
    } catch (_) {
      notesDir = "";
    }
  }

  // The reminder event can be emitted before this window attaches listeners (race on first open).
  // Pull last reminder note as a fallback.
  await ensureCurrentNote();
  if (!currentNote && invoke) {
    for (let i = 0; i < 10; i++) {
      await sleep(150);
      await ensureCurrentNote();
      if (currentNote) break;
    }
  }

  if (listen) {
    listen("reminder", (event) => {
      currentNote = event.payload;
      preloadImagePaths((currentNote && currentNote.images) || []).then(() => render(currentNote));
      render(currentNote);
    });
  }
}

bootstrap();
