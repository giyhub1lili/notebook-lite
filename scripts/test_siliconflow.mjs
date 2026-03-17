#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const DEFAULT_IDENTIFIER = "com.notebook.lite";
const DEFAULT_BASE_URL = "https://api.siliconflow.cn/v1";
const DEFAULT_MODEL = "Qwen/Qwen3.5-4B";

function parseArgs(argv) {
  const out = {
    mode: "parse",
    timeoutMs: 20000,
    prompt: "明天下午把XX做完，优先度设为高。",
    raw: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];

    if (key === "raw") {
      out.raw = true;
      continue;
    }

    if (next == null || next.startsWith("--")) {
      throw new Error(`参数 ${arg} 缺少值`);
    }

    if (key === "mode") out.mode = next;
    if (key === "timeout-ms") out.timeoutMs = Number(next);
    if (key === "prompt") out.prompt = next;
    if (key === "config") out.configPath = next;
    if (key === "base-url") out.baseUrl = next;
    if (key === "api-key") out.apiKey = next;
    if (key === "model") out.model = next;
    i += 1;
  }

  return out;
}

function appConfigDir() {
  const appdata = process.env.APPDATA;
  if (appdata) return path.join(appdata, DEFAULT_IDENTIFIER);
  return process.cwd();
}

function candidateConfigPaths(explicitPath) {
  const items = [];
  if (explicitPath) items.push(path.resolve(explicitPath));
  if (process.env.NOTEBOOK_LLM_CONFIG) items.push(path.resolve(process.env.NOTEBOOK_LLM_CONFIG));
  items.push(path.join(appConfigDir(), "llm.local.json"));
  items.push(path.resolve(process.cwd(), "llm.local.json"));
  return [...new Set(items)];
}

function tryLoadConfig(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const text = fs.readFileSync(filePath, "utf8");
    const data = JSON.parse(text);
    return { filePath, data };
  } catch (err) {
    return { filePath, error: String(err) };
  }
}

function resolveRuntimeConfig(args) {
  let loaded = null;
  for (const p of candidateConfigPaths(args.configPath)) {
    const item = tryLoadConfig(p);
    if (item && item.data) {
      loaded = item;
      break;
    }
  }

  const data = loaded?.data || {};
  return {
    configPath: loaded?.filePath || null,
    baseUrl: String(args.baseUrl || data.siliconflow_base_url || DEFAULT_BASE_URL).trim(),
    apiKey: String(args.apiKey || data.siliconflow_api_key || process.env.SILICONFLOW_API_KEY || "").trim(),
    model: String(args.model || data.siliconflow_model || DEFAULT_MODEL).trim(),
    enabled: Boolean(
      args.apiKey ||
      data.siliconflow_enabled ||
      process.env.SILICONFLOW_API_KEY
    )
  };
}

function chatUrl(baseUrl) {
  const trimmed = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function stripMarkdownFence(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const lines = trimmed.split(/\r?\n/);
  lines.shift();
  if (lines.length && lines[lines.length - 1].trim().startsWith("```")) lines.pop();
  return lines.join("\n").trim();
}

function extractJsonObject(text) {
  const plain = stripMarkdownFence(text);
  const start = plain.indexOf("{");
  const end = plain.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  return plain.slice(start, end + 1);
}

function buildParsePayload(model, prompt) {
  const nowText = new Date().toISOString();
  const system = [
    `你是一个中文桌面待办应用的结构化解析器。当前时间是：${nowText}。`,
    "请把用户输入解析成 JSON，并且只能输出 JSON，不要输出 markdown 或解释。",
    "字段固定为：title, content, due_date, due_time, priority, tags, repeat_enabled, repeat_interval_hours, explanation。",
    "priority 只能是 high、medium、low 或空字符串。",
    "日期格式必须是 YYYY-MM-DD，时间格式必须是 HH:MM。"
  ].join("\n");

  return {
    model,
    temperature: 0.1,
    max_tokens: 220,
    enable_thinking: false,
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt }
    ]
  };
}

function buildPingPayload(model) {
  return {
    model,
    temperature: 0,
    max_tokens: 8,
    enable_thinking: false,
    messages: [
      { role: "system", content: "You are a connectivity test. Reply with OK." },
      { role: "user", content: "OK" }
    ]
  };
}

async function postJson(url, apiKey, payload, timeoutMs) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      elapsedMs: Date.now() - startedAt,
      text
    };
  } finally {
    clearTimeout(timer);
  }
}

function printHeader(title) {
  console.log(`\n=== ${title} ===`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg = resolveRuntimeConfig(args);

  if (!cfg.apiKey) {
    throw new Error("没有拿到 API Key。请通过 --api-key 传入，或先在应用里保存硅基流动设置。");
  }
  if (!cfg.model) {
    throw new Error("没有拿到模型名。请通过 --model 传入，或先在应用里保存硅基流动设置。");
  }

  const url = chatUrl(cfg.baseUrl);
  const payload = args.mode === "ping"
    ? buildPingPayload(cfg.model)
    : buildParsePayload(cfg.model, args.prompt);

  printHeader("配置");
  console.log(`mode       : ${args.mode}`);
  console.log(`url        : ${url}`);
  console.log(`model      : ${cfg.model}`);
  console.log(`timeoutMs  : ${args.timeoutMs}`);
  console.log(`configPath : ${cfg.configPath || "(未找到配置文件，使用命令行/环境变量)"}`);
  console.log(`apiKey     : ${cfg.apiKey.slice(0, 8)}...${cfg.apiKey.slice(-4)}`);

  printHeader("请求体");
  console.log(JSON.stringify(payload, null, 2));

  let result;
  try {
    result = await postJson(url, cfg.apiKey, payload, args.timeoutMs);
  } catch (err) {
    if (err && err.name === "AbortError") {
      console.error("\n请求超时：在限定时间内没有收到硅基流动响应。");
      process.exit(2);
    }
    console.error(`\n请求失败：${String(err)}`);
    process.exit(2);
  }

  printHeader("响应");
  console.log(`status     : ${result.status} ${result.statusText}`);
  console.log(`elapsedMs  : ${result.elapsedMs}`);

  if (!result.ok) {
    console.error(result.text);
    process.exit(3);
  }

  if (args.raw) {
    console.log(result.text);
    return;
  }

  try {
    const json = JSON.parse(result.text);
    const content = json?.choices?.[0]?.message?.content || "";
    const reasoningContent = json?.choices?.[0]?.message?.reasoning_content || "";
    const finishReason = json?.choices?.[0]?.finish_reason || "";
    console.log("assistant  :", content);
    if (finishReason) console.log("finish     :", finishReason);
    if (reasoningContent) console.log("reasoning  :", reasoningContent);
    if (args.mode === "parse") {
      const extracted = extractJsonObject(content);
      if (extracted) {
        console.log("parsed-json :", extracted);
      } else {
        console.log("parsed-json : (未提取到 JSON 对象)");
      }
    }
  } catch (err) {
    console.log(result.text);
    console.error(`\n警告：响应不是 JSON，解析失败：${String(err)}`);
  }
}

main().catch((err) => {
  console.error(`\n执行失败：${String(err)}`);
  process.exit(1);
});
