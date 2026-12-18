function isAllowedListUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === "https://letterboxd.com" &&
      /^\/official\/list\/letterboxds-top-500-films(?:\/detail)?(?:\/page\/\d+)?\/?$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "lb-fetch") return;

  if (!isAllowedListUrl(message.url)) {
    sendResponse({ error: "url" });
    return;
  }

  const tabId = sender.tab?.id;
  const tabUrl = sender.tab?.url || "";
  if (!tabId || !tabUrl.startsWith("https://letterboxd.com/")) {
    sendResponse({ error: "tab" });
    return;
  }

  chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [message.url],
    func: async (target) => {
      const response = await fetch(target, { credentials: "include", redirect: "follow", cache: "no-cache" });
      if (!response.ok) throw new Error(String(response.status));
      return await response.text();
    },
  }).then((results) => {
    sendResponse({ html: results?.[0]?.result || "" });
  }).catch((error) => {
    sendResponse({ error: String(error) });
  });

  return true;
});
