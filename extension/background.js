async function configureSidePanel() {
  await chrome.sidePanel.setOptions({ path: "sidepanel.html", enabled: true });
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
}

configureSidePanel().catch((error) => {
  console.error("页面助手未能初始化侧边栏", error);
});

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel().catch(() => {});
});
