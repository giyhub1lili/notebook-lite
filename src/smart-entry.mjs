function pad2(n) {
  return String(n).padStart(2, "0");
}

function cleanText(text) {
  return String(text || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\u3000/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function replaceFirst(source, fragment) {
  if (!fragment) return source;
  const idx = source.indexOf(fragment);
  if (idx < 0) return source;
  return `${source.slice(0, idx)} ${source.slice(idx + fragment.length)}`;
}

function dateOnly(value) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function addDays(value, days) {
  const next = dateOnly(value);
  next.setDate(next.getDate() + days);
  return next;
}

function formatDateInput(value) {
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
}

function formatTimeInput(hours, minutes) {
  return `${pad2(hours)}:${pad2(minutes)}`;
}

function parseWeekday(ch) {
  if (ch === "日" || ch === "天") return 0;
  return "一二三四五六".indexOf(ch) + 1;
}

function nextWeekday(now, target, includeToday) {
  const base = dateOnly(now);
  let delta = target - base.getDay();
  if (delta < 0 || (!includeToday && delta === 0)) delta += 7;
  base.setDate(base.getDate() + delta);
  return base;
}

function applyPeriodToHour(hour, period) {
  let out = hour;
  if (period === "下午" || period === "晚上" || period === "今晚" || period === "明晚") {
    if (out < 12) out += 12;
  } else if (period === "中午") {
    if (out < 11) out += 12;
  } else if (period === "凌晨") {
    if (out === 12) out = 0;
  }
  return out;
}

function defaultHourForPeriod(period) {
  if (period === "凌晨") return 1;
  if (period === "早上" || period === "早晨" || period === "今早" || period === "明早" || period === "清晨") return 9;
  if (period === "上午") return 10;
  if (period === "中午") return 12;
  if (period === "下午") return 15;
  if (period === "晚上" || period === "今晚" || period === "明晚") return 20;
  return 9;
}

function normalizeMinute(minute) {
  const m = Math.max(0, Math.min(59, Number(minute) || 0));
  return m;
}

function detectTags(raw, working, recognized) {
  const tags = [];
  working = working.replace(/#([A-Za-z0-9_\-\u4e00-\u9fa5]+)/g, (_, tag) => {
    tags.push(tag.trim());
    return " ";
  });
  if (tags.length) recognized.tags = [...new Set(tags)];
  return { working, tags: recognized.tags || [] };
}

function detectPriority(working, recognized) {
  const rules = [
    { priority: "high", label: "高", patterns: ["高优先级", "优先级高", "优先度高", "优先度设为高", "优先级设为高", "重要", "紧急", "尽快"] },
    { priority: "medium", label: "中", patterns: ["中优先级", "优先级中", "优先度中", "优先度设为中", "优先级设为中"] },
    { priority: "low", label: "低", patterns: ["低优先级", "优先级低", "优先度低", "优先度设为低", "优先级设为低", "不急"] }
  ];

  for (const rule of rules) {
    for (const pattern of rule.patterns) {
      if (working.includes(pattern)) {
        working = replaceFirst(working, pattern);
        recognized.priority = rule.priority;
        recognized.priorityLabel = rule.label;
        return { working, priority: rule.priority };
      }
    }
  }

  return { working, priority: null };
}

function detectRepeat(working, recognized) {
  const disabledMatch = working.match(/(不重复|不要重复|无需重复)/);
  if (disabledMatch) {
    working = replaceFirst(working, disabledMatch[0]);
    recognized.repeatEnabled = false;
    recognized.repeatLabel = "关闭";
    return { working };
  }

  const intervalMatch = working.match(/(?:每|隔)\s*(\d+)\s*(?:个)?\s*(小时|天)\s*(?:提醒|重复|再提醒)?/);
  if (intervalMatch) {
    const amount = Number(intervalMatch[1] || 0);
    const unit = intervalMatch[2];
    const hours = unit === "天" ? amount * 24 : amount;
    if (hours > 0) {
      working = replaceFirst(working, intervalMatch[0]);
      recognized.repeatEnabled = true;
      recognized.repeatHours = hours;
      recognized.repeatLabel = `每${hours}小时`;
      return { working };
    }
  }

  const enabledMatch = working.match(/(重复提醒|重复|循环提醒)/);
  if (enabledMatch) {
    working = replaceFirst(working, enabledMatch[0]);
    recognized.repeatEnabled = true;
    recognized.repeatLabel = "开启";
  }

  return { working };
}

function detectExplicitDate(now, working, recognized) {
  let match = working.match(/(\d{4})[\/\-年](\d{1,2})[\/\-月](\d{1,2})日?/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const date = new Date(year, month, day);
    if (!Number.isNaN(date.getTime())) {
      working = replaceFirst(working, match[0]);
      recognized.date = dateOnly(date);
      return { working, date: recognized.date };
    }
  }

  match = working.match(/(\d{1,2})月(\d{1,2})日?/);
  if (match) {
    const month = Number(match[1]) - 1;
    const day = Number(match[2]);
    let year = now.getFullYear();
    let date = new Date(year, month, day);
    if (!Number.isNaN(date.getTime()) && dateOnly(date) < dateOnly(now)) {
      year += 1;
      date = new Date(year, month, day);
    }
    if (!Number.isNaN(date.getTime())) {
      working = replaceFirst(working, match[0]);
      recognized.date = dateOnly(date);
      return { working, date: recognized.date };
    }
  }

  match = working.match(/\b(\d{1,2})[\/\-](\d{1,2})\b/);
  if (match) {
    const month = Number(match[1]) - 1;
    const day = Number(match[2]);
    let year = now.getFullYear();
    let date = new Date(year, month, day);
    if (!Number.isNaN(date.getTime()) && dateOnly(date) < dateOnly(now)) {
      year += 1;
      date = new Date(year, month, day);
    }
    if (!Number.isNaN(date.getTime())) {
      working = replaceFirst(working, match[0]);
      recognized.date = dateOnly(date);
      return { working, date: recognized.date };
    }
  }

  return { working, date: null };
}

function detectRelativeDate(now, working, recognized) {
  const relativeRules = [
    { key: "大后天", days: 3 },
    { key: "后天", days: 2 },
    { key: "明天", days: 1 },
    { key: "今天", days: 0 }
  ];

  for (const rule of relativeRules) {
    if (working.includes(rule.key)) {
      working = replaceFirst(working, rule.key);
      recognized.date = addDays(now, rule.days);
      return { working, date: recognized.date };
    }
  }

  let match = working.match(/下周([一二三四五六日天])/);
  if (match) {
    const date = nextWeekday(now, parseWeekday(match[1]), false);
    working = replaceFirst(working, match[0]);
    recognized.date = date;
    return { working, date };
  }

  match = working.match(/本周([一二三四五六日天])/);
  if (match) {
    const date = nextWeekday(now, parseWeekday(match[1]), true);
    working = replaceFirst(working, match[0]);
    recognized.date = date;
    return { working, date };
  }

  match = working.match(/(?:周|星期)([一二三四五六日天])/);
  if (match) {
    const date = nextWeekday(now, parseWeekday(match[1]), true);
    working = replaceFirst(working, match[0]);
    recognized.date = date;
    return { working, date };
  }

  return { working, date: null };
}

function detectTime(now, working, recognized) {
  const prefixedClock = working.match(/(明早|今早|明晚|今晚|早上|早晨|清晨|上午|中午|下午|晚上|凌晨)\s*(\d{1,2})\s*[:：]\s*(\d{1,2})/);
  if (prefixedClock) {
    const period = prefixedClock[1];
    const hour = applyPeriodToHour(Number(prefixedClock[2]), period);
    const minute = normalizeMinute(prefixedClock[3]);
    working = replaceFirst(working, prefixedClock[0]);
    recognized.period = period;
    recognized.hours = hour;
    recognized.minutes = minute;
    return { working };
  }

  const clock = working.match(/(\d{1,2})\s*[:：]\s*(\d{1,2})/);
  if (clock) {
    const hour = Number(clock[1]);
    const minute = normalizeMinute(clock[2]);
    working = replaceFirst(working, clock[0]);
    recognized.hours = hour;
    recognized.minutes = minute;
    return { working };
  }

  const half = working.match(/(明早|今早|明晚|今晚|早上|早晨|清晨|上午|中午|下午|晚上|凌晨)?\s*(\d{1,2})点半/);
  if (half) {
    const period = half[1] || "";
    const hour = applyPeriodToHour(Number(half[2]), period);
    working = replaceFirst(working, half[0]);
    if (period) recognized.period = period;
    recognized.hours = hour;
    recognized.minutes = 30;
    return { working };
  }

  const minuteClock = working.match(/(明早|今早|明晚|今晚|早上|早晨|清晨|上午|中午|下午|晚上|凌晨)?\s*(\d{1,2})点(\d{1,2})分?/);
  if (minuteClock) {
    const period = minuteClock[1] || "";
    const hour = applyPeriodToHour(Number(minuteClock[2]), period);
    const minute = normalizeMinute(minuteClock[3]);
    working = replaceFirst(working, minuteClock[0]);
    if (period) recognized.period = period;
    recognized.hours = hour;
    recognized.minutes = minute;
    return { working };
  }

  const hourOnly = working.match(/(明早|今早|明晚|今晚|早上|早晨|清晨|上午|中午|下午|晚上|凌晨)?\s*(\d{1,2})点/);
  if (hourOnly) {
    const period = hourOnly[1] || "";
    const hour = applyPeriodToHour(Number(hourOnly[2]), period);
    working = replaceFirst(working, hourOnly[0]);
    if (period) recognized.period = period;
    recognized.hours = hour;
    recognized.minutes = 0;
    return { working };
  }

  const periodOnly = working.match(/(明早|今早|明晚|今晚|早上|早晨|清晨|上午|中午|下午|晚上|凌晨)/);
  if (periodOnly) {
    const period = periodOnly[1];
    working = replaceFirst(working, periodOnly[0]);
    recognized.period = period;
    recognized.hours = defaultHourForPeriod(period);
    recognized.minutes = 0;
  }

  return { working };
}

function applyImplicitDateFromPeriod(now, recognized) {
  if (recognized.date) return;
  const period = recognized.period || "";
  if (period.startsWith("明")) {
    recognized.date = addDays(now, 1);
    return;
  }
  if (period.startsWith("今")) {
    recognized.date = addDays(now, 0);
  }
}

function finalizeDue(now, recognized) {
  const hasTime = Number.isFinite(recognized.hours) && Number.isFinite(recognized.minutes);
  if (!recognized.date && !hasTime) return null;

  applyImplicitDateFromPeriod(now, recognized);

  let baseDate = recognized.date ? dateOnly(recognized.date) : null;
  if (!baseDate && hasTime) {
    const candidate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      recognized.hours,
      recognized.minutes,
      0,
      0
    );
    if (candidate.getTime() < now.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }
    baseDate = dateOnly(candidate);
  }

  const hours = hasTime ? recognized.hours : 9;
  const minutes = hasTime ? recognized.minutes : 0;
  const due = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    hours,
    minutes,
    0,
    0
  );

  recognized.dueAt = due;
  return due;
}

