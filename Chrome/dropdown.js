/*
    dropdown.js - Title-Link Copy Dropdown Logic
    Delegates scriptable tabs to service_worker.js; falls back to popup copy on restricted pages.
    © 2026 John Navas, All Rights Reserved
*/

const ext = typeof chrome !== 'undefined' ? chrome : globalThis.browser;

document.addEventListener('DOMContentLoaded', () => {
    let busy = false;

    async function canInject(tab) {
        if (!tab || !tab.id || !/^(https?|file):\/\//i.test(tab.url || '')) return false;
        try {
            const res = await ext.scripting.executeScript({
                target: { tabId: tab.id },
                func: () => Boolean(document.body || document.documentElement)
            });
            return Boolean(res && res[0] && res[0].result);
        } catch {
            return false;
        }
    }

    async function performAction(type) {
        if (busy) return;
        busy = true;

        let shouldCloseNormally = true;
        try {
            const tabs = await ext.tabs.query({ active: true, currentWindow: true }).catch(() => []);
            const tab = tabs[0];
            if (!tab) {
                window.close();
                return;
            }

            if (await canInject(tab)) {
                const ack = await ext.runtime.sendMessage({
                    type: 'trigger-action',
                    command: type,
                    tabId: tab.id
                }).catch(() => null);

                if (ack && ack.queued) {
                    window.close();
                    return;
                }
            }

            // Fallback for restricted pages (chrome://, edge://, Web Store, PDFs) or failed handoff
            const options = await getOptions();
            let items = { title: tab.title, url: tab.url, selectedText: '' };

            switch (type) {
                case 'title-url':
                    await copyToClipboard(formatCopyText(items, options));
                    break;
                case 'title-only':
                    items.url = null;
                    await copyToClipboard(formatCopyText(items, options));
                    break;
                case 'url-only':
                    items.title = null;
                    await copyToClipboard(formatCopyText(items, options));
                    break;
                case 'hyperlink': {
                    let title = items.title || tab.title;
                    if (options.useApTitleCase) title = apStyleTitleCase(title);
                    const html = `<a href="${escapeHtml(items.url)}">${escapeHtml(title)}</a>`;
                    let plain = `${title}\n${items.url}`;
                    if (options.appendBlankLine) plain += '\n ';
                    await copyAsHyperlink(html, plain);
                    break;
                }
            }

            shouldCloseNormally = false;
            setTimeout(() => window.close(), 50);
        } finally {
            if (shouldCloseNormally) {
                busy = false;
            }
        }
    }

    document.getElementById('mTitleLink').addEventListener('click', () => performAction('title-url'));
    document.getElementById('mTitleOnly').addEventListener('click', () => performAction('title-only'));
    document.getElementById('mLinkOnly').addEventListener('click', () => performAction('url-only'));
    document.getElementById('mHyperlink').addEventListener('click', () => performAction('hyperlink'));

    document.getElementById('mOptions').addEventListener('click', () => {
        if (busy) return;
        busy = true;
        if (ext.runtime.openOptionsPage) ext.runtime.openOptionsPage();
        window.close();
    });
});