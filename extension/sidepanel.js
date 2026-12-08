import {
  SUMMARY_LABEL,
  SUMMARY_PROMPT,
  buildMessages,
  completeWithFallback,
  completionsUrl,
} from "./lib/chat.js";
import { loadSettings } from "./lib/settings.js";

const messagesEl = document.querySelector("#messages");
const pageStatus = document.querySelector("#page-status");
const banner = document.querySelector("#banner");
const summarizeButton = document.querySelector("#summarize");
const sendButton = document.querySelector("#send");
const stopButton = document.querySelector("#stop");
const input = document.querySelector("#input");
const form = document.querySelector("#composer");

const threads = new Map();
const locks = new Set();
const inflight = new Map();
let activeTabId = null;
let entering = false;

function threadFor(tabId) {
  let state = threads.get(tabId);
  if (!state) {
    state = { messages: [] };
    threads.set(tabId, state);
  }
  return state;
}

function showBanner(text) {
  banner.hidden = !text;
  banner.textContent = text || "";
}

function setStatus(text) {
  pageStatus.textContent = text;
}

function nearBottom(container) {
  return container.scrollHeight - container.scrollTop - container.clientHeight < 80;
}

function paint(article, message) {
  const bubble = article.querySelector(".bubble");
  const shown = message.role === "user" && message.display ? message.display : message.content;
  bubble.textContent = shown || (message.pending ? "正在生成…" : "");
  bubble.classList.toggle("pending", Boolean(message.pending) && !shown);
  article.classList.toggle("error", Boolean(message.error));
}

function renderMessage(message) {
  const article = document.createElement("article");
  article.className = `message ${message.role === "user" ? "user" : "assistant"}`;
  const role = document.createElement("div");
  role.className = "role";
  role.textContent = message.role === "user" ? "我" : "助手";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  article.append(role, bubble);
  paint(article, message);
  return article;
}

function renderAll() {
  const messages = activeTabId == null ? [] : threadFor(activeTabId).messages;
  messagesEl.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    const title = document.createElement("p");
    title.className = "empty-title";
    title.textContent = "还没有对话";
    const body = document.createElement("p");
    body.textContent = "可以先总结本页，或直接针对当前网页提问。每个标签页的对话是分开的。";
    empty.append(title, body);
    messagesEl.append(empty);
    return;
  }
  for (const message of messages) messagesEl.append(renderMessage(message));
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function updateStreaming(tabId) {
  if (tabId !== activeTabId) return;
  const message = threadFor(tabId).messages.at(-1);
  const node = messagesEl.querySelector(".message:last-child");
  if (!message || !node) return;
  const stick = nearBottom(messagesEl);
  paint(node, message);
  if (stick) messagesEl.scrollTop = messagesEl.scrollHeight;
}

function syncControls() {
  const busy = locks.has(activeTabId) || inflight.has(activeTabId);
  summarizeButton.disabled = busy;
  sendButton.disabled = busy;
  stopButton.hidden = !inflight.has(activeTabId);
}

async function currentTab() {
  const win = await chrome.windows.getCurrent();
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  return tab || null;
}

function pageAccessError(tab) {
  if (!tab || tab.id == null) return "找不到当前标签页。";
  const url = tab.url || "";
  if (/^https?:\/\//i.test(url)) return "";
  if (!url) return "无法读取当前页面。请刷新网页后再试。";
  return "无法读取此页面。请打开普通的 http 或 https 网页。";
}

function humanReadError(error) {
  const raw = String(error?.message || error || "");
  if (/Cannot access|extensions gallery|chrome:\/\//i.test(raw)) {
    return "浏览器不允许读取此页面。请换一个普通网页。";
  }
  return "无法读取当前页面。请刷新网页后再试。";
}

async function refreshStatus() {
  try {
    const tab = await currentTab();
    activeTabId = tab?.id ?? null;
    const blocked = pageAccessError(tab);
    setStatus(blocked || tab.title || "未命名页面");
  } catch {
    setStatus("无法读取当前标签页。");
  }
  syncControls();
}

async function readPage(tabId) {
  let response;
  try {
    response = await chrome.tabs.sendMessage(tabId, { type: "GET_PAGE_TEXT" });
  } catch (error) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      response = await chrome.tabs.sendMessage(tabId, { type: "GET_PAGE_TEXT" });
    } catch (injectError) {
      throw new Error(humanReadError(injectError || error));
    }
  }
  if (!response?.ok) throw new Error(response?.error || "无法读取当前页面。");
  if (!response.page?.text?.trim()) throw new Error("当前页面没有可提取的正文。");
  return response.page;
}

