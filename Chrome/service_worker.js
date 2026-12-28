/**
 * Title-Link Copy - Background Service Worker (MV3 Version)
 * Uses activeTab + clipboardWrite & unified popup handoff
 * © John Navas 2026, All Rights Reserved
 */

importScripts('utils.js');

async function handleAction(tab, command, info = null, fromPopup = false) {
  const options = await getOptions();
  let items = { title: tab.title, url: tab.url, selectedText: null };

  if (info && info.linkUrl) {
    items.url = info.linkUrl;
    let domLinkText = null;

    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const hoverChain = document.querySelectorAll(':hover');
          const target = hoverChain.length > 0 ? hoverChain[hoverChain.length - 1] : document.activeElement;
          if (!target) return null;

          const anchor = target.closest('a');
          if (!anchor) return null;

          if (anchor.innerText && anchor.innerText.trim()) return anchor.innerText.trim();

          const img = anchor.querySelector('img');
          if (img && img.alt) return img.alt.trim();

          return null;
        }
      });

      if (results && results[0] && results[0].result) {
        domLinkText = results[0].result;
      }
    } catch (e) {
      console.warn("Could not read DOM for link text (likely a protected page).", e);
    }

    items.title = domLinkText || info.selectionText || "[cannot access title, retry might work]";
  }

  if (options.includeSelectedText) {
    try {
      const selection = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => window.getSelection().toString()
      });
      if (selection && selection[0] && typeof selection[0].result === 'string') {
        const trimmed = selection[0].result.trim();
        if (trimmed && (!(info && info.linkUrl) || trimmed !== items.title)) {
          items.selectedText = trimmed;
        }
      }
    } catch (e) {
      console.warn("Could not read selection (likely a protected browser page).");
    }
  }

  if (command === 'title-only') {
    items.url = null;
    await executeCopy(tab.id, formatCopyText(items, options), fromPopup);
    return;
  }

  if (command === 'url-only') {
    items.title = null;
    await executeCopy(tab.id, formatCopyText(items, options), fromPopup);
    return;
  }

  if (command === 'hyperlink') {
    let title = items.title || tab.title;
    if (options.useApTitleCase) title = apStyleTitleCase(title);

    const escapedUrl = escapeHtml(items.url);
    const escapedTitle = escapeHtml(title);
    let htmlContent = `<a href="${escapedUrl}">${escapedTitle}</a>`;
    let plainText = `${title}\n${items.url}`;

    if (items.selectedText && options.includeSelectedText) {
      const escapedSelection = escapeHtml(items.selectedText).replace(/\r?\n|\r/g, '<br>');
      if (options.placeAboveHyperlink) {
        htmlContent = `${escapedSelection}<br>${htmlContent}`;
        plainText = `${items.selectedText}\n${plainText}`;
      } else {
        htmlContent = `${htmlContent}<br>${escapedSelection}`;
        plainText = `${plainText}\n${items.selectedText}`;
      }
    }

    if (options.appendBlankLine) {
      plainText += '\n ';
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: async (h, p, waitFocus) => {
          if (waitFocus && !document.hasFocus()) {
            const end = Date.now() + 200;
            while (!document.hasFocus() && Date.now() < end) {
              await new Promise(r => setTimeout(r, 10));
            }
          }

          function fallback() {
            const root = document.body || document.documentElement;
            if (!root) return;
            const onCopy = (e) => {
              e.clipboardData.setData('text/html', h);
              e.clipboardData.setData('text/plain', p);
              e.preventDefault();
            };
            document.addEventListener('copy', onCopy, true);
            const textArea = document.createElement('textarea');
            textArea.value = p;
            textArea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
            root.appendChild(textArea);
            textArea.focus({ preventScroll: true });
            textArea.select();
            document.execCommand('copy');
            textArea.remove();
            document.removeEventListener('copy', onCopy, true);
          }

          if (typeof ClipboardItem !== "undefined" && navigator.clipboard && navigator.clipboard.write) {
            try {
              const item = new ClipboardItem({
                "text/html": new Blob([h], { type: "text/html" }),
                "text/plain": new Blob([p], { type: "text/plain" })
              });
              await navigator.clipboard.write([item]);
            } catch {
              fallback();
            }
          } else {
            fallback();
          }
        },
        args: [htmlContent, plainText, fromPopup]
      });
    } catch (e) {
      console.warn("Clipboard injection denied on this page (likely a restricted URL).");
    }
    return;
  }

  await executeCopy(tab.id, formatCopyText(items, options), fromPopup);
}

