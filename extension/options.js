import { DEFAULT_BASE_URL, DEFAULT_MODEL, completionsUrl } from "./lib/chat.js";
import { loadSettings, saveSettings } from "./lib/settings.js";

const form = document.querySelector("#settings");
const apiKeyInput = document.querySelector("#apiKey");
const baseUrlInput = document.querySelector("#baseUrl");
const modelInput = document.querySelector("#model");
const status = document.querySelector("#status");
const toggle = document.querySelector("#toggle-key");

function setStatus(text, kind) {
  status.textContent = text;
  status.className = kind || "";
}

async function fill() {
  try {
    const settings = await loadSettings();
    apiKeyInput.value = settings.apiKey;
    baseUrlInput.value = settings.baseUrl || DEFAULT_BASE_URL;
    modelInput.value = settings.model || DEFAULT_MODEL;
  } catch {
    setStatus("无法读取已保存的设置。", "bad");
  }
}

toggle.addEventListener("click", () => {
  const show = apiKeyInput.type === "password";
  apiKeyInput.type = show ? "text" : "password";
  toggle.textContent = show ? "隐藏" : "显示";
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  let apiKey = apiKeyInput.value.trim();
  if (/^bearer\s+/i.test(apiKey)) apiKey = apiKey.replace(/^bearer\s+/i, "").trim();
  if (/\s/.test(apiKey)) {
    setStatus("密钥里不能包含空格。", "bad");
    return;
  }
  const baseUrl = baseUrlInput.value.trim().replace(/\/+$/, "");
  const model = modelInput.value.trim();
  if (!model || /[\r\n]/.test(model)) {
    setStatus("请填写模型名称。", "bad");
    return;
  }
  try {
    completionsUrl(baseUrl);
  } catch (error) {
    setStatus(error.message || "接口地址不正确。", "bad");
    return;
  }
  try {
    await saveSettings({ apiKey, baseUrl, model });
    apiKeyInput.value = apiKey;
    baseUrlInput.value = baseUrl;
    modelInput.value = model;
    setStatus("已保存。", "ok");
  } catch {
    setStatus("保存失败，请重试。", "bad");
  }
});

document.querySelector("#version").textContent = `版本 ${chrome.runtime.getManifest().version}`;
fill();