function deriveTitle(rawWorking, fallback) {
  let title = cleanText(rawWorking)
    .replace(/[，,。；;！!？?]/g, " ")
    .replace(/(提醒我|提醒|记得|帮我|请|安排|处理一下|处理|需要|我要|我想|一下)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!title) title = cleanText(fallback);
  if (title.length > 36) title = `${title.slice(0, 36)}...`;
  return title;
}

export function parseSmartInput(text, now = new Date()) {
  const raw = cleanText(text);
  if (!raw) {
    return {
      ok: false,
      message: "请输入一句描述，例如：明天下午3点提醒我准备面试题 #面试 高优先级 每2小时提醒。"
    };
  }

  const recognized = {};
  let working = raw;

  ({ working } = detectTags(raw, working, recognized));
  ({ working } = detectPriority(working, recognized));
  ({ working } = detectRepeat(working, recognized));
  ({ working } = detectExplicitDate(now, working, recognized));
  if (!recognized.date) ({ working } = detectRelativeDate(now, working, recognized));
  ({ working } = detectTime(now, working, recognized));

  const due = finalizeDue(now, recognized);
  const title = deriveTitle(working, raw);

  const result = {
    ok: true,
    raw,
    fields: {
      title,
      dueDate: due ? formatDateInput(due) : "",
      dueTime: due ? formatTimeInput(due.getHours(), due.getMinutes()) : "",
      priority: recognized.priority || "",
      tags: recognized.tags || [],
      repeatEnabled: typeof recognized.repeatEnabled === "boolean" ? recognized.repeatEnabled : null,
      repeatHours: Number.isFinite(recognized.repeatHours) ? recognized.repeatHours : null
    },
    recognized
  };

  return result;
}

