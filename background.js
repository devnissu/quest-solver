/**
 * DISCORD QUEST SOLVER – background.js (MV3 Service Worker)
 * Relays popup commands to the active Discord tab's content script.
 */
'use strict';

/* ── Default settings on first install ── */
chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
        chrome.storage.local.set({
            dqs_settings: {
                enabled:         true,
                solveSpeed:      5,
                heartbeatRate:   20,
                streamDuration:  15,
                boostMult:       2.0,
                questFilter:     'All',
                doStream:        true,
                doWatch:         true,
                doPlay:          true,
                doChat:          true,
                doVoice:         true,
                doReact:         true,
                doInvite:        false,
                doBoost:         false,
                doNitro:         true
            },
            dqs_status: {
                solving:      false,
                questsFound:  0,
                questsDone:   0,
                currentQuest: null,
                progress:     '---'
            }
        });
    }
});

/* ── Find best Discord tab ── */
function findDiscordTab(cb) {
    chrome.tabs.query({}, (tabs) => {
        const discordTab = tabs.find(t =>
            t.url && (
                t.url.includes('discord.com') ||
                t.url.includes('canary.discord.com') ||
                t.url.includes('ptb.discord.com')
            )
        );
        if (discordTab) {
            cb(discordTab);
        } else {
            /* Fallback: try active tab */
            chrome.tabs.query({ active: true, currentWindow: true }, (activeTabs) => {
                cb(activeTabs && activeTabs[0] ? activeTabs[0] : null);
            });
        }
    });
}

/* ── Message relay: popup → content script ── */
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) { sendResponse({ ok: false }); return true; }

    if (msg.type === 'DQS_CMD') {
        findDiscordTab((tab) => {
            if (!tab) {
                sendResponse({ ok: false, reason: 'No Discord tab found – open discord.com/app' });
                return;
            }
            chrome.tabs.sendMessage(tab.id, msg)
                .then(() => sendResponse({ ok: true }))
                .catch((err) => sendResponse({ ok: false, reason: err.message }));
        });
        return true; /* keep channel open */
    }

    /* Status request from content script (just acknowledge) */
    if (msg.type === 'DQS_STATUS') {
        sendResponse({ ok: true });
        return true;
    }

    sendResponse({ ok: true });
    return true;
});
