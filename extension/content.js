(() => {
  if (globalThis.__pageAssistantLoaded) return;
  globalThis.__pageAssistantLoaded = true;

  const PAGE_CHAR_LIMIT = 12000;
  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "SVG",
    "CANVAS",
    "IFRAME",
    "NAV",
    "FOOTER",
    "HEADER",
    "ASIDE",
    "BUTTON",
    "INPUT",
    "TEXTAREA",
    "SELECT",
    "OPTION",
  ]);
  const BLOCK_TAGS = new Set([
    "ADDRESS",
    "ARTICLE",
    "ASIDE",
    "BLOCKQUOTE",
    "DD",
    "DIV",
    "DL",
    "DT",
    "FIGCAPTION",
    "FIGURE",
    "FOOTER",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HEADER",
    "HR",
    "LI",
    "MAIN",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "TABLE",
    "TR",
    "UL",
  ]);

  function parentEl(element) {
    if (element.parentElement) return element.parentElement;
    const root = element.getRootNode?.();
    if (root && root.host) return root.host;
    return null;
  }

  function isHidden(element) {
    const style = getComputedStyle(element);
    return style.display === "none" || style.visibility === "hidden";
  }

  function isRejected(element, root, cache) {
    if (element === root) return false;
    if (cache.has(element)) return cache.get(element);
    const role = (element.getAttribute("role") || "").toLowerCase();
    let bad =
      SKIP_TAGS.has(element.tagName) ||
      role === "navigation" ||
      role === "banner" ||
      role === "contentinfo" ||
      role === "complementary";
    if (!bad) bad = isHidden(element);
    if (!bad) {
      const parent = parentEl(element);
      if (parent && parent !== root) bad = isRejected(parent, root, cache);
    }
    cache.set(element, bad);
    return bad;
  }

  function nearestBlock(element, root) {
    let current = element;
    while (current && current !== root) {
      if (BLOCK_TAGS.has(current.tagName)) return current;
      current = parentEl(current);
    }
    return root;
  }

  function normalize(text) {
    return text
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function extractFrom(root) {
    if (!root) return "";
    const cache = new WeakMap();
    const parts = [];
    let size = 0;
    let stopped = false;
    let nodes = 0;
    let lastBlock = null;

    function pushText(text, block) {
      if (!text || stopped) return;
      let piece = text;
      if (size + piece.length > PAGE_CHAR_LIMIT + 1000) {
        piece = piece.slice(0, PAGE_CHAR_LIMIT + 1000 - size);
        stopped = true;
      }
      if (!piece) return;
      if (parts.length) parts.push(block !== lastBlock ? "\n" : " ");
      parts.push(piece);
      lastBlock = block;
      size += piece.length;
    }

    function walk(node) {
      if (stopped || nodes > 20000) return;
      nodes += 1;
      if (node.nodeType === Node.TEXT_NODE) {
        const parent = node.parentElement;
        if (!parent || isRejected(parent, root, cache)) return;
        pushText(node.textContent.replace(/\s+/g, " ").trim(), nearestBlock(parent, root));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node !== root && isRejected(node, root, cache)) return;
        if (node.tagName === "BR") {
          parts.push("\n");
          return;
        }
        if (node.tagName === "IMG") {
          const alt = node.getAttribute("alt");
          if (alt && alt.trim()) pushText(alt.trim(), nearestBlock(node, root));
        }
        if (node.shadowRoot) walk(node.shadowRoot);
      }
      for (const child of node.childNodes) walk(child);
    }

    walk(root);
    return normalize(parts.join(""));
  }

  function extractPage() {
    if (!document.body) {
      return { title: document.title || "", url: location.href, text: "", truncated: false };
    }
    const focused = [
      document.querySelector("article"),
      document.querySelector("main"),
      document.querySelector('[role="main"]'),
    ].filter(Boolean);
    let best = "";
    const seen = new Set();
    for (const element of focused) {
      if (seen.has(element)) continue;
      seen.add(element);
      const text = extractFrom(element);
      if (text.length > best.length) best = text;
    }
    if (best.length < 80) {
      const bodyText = extractFrom(document.body);
      if (bodyText.length > best.length) best = bodyText;
    }
    const truncated = best.length > PAGE_CHAR_LIMIT;
    return {
      title: document.title || "",
      url: location.href,
      text: truncated ? best.slice(0, PAGE_CHAR_LIMIT) : best,
      truncated,
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== "GET_PAGE_TEXT") return undefined;
    try {
      sendResponse({ ok: true, page: extractPage() });
    } catch {
      sendResponse({ ok: false, error: "无法读取当前页面。" });
    }
    return true;
  });
})();
