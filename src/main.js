import { buildSmartParseMessage, getSpeechRecognitionCtor, parseSmartInput } from "./smart-entry.mjs";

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

function getDialogOpen() {
  const t = getTauri();
  if (!t) return null;
  if (t.dialog && typeof t.dialog.open === "function") return t.dialog.open.bind(t.dialog);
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

let invoke = null;
let listen = null;

const state = {
  notes: [],
  config: null,
  llmConfigPath: "",
  notesDir: "",
  tab: "all",
  priority: "all",
  editingId: null,
  showToday: false,
  formImages: [],
  imageCache: new Map(),
  _preloadingFormImages: false,
  smartListening: false,
  smartRecognition: null,
  smartVoiceBaseText: "",
  smartVoiceFinalText: "",
  smartVoiceInterimText: "",
  smartVoiceRestartTimer: null,
  smartVoiceSilenceTimer: null,
  smartVoiceShouldRestart: false,
  smartVoiceManualStop: false,
  smartVoicePendingApply: false,
  smartVoiceStopReason: "",
  smartParseRequestSeq: 0,
  smartParsing: false
};

const els = {
  refreshBtn: document.getElementById("refreshBtn"),
  settingsBtn: document.getElementById("settingsBtn"),

  toggleTodayBtn: document.getElementById("toggleTodayBtn"),
  todayPanel: document.getElementById("todayPanel"),

  cardGrid: document.getElementById("cardGrid"),
  listCount: document.getElementById("listCount"),

  todayGrid: document.getElementById("todayGrid"),
  todayCount: document.getElementById("todayCount"),

  priorityFilter: document.getElementById("priorityFilter"),
  filtersPanel: document.getElementById("filtersPanel"),

  openAddBtn: document.getElementById("openAddBtn"),
  addBackdrop: document.getElementById("addBackdrop"),
  closeAddBtn: document.getElementById("closeAddBtn"),
  addTitle: document.getElementById("addTitle"),

  settingsBackdrop: document.getElementById("settingsBackdrop"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),

  smartInput: document.getElementById("smartInput"),
  applySmartBtn: document.getElementById("applySmartBtn"),
  voiceSmartBtn: document.getElementById("voiceSmartBtn"),
  smartLoading: document.getElementById("smartLoading"),
  smartLoadingText: document.getElementById("smartLoadingText"),
  smartHint: document.getElementById("smartHint"),

  title: document.getElementById("title"),
  content: document.getElementById("content"),
  pickImagesBtn: document.getElementById("pickImagesBtn"),
  clearImagesBtn: document.getElementById("clearImagesBtn"),
  formImages: document.getElementById("formImages"),
  dueDate: document.getElementById("dueDate"),
  dueTime: document.getElementById("dueTime"),
  repeatHours: document.getElementById("repeatHours"),
  repeatEnabled: document.getElementById("repeatEnabled"),
  priority: document.getElementById("priority"),
  tags: document.getElementById("tags"),
  saveBtn: document.getElementById("saveBtn"),
  clearBtn: document.getElementById("clearBtn"),
  tauriHint: document.getElementById("tauriHint"),

  storagePath: document.getElementById("storagePath"),
  savePathBtn: document.getElementById("savePathBtn"),
  storageHint: document.getElementById("storageHint"),
  titlePresets: document.getElementById("titlePresets"),
  defaultTitle: document.getElementById("defaultTitle"),
  saveTitlePresetsBtn: document.getElementById("saveTitlePresetsBtn"),
  titlePresetList: document.getElementById("titlePresetList"),
  globalRepeat: document.getElementById("globalRepeat"),
  completedHideHours: document.getElementById("completedHideHours"),
  saveCompletedHideBtn: document.getElementById("saveCompletedHideBtn"),

  feishuEnabled: document.getElementById("feishuEnabled"),
  feishuWebhook: document.getElementById("feishuWebhook"),
  saveFeishuBtn: document.getElementById("saveFeishuBtn"),

  siliconflowEnabled: document.getElementById("siliconflowEnabled"),
  siliconflowApiKey: document.getElementById("siliconflowApiKey"),
  siliconflowBaseUrl: document.getElementById("siliconflowBaseUrl"),
  siliconflowModel: document.getElementById("siliconflowModel"),
  testSiliconflowBtn: document.getElementById("testSiliconflowBtn"),
  saveSiliconflowBtn: document.getElementById("saveSiliconflowBtn"),
  siliconflowHint: document.getElementById("siliconflowHint")
};

function nowMs() {
  return Date.now();
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function dateKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatDate(ms) {
  if (!ms) return "-";
  return new Date(ms).toLocaleString();
}

function timeLeft(ms) {
  if (!ms) return "-";
  const diff = ms - nowMs();
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 3600000);
  const m = Math.floor((abs % 3600000) / 60000);
  const str = `${h}h ${m}m`;
  return diff >= 0 ? `剩余 ${str}` : `已超时 ${str}`;
}

function effectiveDueMs(note) {
  return note.snooze_until_ms ?? note.due_at_ms;
}

function isCompleted(note) {
  return note.status === "completed";
}

function isOverdue(note) {
  return !isCompleted(note) && nowMs() >= effectiveDueMs(note);
}

function classify(note) {
  if (isCompleted(note)) return "completed";
  if (isOverdue(note)) return "overdue";
  return "pending";
}

function isAbsPath(p) {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\");
}

function imageAbsPath(p) {
  if (!p) return "";
  if (isAbsPath(p)) return p;
  const base = (state.notesDir || "").replace(/[\\\/]+$/, "");
  if (!base) return p;
  const rel = String(p).replace(/\//g, "\\");
  return `${base}\\${rel}`;
}

function fileSrcForImage(p) {
  const cached = state.imageCache.get(p);
  if (cached) return cached;
  // We intentionally avoid relying on convertFileSrc here because it can be blocked by CSP/protocol.
  // Images are preloaded into `imageCache` (data: url or blob: url) via backend/fs.
  return "";
}

async function preloadImagePaths(paths) {
  const readBinaryFile = getFsReadBinaryFile();
  const toLoad = (paths || []).filter((p) => p && !state.imageCache.has(p));
  if (!toLoad.length) return;

  // Prefer backend data-url (bypasses Tauri fs scope/CSP/protocol issues).
  if (invoke) {
    try {
      const res = await invoke("read_images_data_urls", { paths: toLoad });
      for (const item of res || []) {
        if (!item || !item.path || !item.data_url) continue;
        state.imageCache.set(item.path, item.data_url);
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
        // bytes can be Uint8Array or ArrayBuffer depending on runtime
        const u8 = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes);
        const blob = new Blob([u8]);
        const url = URL.createObjectURL(blob);
        state.imageCache.set(p, url);
      } catch (e) {
        // Ignore unreadable images (moved/deleted).
        console.warn("preload image failed", p, e);
      }
    })
  );
}

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function progressRatio(note) {
  const total = note.due_at_ms - note.created_at_ms;
  if (total <= 0) return 1;
  const elapsed = nowMs() - note.created_at_ms;
  return Math.max(0, Math.min(1, elapsed / total));
}