async function ask(content, options = {}) {
  if (entering) return;
  entering = true;
  showBanner("");
  let tab;
  try {
    tab = await currentTab();
  } catch {
    entering = false;
    showBanner("找不到当前标签页。");
    return;
  }
  if (!tab || tab.id == null) {
    entering = false;
    showBanner("找不到当前标签页。");
    return;
  }
  const tabId = tab.id;
  if (locks.has(tabId)) {
    entering = false;
    return;
  }
  locks.add(tabId);
  entering = false;
  activeTabId = tabId;
  syncControls();
  let controller = null;
  let timer = null;
  try {
    const settings = await loadSettings();
    if (!settings.apiKey) {
      showBanner("请先在设置中填写 API 密钥。");
      return;
    }
    let url;
    try {
      url = completionsUrl(settings.baseUrl);
    } catch (error) {
      showBanner(error.message || "接口地址不正确。");
      return;
    }
    if (!settings.model) {
      showBanner("请先在设置中填写模型名称。");
      return;
    }
    const blocked = pageAccessError(tab);
    if (blocked) {
      showBanner(blocked);
      return;
    }

    setStatus("正在读取页面…");
    let page;
    try {
      page = await readPage(tabId);
    } catch (error) {
      showBanner(error.message || "无法读取当前页面。");
      await refreshStatus();
      return;
    }

    const title = page.title || tab.title || "未命名页面";
    setStatus(page.truncated ? `${title}（已截取前 12000 字）` : title);

    const state = threadFor(tabId);
    const assistant = { role: "assistant", content: "", pending: true };
    state.messages.push(
      { role: "user", content, display: options.display || "" },
      assistant,
    );
    if (activeTabId === tabId) renderAll();

    controller = new AbortController();
    inflight.set(tabId, controller);
    syncControls();
    timer = setTimeout(() => controller.abort("timeout"), 120000);
    const finalText = await completeWithFallback({
      url,
      apiKey: settings.apiKey,
      model: settings.model,
      messages: buildMessages({ page, history: state.messages }),
      signal: controller.signal,
      onDelta(delta) {
        assistant.content += delta;
        if (activeTabId === tabId) updateStreaming(tabId);
      },
    });
    assistant.pending = false;
    if (finalText) assistant.content = finalText;
    if (!assistant.content) {
      assistant.content = "接口没有返回内容。";
      assistant.error = true;
    }
  } catch (error) {
    const assistant = threadFor(tabId).messages.at(-1);
    const timeout = error?.code === "TIMEOUT";
    const aborted = error?.code === "ABORTED";
    if (assistant && assistant.role === "assistant" && assistant.pending) {
      assistant.pending = false;
      if (aborted && !timeout) {
        if (!assistant.content) {
          assistant.content = "已停止生成。";
          assistant.aborted = true;
        }
      } else {
        const message = timeout
          ? "请求超时。请检查网络或稍后再试。"
          : error?.message || "请求失败。";
        if (assistant.content) showBanner(message);
        else {
          assistant.content = message;
          assistant.error = true;
        }
      }
    } else if (!aborted) {
      showBanner(error?.message || "请求失败。");
    }
  } finally {
    if (timer) clearTimeout(timer);
    if (controller && inflight.get(tabId) === controller) inflight.delete(tabId);
    locks.delete(tabId);
    if (activeTabId === tabId) {
      syncControls();
      renderAll();
    }
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (entering || sendButton.disabled) return;
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  ask(text);
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

summarizeButton.addEventListener("click", () => {
  if (entering || summarizeButton.disabled) return;
  ask(SUMMARY_PROMPT, { display: SUMMARY_LABEL });
});

stopButton.addEventListener("click", () => {
  inflight.get(activeTabId)?.abort("stop");
});

document.querySelector("#open-settings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") inflight.get(activeTabId)?.abort("stop");
});

chrome.tabs.onActivated.addListener(async (info) => {
  const win = await chrome.windows.getCurrent();
  if (info.windowId !== win.id) return;
  await refreshStatus();
  renderAll();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.title && !changeInfo.url && changeInfo.status !== "complete") return;
  const tab = await currentTab();
  if (!tab || tab.id !== tabId) return;
  const busy = locks.has(tabId) || inflight.has(tabId);
  if (!busy) await refreshStatus();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  threads.delete(tabId);
  inflight.get(tabId)?.abort("stop");
  inflight.delete(tabId);
  locks.delete(tabId);
  if (activeTabId === tabId) {
    activeTabId = null;
    renderAll();
    refreshStatus();
  }
});

refreshStatus().then(renderAll);