export function buildSmartParseMessage(result) {
  if (!result || !result.ok) {
    return result && result.message ? result.message : "暂未识别到可用信息。";
  }

  const parts = [];
  if (result.fields.title) parts.push(`标题建议：${result.fields.title}`);
  if (result.fields.dueDate && result.fields.dueTime) {
    parts.push(`到期时间：${result.fields.dueDate} ${result.fields.dueTime}`);
  } else {
    parts.push("未识别到明确时间，请手动确认日期和时间。");
  }
  if (result.fields.priority) {
    const map = { high: "高", medium: "中", low: "低" };
    parts.push(`优先级：${map[result.fields.priority] || result.fields.priority}`);
  }
  if (result.fields.tags && result.fields.tags.length) {
    parts.push(`标签：${result.fields.tags.join("、")}`);
  }
  if (result.fields.repeatEnabled === false) {
    parts.push("重复提醒：关闭");
  } else if (result.fields.repeatHours) {
    parts.push(`重复提醒：每${result.fields.repeatHours}小时`);
  } else if (result.fields.repeatEnabled === true) {
    parts.push("重复提醒：开启（沿用当前间隔）");
  }
  return parts.join("；");
}

export function getSpeechRecognitionCtor(scope = window) {
  if (!scope) return null;
  return scope.SpeechRecognition || scope.webkitSpeechRecognition || null;
}