function colorForRatio(r) {
  const green = [34, 197, 94];
  const yellow = [245, 158, 11];
  const red = [239, 68, 68];
  if (r <= 0.5) {
    const t = r / 0.5;
    const c = [lerp(green[0], yellow[0], t), lerp(green[1], yellow[1], t), lerp(green[2], yellow[2], t)];
    return `rgb(${c.join(",")})`;
  }
  const t = (r - 0.5) / 0.5;
  const c = [lerp(yellow[0], red[0], t), lerp(yellow[1], red[1], t), lerp(yellow[2], red[2], t)];
  return `rgb(${c.join(",")})`;
}

function priorityTheme(priority) {
  if (priority === "high") {
    return { accent: "rgb(239, 68, 68)", tint: "rgba(239, 68, 68, 0.24)" };
  }
  if (priority === "low") {
    return { accent: "rgb(59, 130, 246)", tint: "rgba(59, 130, 246, 0.18)" };
  }
  return { accent: "rgb(245, 158, 11)", tint: "rgba(245, 158, 11, 0.22)" };
}

function openBackdrop(backdropEl) {
  backdropEl.classList.add("open");
  backdropEl.setAttribute("aria-hidden", "false");
}

function closeBackdrop(backdropEl) {
  backdropEl.classList.remove("open");
  backdropEl.setAttribute("aria-hidden", "true");
}

function buildTimeOptions(stepMinutes = 5) {
  const opts = [];
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += stepMinutes) {
      opts.push(`${pad2(h)}:${pad2(m)}`);
    }
  }
  return opts;
}

function ensureTimeOptions() {
  if (!els.dueTime) return;
  if (els.dueTime.options.length > 0) return;
  const options = buildTimeOptions(5);
  for (const t of options) {
    const o = document.createElement("option");
    o.value = t;
    o.textContent = t;
    els.dueTime.appendChild(o);
  }
  els.dueTime.value = "09:00";
}

function setDueTimeValue(value) {
  if (!els.dueTime || !value) return;
  ensureTimeOptions();
  if (!Array.from(els.dueTime.options).some((o) => o.value === value)) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    els.dueTime.appendChild(option);
  }
  els.dueTime.value = value;
}

function setSmartHint(message, tone = "muted") {
  if (!els.smartHint) return;
  els.smartHint.textContent = message || "";
  els.smartHint.className = `notice smart-hint tone-${tone}`;
}

function setSmartParsing(active, text = "") {
  state.smartParsing = !!active;
  if (els.smartLoading) {
    els.smartLoading.classList.toggle("is-hidden", !active);
  }
  if (els.smartLoadingText && text) {
    els.smartLoadingText.textContent = text;
  }
  if (els.applySmartBtn) {
    els.applySmartBtn.disabled = !!active;
    els.applySmartBtn.textContent = active ? "识别中..." : "智能识别";
  }
}

function normalizeFieldText(value) {
  return String(value || "").trim();
}

function applyParsedFields(fields, source = "fallback") {
  if (!fields) return;
  const title = normalizeFieldText(fields.title);
  const content = normalizeFieldText(fields.content);
  const dueDate = normalizeFieldText(fields.due_date ?? fields.dueDate);
  const dueTime = normalizeFieldText(fields.due_time ?? fields.dueTime);
  const priority = normalizeFieldText(fields.priority);
  const tags = Array.isArray(fields.tags) ? fields.tags : [];
  const repeatEnabled = Object.prototype.hasOwnProperty.call(fields, "repeat_enabled")
    ? fields.repeat_enabled
    : fields.repeatEnabled;
  const repeatHours = fields.repeat_interval_hours ?? fields.repeatHours;

  if (title) els.title.value = title;
  if (content || source === "llm") {
    els.content.value = content;
  }
  if (dueDate) els.dueDate.value = dueDate;
  if (dueTime) setDueTimeValue(dueTime);
  if (priority) els.priority.value = priority;
  if (tags.length) els.tags.value = mergeTagText(els.tags.value, tags);
  if (typeof repeatEnabled === "boolean") {
    els.repeatEnabled.checked = repeatEnabled;
  }
  if (Number.isFinite(Number(repeatHours)) && Number(repeatHours) > 0) {
    els.repeatHours.value = String(Number(repeatHours));
  }
}