async function executeCopy(tabId, text, waitFocus = false) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tabId },
      func: async (t, shouldWait) => {
        if (shouldWait && !document.hasFocus()) {
          const end = Date.now() + 200;
          while (!document.hasFocus() && Date.now() < end) {
            await new Promise(r => setTimeout(r, 10));
          }
        }

        function fallback(str) {
          const root = document.body || document.documentElement;
          if (!root) return;
          const textArea = document.createElement('textarea');
          textArea.value = str;
          textArea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
          root.appendChild(textArea);
          textArea.focus({ preventScroll: true });
          textArea.select();
          document.execCommand('copy');
          textArea.remove();
        }

        if (navigator.clipboard && window.isSecureContext) {
          try {
            await navigator.clipboard.writeText(t);
          } catch {
            fallback(t);
          }
        } else {
          fallback(t);
        }
      },
      args: [text, waitFocus]
    });
  } catch (err) {
    console.warn("Clipboard injection denied on this page (likely a restricted URL).");
  }
}

async function initializeContextMenus() {
  await new Promise(resolve => chrome.contextMenus.removeAll(resolve));

  const options = await getOptions();

  if (options.showContextMenu !== false) {
    const createMenu = (props) => {
      chrome.contextMenus.create(props, () => {
        if (chrome.runtime.lastError) { }
      });
    };

    createMenu({ id: "ttlc-main-menu", title: "Title-Link Copy", contexts: ["page", "selection", "link"] });
    createMenu({ id: "ttlc-action-title-url", parentId: "ttlc-main-menu", title: "📝 Title + Link", contexts: ["page", "selection", "link"] });
    createMenu({ id: "ttlc-action-title-only", parentId: "ttlc-main-menu", title: "📋 Title only", contexts: ["page", "selection", "link"] });
    createMenu({ id: "ttlc-action-url-only", parentId: "ttlc-main-menu", title: "🔗 Link only", contexts: ["page", "selection", "link"] });
    createMenu({ id: "ttlc-action-hyperlink", parentId: "ttlc-main-menu", title: "🌐 Hyperlink", contexts: ["page", "selection", "link"] });
    createMenu({ id: "ttlc-separator", type: "separator", parentId: "ttlc-main-menu", contexts: ["page", "selection", "link"] });
    createMenu({ id: "ttlc-options", parentId: "ttlc-main-menu", title: "⚙️ Options...", contexts: ["all"] });
  }
}

function configurePlatformPopup() {
  chrome.runtime.getPlatformInfo((info) => {
    if (info && info.os === 'android') {
      chrome.action.setPopup({ popup: 'popup.html' });
    }
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'ttlc-options') { chrome.runtime.openOptionsPage(); return; }
  let command;
  switch (info.menuItemId) {
    case 'ttlc-action-title-url': command = 'title-url'; break;
    case 'ttlc-action-title-only': command = 'title-only'; break;
    case 'ttlc-action-url-only': command = 'url-only'; break;
    case 'ttlc-action-hyperlink': command = 'hyperlink'; break;
    default: return;
  }
  handleAction(tab, command, info);
});

chrome.commands.onCommand.addListener(async (command) => {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab) return;
  let internalCommand;
  switch (command) {
    case 'copy-title-link': internalCommand = 'title-url'; break;
    case 'copy-title-only': internalCommand = 'title-only'; break;
    case 'copy-link-only': internalCommand = 'url-only'; break;
    case 'copy-hyperlink': internalCommand = 'hyperlink'; break;
    default: return;
  }
  handleAction(tab, internalCommand);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'trigger-action' && message.command) {
    const tabPromise = message.tabId
      ? chrome.tabs.get(message.tabId).catch(() => null)
      : chrome.tabs.query({ active: true, currentWindow: true }).then(t => t[0]);

    sendResponse({ queued: true });
    tabPromise.then(tab => {
      if (tab) handleAction(tab, message.command, null, true);
    });
    return false;
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install' || details.reason === 'update') {
    chrome.tabs.create({ url: 'options.html' });
  }
  initializeContextMenus();
  configurePlatformPopup();
});

chrome.runtime.onStartup.addListener(() => {
  initializeContextMenus();
  configurePlatformPopup();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.showContextMenu) {
    initializeContextMenus();
  }
});

configurePlatformPopup();