/**
 * DISCORD QUEST SOLVER – content.js (Isolated World)
 * Bridges chrome.storage ↔ MAIN world injector via window.postMessage.
 *
 * Flow (settings TO injector):
 *   chrome.storage.local → content.js → window.postMessage(DQS_SETTINGS_SYNC) → injector.js
 *
 * Flow (status FROM injector):
 *   injector.js → window.postMessage(DQS_STATUS_UPDATE) → content.js → chrome.storage.local
 *
 * Flow (commands FROM popup):
 *   background.js → content.js → window.postMessage(DQS_CMD) → injector.js
 */
(function () {
    'use strict';

    if (typeof chrome === 'undefined' || !chrome.storage) return;

    /* ── Push stored settings to MAIN world ── */
    function pushSettingsToMainWorld() {
        chrome.storage.local.get('dqs_settings', (result) => {
            if (chrome.runtime.lastError) return;
            if (result && result.dqs_settings) {
                window.postMessage({
                    type:     'DQS_SETTINGS_SYNC',
                    settings: result.dqs_settings
                }, '*');
            }
        });
    }

    /* ── Write status update to storage (for popup polling) ── */
    function writeStatus(statusPatch) {
        chrome.storage.local.get('dqs_status', (r) => {
            const current = (r && r.dqs_status) ? r.dqs_status : {};
            const merged  = Object.assign({}, current, statusPatch);
            chrome.storage.local.set({ dqs_status: merged });
        });
    }

    /* ── Listen for messages from MAIN world injector ── */
    window.addEventListener('message', function (e) {
        if (e.source !== window || !e.data) return;
        const msg = e.data;

        /* Music player storage bridge (MAIN world -> chrome.storage.local) */
        if (msg.type === 'DQS_M' && window.DQSMusic && /^(load|saveItems|setCur|putFile|getFile|delFile)$/.test(msg.op || '')) {
            Promise.resolve()
                .then(() => window.DQSMusic.chromeStore[msg.op].apply(null, msg.args || []))
                .then((res) => window.postMessage({ type: 'DQS_M_RES', rid: msg.rid, res: res }, '*'))
                .catch(() => window.postMessage({ type: 'DQS_M_RES', rid: msg.rid, res: null }, '*'));
            return;
        }

        /* Injector requests settings on load */
        if (msg.type === 'DQS_REQUEST_SETTINGS') {
            pushSettingsToMainWorld();
            return;
        }

        /* Injector saves updated settings */
        if (msg.type === 'DQS_SAVE' && msg.settings) {
            chrome.storage.local.set({ dqs_settings: msg.settings }, () => {
                if (chrome.runtime.lastError) {
                    console.warn('[DQS content] Storage save error:', chrome.runtime.lastError.message);
                }
            });
        }

        /* Injector reports status update */
        if (msg.type === 'DQS_STATUS_UPDATE' && msg.status) {
            writeStatus(msg.status);
        }

        /* Injector reports a log line */
        if (msg.type === 'DQS_LOG') {
            writeStatus({ lastLog: { msg: msg.msg, cls: msg.cls, ts: Date.now() } });
        }
    }, false);

    /* ── Music list changed (e.g. from the popup) ── */
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && (changes.dqs_mq || changes.dqs_mq_cur)) window.postMessage({ type: 'DQS_M_CHANGED' }, '*');
    });

    /* ── React to storage changes (settings changed from popup) ── */
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes.dqs_settings) return;
        const newSettings = changes.dqs_settings.newValue;
        if (newSettings) {
            window.postMessage({ type: 'DQS_SETTINGS_SYNC', settings: newSettings }, '*');
        }
    });

    /* ── Relay commands from popup (via background) ── */
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg) return;

        if (msg.type === 'DQS_CMD') {
            /* Forward to MAIN world injector */
            window.postMessage({ type: 'DQS_CMD', action: msg.action, settings: msg.settings }, '*');
            sendResponse({ ok: true });
        }

        return true;
    });

    /* Push initial settings immediately */
    pushSettingsToMainWorld();

})();