function mergeTagText(existing, incoming) {
  const current = String(existing || "")
    .split(/[,\uFF0C]/g)
    .map((x) => x.trim())
    .filter(Boolean);
  return uniqStrings([...(incoming || []), ...current]).join(",");
}

function clearSmartVoiceTimers() {
  if (state.smartVoiceRestartTimer) {
    clearTimeout(state.smartVoiceRestartTimer);
    state.smartVoiceRestartTimer = null;
  }
  if (state.smartVoiceSilenceTimer) {
    clearTimeout(state.smartVoiceSilenceTimer);
    state.smartVoiceSilenceTimer = null;
  }
}

function currentSmartVoiceText() {
  return [state.smartVoiceBaseText, state.smartVoiceFinalText, state.smartVoiceInterimText]
    .map((x) => String(x || "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function renderSmartVoiceText() {
  if (!els.smartInput) return;
  const text = currentSmartVoiceText();
  if (text) {
    els.smartInput.value = text;
  }
}

function resetSmartVoiceState() {
  clearSmartVoiceTimers();
  state.smartRecognition = null;
  state.smartListening = false;
  state.smartVoiceBaseText = "";
  state.smartVoiceFinalText = "";
  state.smartVoiceInterimText = "";
  state.smartVoiceShouldRestart = false;
  state.smartVoiceManualStop = false;
  state.smartVoicePendingApply = false;
  state.smartVoiceStopReason = "";
}

function armSmartVoiceSilenceTimer() {
  if (!state.smartListening) return;
  if (state.smartVoiceSilenceTimer) clearTimeout(state.smartVoiceSilenceTimer);
  state.smartVoiceSilenceTimer = setTimeout(() => {
    requestStopSmartVoice({
      applyAfterStop: true,
      reason: "长时间没有新的语音输入，已自动停止并开始智能识别。"
    });
  }, 12000);
}

function finalizeSmartVoiceSession() {
  const shouldApply = state.smartVoicePendingApply;
  const reason = state.smartVoiceStopReason;
  const hasText = !!currentSmartVoiceText();
  renderSmartVoiceText();
  resetSmartVoiceState();
  syncVoiceButton();

  if (reason) {
    setSmartHint(reason, shouldApply ? "active" : "warning");
  } else if (shouldApply) {
    setSmartHint("语音输入已结束，正在进行智能识别。", "active");
  } else {
    setSmartHint("语音输入已停止。", "muted");
  }

  if (shouldApply && hasText) {
    Promise.resolve()
      .then(() => applySmartInput())
      .catch((err) => {
        console.error(err);
        setSmartHint(`语音识别后的智能解析失败：${String(err)}`, "warning");
      });
  }
}

function requestStopSmartVoice({ applyAfterStop = true, reason = "" } = {}) {
  state.smartVoiceShouldRestart = false;
  state.smartVoiceManualStop = true;
  state.smartVoicePendingApply = applyAfterStop;
  state.smartVoiceStopReason = reason;
  clearSmartVoiceTimers();

  if (!state.smartRecognition) {
    finalizeSmartVoiceSession();
    return;
  }

  try {
    state.smartRecognition.stop();
  } catch (_) {
    finalizeSmartVoiceSession();
  }
}

function resetSmartInput() {
  if (state.smartListening || state.smartRecognition) {
    requestStopSmartVoice({ applyAfterStop: false, reason: "" });
  }
  resetSmartVoiceState();
  if (els.smartInput) els.smartInput.value = "";
  setSmartHint("先写一句话，或直接点“语音输入”，系统会自动识别时间、优先级、标签和重复提醒。");
  syncVoiceButton();
}

function translateSpeechError(code) {
  const map = {
    "aborted": "已取消语音识别",
    "audio-capture": "没有检测到可用麦克风",
    "network": "语音识别服务暂时不可用",
    "not-allowed": "没有麦克风权限",
    "service-not-allowed": "当前环境禁止使用语音识别",
    "no-speech": "没有听到有效语音"
  };
  return map[code] || code || "未知错误";
}

function syncVoiceButton() {
  if (!els.voiceSmartBtn) return;
  const supported = !!getSpeechRecognitionCtor(window);
  if (!supported) {
    els.voiceSmartBtn.disabled = true;
    els.voiceSmartBtn.textContent = "语音不可用";
    els.voiceSmartBtn.title = "当前运行环境不支持语音识别";
    els.voiceSmartBtn.classList.remove("active");
    return;
  }

  els.voiceSmartBtn.disabled = false;
  if (state.smartListening) {
    els.voiceSmartBtn.textContent = "结束并解析";
    els.voiceSmartBtn.title = "点击停止录音并开始智能识别";
    els.voiceSmartBtn.classList.add("active");
  } else {
    els.voiceSmartBtn.textContent = "语音输入";
    els.voiceSmartBtn.title = "点击后开始说话";
    els.voiceSmartBtn.classList.remove("active");
  }
}

async function applySmartInput() {
  const text = (els.smartInput && els.smartInput.value ? els.smartInput.value : "").trim();
  if (!text) {
    setSmartHint("请先输入一句话，再进行智能识别。", "warning");
    return;
  }

  const result = parseSmartInput(text, new Date());
  const hasLocal = !!(result && result.ok);
  if (hasLocal) {
    applyParsedFields(result.fields, "fallback");
    setSmartHint(
      `${buildSmartParseMessage(result)}；正在尝试用硅基流动进一步优化...`,
      invoke ? "active" : "warning"
    );
  } else {
    setSmartHint("本地基础解析也没识别到明确字段，正在尝试硅基流动...", invoke ? "active" : "warning");
  }

  if (!invoke) {
    if (!hasLocal) {
      setSmartHint("当前环境无法调用后端智能解析，请手动补充字段。", "warning");
    }
    return;
  }

  const requestSeq = ++state.smartParseRequestSeq;
  const sourceText = text;
  setSmartParsing(true, "正在尝试用硅基流动优化解析...");

  try {
    const response = await invoke("smart_parse_text", { text: sourceText });
    if (requestSeq !== state.smartParseRequestSeq) return;
    if ((els.smartInput && els.smartInput.value ? els.smartInput.value : "").trim() !== sourceText) return;
    if (response && response.ok && response.fields) {
      applyParsedFields(response.fields, "llm");
      setSmartHint(response.message || "已使用硅基流动完成智能解析。", "success");
      return;
    }
  } catch (err) {
    console.warn("smart_parse_text failed after local parse", err);
    if (requestSeq !== state.smartParseRequestSeq) return;
    const prefix = hasLocal ? "已先完成本地基础解析；" : "";
    if (hasLocal) {
      setSmartHint(`${prefix}${String(err)}`, "warning");
    } else {
      setSmartHint(`硅基流动解析失败，且本地基础解析也没有拿到足够结果：${String(err)}`, "warning");
    }
    return;
  } finally {
    if (requestSeq === state.smartParseRequestSeq) {
      setSmartParsing(false);
    }
  }

  if (!hasLocal) {
    setSmartHint("未拿到可用解析结果，请手动补充字段。", "warning");
  }
}

function toggleSmartVoiceInput() {
  const SpeechCtor = getSpeechRecognitionCtor(window);
  if (!SpeechCtor) {
    setSmartHint("当前环境不支持语音识别，请直接输入一句话后点击“智能识别”。", "warning");
    syncVoiceButton();
    return;
  }

  if (state.smartListening && state.smartRecognition) {
    requestStopSmartVoice({
      applyAfterStop: true,
      reason: "已停止语音输入，正在进行智能识别。"
    });
    return;
  }

  resetSmartVoiceState();
  state.smartListening = true;
  state.smartVoiceShouldRestart = true;
  state.smartVoiceBaseText = (els.smartInput && els.smartInput.value ? els.smartInput.value : "").trim();
  syncVoiceButton();
  setSmartHint("正在准备语音输入，你可以连续说话，停顿一小会也不会立刻结束。", "active");

  const startRecognition = () => {
    if (!state.smartListening || !state.smartVoiceShouldRestart) return;

    const recognition = new SpeechCtor();
    state.smartRecognition = recognition;
    recognition.lang = "zh-CN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      state.smartListening = true;
      syncVoiceButton();
      armSmartVoiceSilenceTimer();
      setSmartHint("正在听你说话，可以连续说，完成后点一次“停止语音”即可解析。", "active");
    };

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result && result[0] && result[0].transcript ? result[0].transcript : "";
        if (!text) continue;
        if (result.isFinal) {
          state.smartVoiceFinalText = `${state.smartVoiceFinalText} ${text}`.trim();
        } else {
          interim += ` ${text}`;
        }
      }
      state.smartVoiceInterimText = interim.trim();
      renderSmartVoiceText();
      armSmartVoiceSilenceTimer();
    };

    recognition.onerror = (event) => {
      const code = event && event.error ? event.error : "";
      if (code === "aborted" && state.smartVoiceManualStop) {
        return;
      }
      if (code === "no-speech" && state.smartListening && !state.smartVoiceManualStop) {
        setSmartHint("暂时没有听到语音，继续等待中...", "active");
        armSmartVoiceSilenceTimer();
        return;
      }
      state.smartVoiceShouldRestart = false;
      state.smartVoicePendingApply = false;
      state.smartVoiceStopReason = `语音识别失败：${translateSpeechError(code)}`;
    };

    recognition.onend = () => {
      state.smartRecognition = null;
      if (state.smartListening && state.smartVoiceShouldRestart && !state.smartVoiceManualStop) {
        state.smartVoiceRestartTimer = setTimeout(() => {
          startRecognition();
        }, 280);
        return;
      }
      finalizeSmartVoiceSession();
    };

    try {
      recognition.start();
    } catch (err) {
      state.smartVoiceShouldRestart = false;
      state.smartVoicePendingApply = false;
      state.smartVoiceStopReason = `语音识别启动失败：${String(err)}`;
      finalizeSmartVoiceSession();
    }
  };

  startRecognition();
}

