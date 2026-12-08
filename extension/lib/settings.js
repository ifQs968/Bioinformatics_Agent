import { DEFAULT_BASE_URL, DEFAULT_MODEL, normalizeApiKey } from "./chat.js";

// 设置只放在 chrome.storage.local。不要从仓库或环境变量读取密钥，也不要同步到账号。

export async function loadSettings() {
  const stored = await chrome.storage.local.get(["apiKey", "baseUrl", "model"]);
  const apiKey = normalizeApiKey(typeof stored.apiKey === "string" ? stored.apiKey : "");
  const baseUrl =
    typeof stored.baseUrl === "string" && stored.baseUrl.trim()
      ? stored.baseUrl.trim()
      : DEFAULT_BASE_URL;
  const model =
    typeof stored.model === "string" && stored.model.trim() ? stored.model.trim() : DEFAULT_MODEL;
  return { apiKey, baseUrl, model };
}

export async function saveSettings({ apiKey, baseUrl, model }) {
  await chrome.storage.local.set({ apiKey, baseUrl, model });
}