function clearForm() {
  state.editingId = null;
  resetSmartInput();
  els.addTitle.textContent = "新增记录";
  els.saveBtn.textContent = "保存";

  els.title.value = (state.config && state.config.default_title) ? state.config.default_title : "";
  els.content.value = "";
  els.tags.value = "";
  els.priority.value = "medium";
  els.repeatHours.value = 5;
  els.repeatEnabled.checked = true;
  state.formImages = [];
  renderFormImages();

  const today = new Date();
  els.dueDate.value = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  setDueTimeValue(`${pad2(today.getHours())}:${pad2(Math.floor(today.getMinutes() / 5) * 5)}`);
}

function setFormFromNote(note) {
  state.editingId = note.id;
  resetSmartInput();
  setSmartHint("编辑时也可以先输入一句话重新改写字段，再手动微调。");
  els.addTitle.textContent = "修改记录";
  els.saveBtn.textContent = "保存修改";

  els.title.value = note.title || "";
  els.content.value = note.content || "";
  els.tags.value = (note.tags || []).join(",");
  els.priority.value = note.priority || "medium";
  els.repeatHours.value = note.repeat_interval_hours ?? 5;
  els.repeatEnabled.checked = !!note.repeat_enabled;
  state.formImages = Array.isArray(note.images) ? note.images.slice() : [];
  renderFormImages();

  const due = new Date(note.due_at_ms);
  els.dueDate.value = `${due.getFullYear()}-${pad2(due.getMonth() + 1)}-${pad2(due.getDate())}`;
  setDueTimeValue(`${pad2(due.getHours())}:${pad2(due.getMinutes())}`);
}

function renderFormImages() {
  if (!els.formImages) return;
  const imgs = state.formImages || [];
  const missing = imgs.filter((p) => p && !state.imageCache.has(p));
  if (missing.length && !state._preloadingFormImages) {
    state._preloadingFormImages = true;
    preloadImagePaths(missing)
      .then(() => {
        state._preloadingFormImages = false;
        renderFormImages();
      })
      .catch(() => {
        state._preloadingFormImages = false;
      });
  }

  if (!imgs.length) {
    els.formImages.innerHTML = `<div class="notice">未添加图片</div>`;
    return;
  }
  els.formImages.innerHTML = imgs
    .map((p, idx) => {
      const src = fileSrcForImage(p);
      const img = src ? `<img src="${src}" alt="图片${idx + 1}" loading="lazy" />` : `<div class="notice">图片</div>`;
      return `<div class="img-thumb">${img}<button class="img-remove" data-action="remove_image" data-idx="${idx}" type="button">×</button></div>`;
    })
    .join("");
}

function filteredByPriority(notes) {
  if (state.priority === "all") return notes;
  return notes.filter((n) => (n.priority || "medium") === state.priority);
}

function sortByDueAsc(notes) {
  return notes.slice().sort((a, b) => effectiveDueMs(a) - effectiveDueMs(b));
}

function renderCard(note) {
  const ratio = progressRatio(note);
  const theme = priorityTheme(note.priority || "medium");
  const status = classify(note);
  const progressColor = isCompleted(note) ? "rgb(148, 163, 184)" : colorForRatio(ratio);
  const tags = (note.tags || []).map((t) => `<span class="tag">${t}</span>`).join("");
  const priorityLabel = note.priority === "high" ? "高" : note.priority === "low" ? "低" : "中";
  const images = (note.images || [])
    .slice(0, 6)
    .map((p, idx) => {
      const src = fileSrcForImage(p);
      if (!src) return "";
      return `<div class="img-thumb"><img src="${src}" alt="图片${idx + 1}" loading="lazy" /></div>`;
    })
    .join("");
  const imagesBlock = images ? `<div class="img-grid">${images}</div>` : "";

  const pills = [];
  if (status === "overdue") pills.push(`<span class="status-pill" style="border-color: rgba(239,68,68,0.35)">已超时</span>`);
  if (status === "pending") pills.push(`<span class="status-pill">进行中</span>`);
  if (status === "completed") pills.push(`<span class="status-pill">已完成</span>`);

  const actions = [];
  actions.push(`<button class="btn ghost" data-action="edit" data-id="${note.id}">修改</button>`);
  if (status !== "completed") {
    actions.unshift(`<button class="btn" data-action="complete" data-id="${note.id}">完成</button>`);
    actions.unshift(`<button class="btn ghost" data-action="snooze" data-id="${note.id}">延迟1小时</button>`);
  }

  return `
    <div class="card" style="--accent:${theme.accent}; --tint:${theme.tint}">
      <h3>${note.title || "未命名记录"}</h3>
      <p>${note.content || ""}</p>
      ${imagesBlock}
      <div class="meta">
        <span>到期：${formatDate(note.due_at_ms)}</span>
        <span>${timeLeft(effectiveDueMs(note))}</span>
        <span>重要：${priorityLabel}</span>
      </div>
      <div class="progress"><span style="width:${Math.round(ratio * 100)}%; background:${progressColor}"></span></div>
      <div class="tags">${tags}</div>
      <div class="card-actions">
        ${pills.join("")}
        ${actions.join("")}
      </div>
    </div>
  `;
}

function render() {
  const all = filteredByPriority(state.notes || []);

  if (els.toggleTodayBtn) els.toggleTodayBtn.classList.toggle("active", !!state.showToday);
  if (els.todayPanel) els.todayPanel.classList.toggle("is-hidden", !state.showToday);

  if (state.showToday) {
    const todayKey = dateKey(nowMs());
    const today = sortByDueAsc(
      all.filter((n) => {
        const status = classify(n);
        if (status !== "pending" && status !== "overdue") return false;
        return dateKey(effectiveDueMs(n)) === todayKey;
      })
    );

    els.todayCount.textContent = today.length ? `共 ${today.length} 条` : "暂无";
    els.todayGrid.innerHTML = today.length ? today.map(renderCard).join("") : `<div class="notice">今天暂无需要完成的记录。</div>`;
  }

  let list = all;
  if (state.tab === "pending") list = all.filter((n) => classify(n) === "pending");
  if (state.tab === "overdue") list = all.filter((n) => classify(n) === "overdue");
  if (state.tab === "completed") list = all.filter((n) => classify(n) === "completed");
  list = sortByDueAsc(list);

  const completedCount = all.filter((n) => isCompleted(n)).length;
  els.listCount.textContent = `共 ${list.length} 条（已完成总数 ${completedCount}）`;

  els.cardGrid.innerHTML = list.map(renderCard).join("");

  if (state.config) {
    els.storagePath.value = state.config.storage_path || "";
    els.storageHint.textContent = `当前：${state.config.storage_path || ""}`;
    els.globalRepeat.checked = !!state.config.global_repeat_enabled;
    els.completedHideHours.value = String(state.config.completed_hide_after_hours ?? 72);
    if (els.feishuEnabled) els.feishuEnabled.checked = !!state.config.feishu_push_enabled;
    if (els.feishuWebhook) els.feishuWebhook.value = state.config.feishu_webhook_url || "";
    if (els.siliconflowEnabled) els.siliconflowEnabled.checked = !!state.config.siliconflow_enabled;
    if (els.siliconflowApiKey) els.siliconflowApiKey.value = state.config.siliconflow_api_key || "";
    if (els.siliconflowBaseUrl) els.siliconflowBaseUrl.value = state.config.siliconflow_base_url || "https://api.siliconflow.cn/v1";
    if (els.siliconflowModel) els.siliconflowModel.value = state.config.siliconflow_model || "";
    if (els.siliconflowHint) {
      const path = state.llmConfigPath || "llm.local.json";
      els.siliconflowHint.textContent = `当前 LLM 配置文件：${path}。你只需要在这里填写并点击“保存硅基流动设置”，应用会自动写入这个文件。`;
    }

    if (els.titlePresets) {
      const presets = Array.isArray(state.config.title_presets) ? state.config.title_presets : [];
      els.titlePresets.value = presets.join("\n");
    }
    if (els.defaultTitle) els.defaultTitle.value = state.config.default_title || "";
    renderTitlePresets();
  }
}

async function loadAll() {
  if (!invoke) {
    els.tauriHint.textContent = "Tauri API 未就绪：如果你是用 exe 打开的，请稍等 1-2 秒或重启应用。";
    return;
  }
  try {
    const [notes, config, notesDir, llmConfigPath] = await Promise.all([
      invoke("get_notes"),
      invoke("get_config"),
      invoke("get_notes_dir"),
      invoke("get_llm_config_path")
    ]);
    state.notes = notes || [];
    state.config = config || null;
    state.notesDir = notesDir || "";
    state.llmConfigPath = llmConfigPath || "";
    els.tauriHint.textContent = "";
    render();
    // Preload images so thumbnails work even if convertFileSrc is blocked by CSP/protocol quirks.
    const paths = [];
    for (const n of state.notes) {
      for (const p of n.images || []) paths.push(p);
    }
    await preloadImagePaths(paths);
    render();
  } catch (err) {
    console.error(err);
    alert(`加载失败：${String(err)}`);
  }
}

function uniqStrings(list) {
  const out = [];
  const seen = new Set();
  for (const x of list || []) {
    if (!x) continue;
    const k = String(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

async function pickImages() {
  if (!invoke) {
    alert("Tauri API 不可用，无法选择图片。");
    return;
  }
  const open = getDialogOpen();
  if (!open) {
    alert("无法打开文件选择器：Tauri dialog API 不可用。");
    return;
  }

  try {
    const selected = await open({
      multiple: true,
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"] }
      ]
    });

    const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
    if (!paths.length) return;

    const stored = await invoke("import_images", { paths });
    state.formImages = uniqStrings([...(state.formImages || []), ...(stored || [])]);
    await preloadImagePaths(stored || []);
    renderFormImages();
  } catch (err) {
    console.error(err);
    alert(`导入图片失败：${String(err)}`);
  }
}

function dueAtMsFromInputs() {
  const d = (els.dueDate.value || "").trim();
  const t = (els.dueTime.value || "").trim();
  if (!d) throw new Error("请选择日期");
  if (!t) throw new Error("请选择时间");
  const ms = new Date(`${d}T${t}:00`).getTime();
  if (Number.isNaN(ms)) throw new Error("日期/时间无效");
  return ms;
}

async function saveNote() {
  if (!invoke) {
    alert("Tauri API 不可用，无法保存。");
    return;
  }

  const title = els.title.value.trim();
  const content = els.content.value.trim();
  if (!title && !content) {
    alert("请至少填写标题或内容");
    return;
  }

  let dueAtMs = 0;
  try {
    dueAtMs = dueAtMsFromInputs();
  } catch (e) {
    alert(String(e.message || e));
    return;
  }

  const input = {
    title,
    content,
    due_at_ms: dueAtMs,
    priority: els.priority.value,
    tags: els.tags.value.split(",").map((x) => x.trim()).filter(Boolean),
    images: (state.formImages || []).slice(),
    repeat_enabled: els.repeatEnabled.checked,
    repeat_interval_hours: Number(els.repeatHours.value || 5)
  };

  try {
    if (state.editingId) {
      const updated = await invoke("update_note", { id: state.editingId, input });
      state.notes = state.notes.map((n) => (n.id === updated.id ? updated : n));
    } else {
      const newNote = await invoke("add_note", { input });
      state.notes.unshift(newNote);
    }
    render();
    clearForm();
    closeBackdrop(els.addBackdrop);
  } catch (err) {
    console.error(err);
    alert(`保存失败：${String(err)}`);
  }
}

async function savePath() {
  if (!invoke) return;
  const path = els.storagePath.value.trim();
  if (!path) {
    alert("请输入存储路径");
    return;
  }
  try {
    const config = await invoke("set_storage_path", { path });
    state.config = config;
    try {
      state.notesDir = (await invoke("get_notes_dir")) || "";
    } catch (_) {
      state.notesDir = "";
    }
    // Reset image cache because base directory may have changed.
    for (const url of state.imageCache.values()) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    state.imageCache.clear();
    const pathsToLoad = [];
    for (const n of state.notes || []) {
      for (const p of n.images || []) pathsToLoad.push(p);
    }
    await preloadImagePaths(pathsToLoad);
    render();
  } catch (err) {
    console.error(err);
    alert(`保存路径失败：${String(err)}`);
  }
}

async function toggleGlobalRepeat() {
  if (!invoke) return;
  try {
    const config = await invoke("set_global_repeat", { enabled: els.globalRepeat.checked });
    state.config = config;
    render();
  } catch (err) {
    console.error(err);
    alert(`切换失败：${String(err)}`);
  }
}

async function saveCompletedHide() {
  if (!invoke) return;
  const hours = Number(els.completedHideHours.value || 0);
  if (Number.isNaN(hours) || hours < 0) {
    alert("请输入有效的小时数（>=0）");
    return;
  }
  try {
    const config = await invoke("set_completed_hide_after_hours", { hours });
    state.config = config;
    await loadAll();
  } catch (err) {
    console.error(err);
    alert(`保存失败：${String(err)}`);
  }
}

function parseTitlePresets(text) {
  // Accept either real newlines OR pasted literal "\n" sequences.
  const normalized = String(text || "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n");

  const lines = normalized
    .split(/\r?\n/)
    .flatMap((line) => String(line).split(/[,\uFF0C]/g))
    .map((x) => x.trim())
    .filter(Boolean);

  return uniqStrings(lines);
}

function renderTitlePresets() {
  if (!els.titlePresetList) return;
  const presets = (state.config && Array.isArray(state.config.title_presets)) ? state.config.title_presets : [];
  els.titlePresetList.innerHTML = "";
  for (const t of presets) {
    const opt = document.createElement("option");
    opt.value = String(t);
    els.titlePresetList.appendChild(opt);
  }
}

async function saveTitlePresets() {
  if (!invoke) return;
  const presets = parseTitlePresets(els.titlePresets ? els.titlePresets.value : "");
  const default_title = (els.defaultTitle ? els.defaultTitle.value : "").trim();
  try {
    const config = await invoke("set_title_presets", { presets, defaultTitle: default_title });
    state.config = config;
    render();
  } catch (err) {
    // Fallback if runtime uses snake_case mapping.
    try {
      const config = await invoke("set_title_presets", { presets, default_title });
      state.config = config;
      render();
    } catch (err2) {
      console.error(err2);
      alert(`保存失败：${String(err2)}`);
    }
  }
}

async function saveFeishu() {
  if (!invoke) return;
  const enabled = !!(els.feishuEnabled && els.feishuEnabled.checked);
  const webhook_url = (els.feishuWebhook && els.feishuWebhook.value ? els.feishuWebhook.value : "").trim();
  if (enabled && !webhook_url) {
    alert("开启飞书推送需要填写 Webhook URL");
    return;
  }
  try {
    // Tauri command args use camelCase on the JS side.
    const config = await invoke("set_feishu_push", { enabled, webhookUrl: webhook_url });
    state.config = config;
    render();
  } catch (err) {
    console.error(err);
    alert(`保存失败：${String(err)}`);
  }
}

async function saveSiliconflow() {
  if (!invoke) return;
  const enabled = !!(els.siliconflowEnabled && els.siliconflowEnabled.checked);
  const apiKey = (els.siliconflowApiKey && els.siliconflowApiKey.value ? els.siliconflowApiKey.value : "").trim();
  const baseUrl = (els.siliconflowBaseUrl && els.siliconflowBaseUrl.value ? els.siliconflowBaseUrl.value : "").trim();
  const model = (els.siliconflowModel && els.siliconflowModel.value ? els.siliconflowModel.value : "").trim();

  if (enabled && !apiKey) {
    alert("启用硅基流动智能解析时，请先填写 API Key。");
    return;
  }
  if (enabled && !model) {
    alert("启用硅基流动智能解析时，请先填写模型名称。");
    return;
  }

  try {
    const config = await invoke("set_siliconflow_config", {
      enabled,
      apiKey,
      baseUrl,
      model
    });
    state.config = config;
    render();
    const path = state.llmConfigPath || "llm.local.json";
    setSmartHint(
      enabled
        ? `硅基流动设置已保存到 ${path}，后续智能识别会优先走 LLM。`
        : `已关闭硅基流动智能解析，配置文件仍保留在 ${path}，智能识别将退回本地基础解析。`,
      enabled ? "success" : "warning"
    );
  } catch (err) {
    console.error(err);
    alert(`保存硅基流动设置失败：${String(err)}`);
  }
}

async function testSiliconflow() {
  if (!invoke) return;
  try {
    const message = await invoke("test_siliconflow_connection");
    if (els.siliconflowHint) {
      els.siliconflowHint.textContent = message;
    }
    setSmartHint(message, "success");
  } catch (err) {
    const message = `硅基流动连接测试失败：${String(err)}`;
    if (els.siliconflowHint) {
      els.siliconflowHint.textContent = message;
    }
    setSmartHint(message, "warning");
  }
}

async function completeNote(id) {
  if (!invoke) return;
  try {
    await invoke("complete_note", { id });
    await loadAll();
  } catch (err) {
    console.error(err);
    alert(`完成失败：${String(err)}`);
  }
}

async function snoozeNote(id, hours = 1) {
  if (!invoke) return;
  try {
    await invoke("snooze_note", { id, hours });
    await loadAll();
  } catch (err) {
    console.error(err);
    alert(`延迟失败：${String(err)}`);
  }
}

function onCardAction(e) {
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;
  const action = target.dataset.action;
  const id = target.dataset.id;
  if (!action || !id) return;

  if (action === "complete") completeNote(id);
  if (action === "snooze") snoozeNote(id, 1);
  if (action === "edit") {
    const note = (state.notes || []).find((n) => n.id === id);
    if (!note) return;
    setFormFromNote(note);
    openBackdrop(els.addBackdrop);
    setTimeout(() => (els.smartInput || els.content).focus(), 0);
  }
}

function wireFilters() {
  els.filtersPanel.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    if (!target.classList.contains("tab")) return;
    const tab = target.dataset.tab;
    if (!tab) return;
    state.tab = tab;
    for (const btn of els.filtersPanel.querySelectorAll(".tab")) {
      btn.classList.toggle("active", btn === target);
    }
    render();
  });

  els.priorityFilter.addEventListener("change", () => {
    state.priority = els.priorityFilter.value;
    render();
  });
}

function wireUi() {
  els.refreshBtn.addEventListener("click", loadAll);
  els.settingsBtn.addEventListener("click", () => openBackdrop(els.settingsBackdrop));

  if (els.toggleTodayBtn) {
    els.toggleTodayBtn.addEventListener("click", () => {
      state.showToday = !state.showToday;
      render();
    });
  }

  els.openAddBtn.addEventListener("click", () => {
    clearForm();
    openBackdrop(els.addBackdrop);
    setTimeout(() => (els.smartInput || els.content).focus(), 0);
  });

  if (els.applySmartBtn) els.applySmartBtn.addEventListener("click", applySmartInput);
  if (els.voiceSmartBtn) els.voiceSmartBtn.addEventListener("click", toggleSmartVoiceInput);
  if (els.smartInput) {
    els.smartInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        applySmartInput();
      }
    });
  }

  if (els.pickImagesBtn) els.pickImagesBtn.addEventListener("click", pickImages);
  if (els.clearImagesBtn) {
    els.clearImagesBtn.addEventListener("click", () => {
      state.formImages = [];
      renderFormImages();
    });
  }
  if (els.formImages) {
    els.formImages.addEventListener("click", (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.dataset.action !== "remove_image") return;
      const idx = Number(target.dataset.idx);
      if (Number.isNaN(idx)) return;
      state.formImages = (state.formImages || []).filter((_, i) => i !== idx);
      renderFormImages();
    });
  }

  els.closeAddBtn.addEventListener("click", () => closeBackdrop(els.addBackdrop));
  els.closeSettingsBtn.addEventListener("click", () => closeBackdrop(els.settingsBackdrop));

  els.addBackdrop.addEventListener("click", (e) => {
    if (e.target === els.addBackdrop) closeBackdrop(els.addBackdrop);
  });
  els.settingsBackdrop.addEventListener("click", (e) => {
    if (e.target === els.settingsBackdrop) closeBackdrop(els.settingsBackdrop);
  });

  els.saveBtn.addEventListener("click", saveNote);
  els.clearBtn.addEventListener("click", clearForm);

  els.savePathBtn.addEventListener("click", savePath);
  els.globalRepeat.addEventListener("change", toggleGlobalRepeat);
  els.saveCompletedHideBtn.addEventListener("click", saveCompletedHide);
  if (els.saveTitlePresetsBtn) els.saveTitlePresetsBtn.addEventListener("click", saveTitlePresets);
  if (els.saveFeishuBtn) els.saveFeishuBtn.addEventListener("click", saveFeishu);
  if (els.testSiliconflowBtn) els.testSiliconflowBtn.addEventListener("click", testSiliconflow);
  if (els.saveSiliconflowBtn) els.saveSiliconflowBtn.addEventListener("click", saveSiliconflow);

  els.cardGrid.addEventListener("click", onCardAction);
  els.todayGrid.addEventListener("click", onCardAction);

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeBackdrop(els.addBackdrop);
      closeBackdrop(els.settingsBackdrop);
    }
  });

  wireFilters();
}

async function bootstrap() {
  ensureTimeOptions();
  wireUi();
  clearForm();
  syncVoiceButton();

  for (let i = 0; i < 40; i++) {
    if (getTauri()) break;
    await sleep(50);
  }

  invoke = getInvoke();
  listen = getListen();

  if (!invoke) {
    els.tauriHint.textContent =
      "Tauri API 不可用。请确认你运行的是 NotebookLite.exe（不是用浏览器打开 html），然后重启应用。";
    console.error("Tauri API not available", window.__TAURI__);
    return;
  }

  if (listen) {
    listen("reminder", (event) => {
      const note = event.payload;
      if (!note) return;
      state.notes = state.notes.map((n) => (n.id === note.id ? note : n));
      render();
    });

    listen("open_add", () => {
      clearForm();
      openBackdrop(els.addBackdrop);
      setTimeout(() => (els.smartInput || els.content).focus(), 0);
    });

    listen("toggle_today", () => {
      state.showToday = !state.showToday;
      render();
    });

    listen("notes_changed", () => {
      loadAll();
    });
  }

  await loadAll();
}

bootstrap();
