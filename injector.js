/**
 * DISCORD QUEST SOLVER – injector.js (MAIN World)
 * v3: webpack QuestsStore engine, Electron UA spoof, correct heartbeat format, video-progress support.
 *     UI overlay updated with clean text-only branding.
 */
(function () {
    'use strict';

    /* ─────────────────────────────────────────────────────────────────────
       SPOOF USER-AGENT AS DISCORD ELECTRON DESKTOP
    ───────────────────────────────────────────────────────────────────── */
    (function spoofUA() {
        const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Discord/1.0.9013 Chrome/120.0.6099.282 Electron/28.2.10 Safari/537.36';
        try {
            Object.defineProperty(navigator, 'userAgent', { get: () => ua, configurable: true });
            Object.defineProperty(navigator, 'platform',  { get: () => 'Win32', configurable: true });
        } catch (_) {}
    })();

    /* ─────────────────────────────────────────────────────────────────────
       CONFIG & STATE
    ───────────────────────────────────────────────────────────────────── */
    const NS = 'DQS';

    let _settings = {
        enabled:        true,
        solveSpeed:     5,
        heartbeatRate:  20,
        streamDuration: 15,
        boostMult:      2.0,
        questFilter:    'All',
        doStream: true, doWatch: true, doPlay: true,
        doChat:   true, doVoice: true, doReact: true,
        doInvite: false, doBoost: false, doNitro: true
    };

    let _solving        = false;
    let _stopRequested  = false;
    let _captchaPaused  = false;

    /* ─────────────────────────────────────────────────────────────────────
       CAPTCHA ERROR
    ───────────────────────────────────────────────────────────────────── */
    class CaptchaError extends Error {
        constructor(sitekey, service) {
            super('Captcha required');
            this.name    = 'CaptchaError';
            this.sitekey = sitekey;
            this.service = service || 'hcaptcha';
        }
    }

    /* ─────────────────────────────────────────────────────────────────────
       UTILITIES
    ───────────────────────────────────────────────────────────────────── */
    function sleep(ms) { return new Promise(r => setTimeout(r, Math.max(0, ms))); }

    function jitter(base, pct = 0.25) {
        return base + (Math.random() * 2 - 1) * base * pct;
    }

    /* ─────────────────────────────────────────────────────────────────────
       MESSAGING HELPERS
    ───────────────────────────────────────────────────────────────────── */
    function postStatus(patch) {
        window.postMessage({ type: 'DQS_STATUS_UPDATE', status: patch }, '*');
        if (window.__dqs_updateUI) window.__dqs_updateUI(patch);
    }

    function postLog(msg, cls = '') {
        window.postMessage({ type: 'DQS_LOG', msg, cls }, '*');
        console.log(`[${NS}]`, msg);
        if (window.__dqs_log) window.__dqs_log(msg, cls);
    }

    /* ─────────────────────────────────────────────────────────────────────
       CAPTCHA HANDLING
    ───────────────────────────────────────────────────────────────────── */
    function showCaptchaAlert() {
        const old = document.getElementById('dqs-captcha-alert');
        if (old) old.remove();

        const alert = document.createElement('div');
        alert.id = 'dqs-captcha-alert';
        alert.style.cssText = `
            position: fixed; z-index: 2147483648;
            top: 0; left: 0; right: 0;
            background: linear-gradient(135deg, #1a0000, #2a0a00);
            border-bottom: 2px solid #ff4444;
            color: #fff; font-family: 'Consolas','Courier New',monospace;
            font-size: 13px; padding: 12px 16px;
            display: flex; align-items: center; gap: 12px;
            box-shadow: 0 4px 20px rgba(255,68,68,.4);
        `;
        alert.innerHTML = `
            <span style="font-size:22px;">🛡️</span>
            <div style="flex:1;">
                <div style="font-weight:900;letter-spacing:1px;color:#ff6666;">
                    CAPTCHA DETECTED – Solver Paused
                </div>
                <div style="font-size:11px;color:#ccc;margin-top:3px;">
                    Discord wants to verify you're human. Complete the captcha on the page,
                    then click <strong style="color:#ffaa00;">RESUME</strong>.
                </div>
            </div>
            <button id="dqs-captcha-resume" style="
                background:rgba(255,170,0,.15);color:#ffaa00;
                border:1px solid rgba(255,170,0,.5);border-radius:6px;
                font:700 11px 'Consolas',monospace;padding:6px 14px;
                cursor:pointer;letter-spacing:1px;white-space:nowrap;
            ">RESUME</button>
            <button id="dqs-captcha-dismiss" style="
                background:none;color:#666;border:none;font-size:18px;
                cursor:pointer;padding:0 4px;line-height:1;
            ">✕</button>
        `;
        document.body.appendChild(alert);

        document.getElementById('dqs-captcha-resume').addEventListener('click', () => {
            _captchaPaused = false;
            alert.remove();
            postLog('Captcha dismissed – resuming…', 'log-info');
        });
        document.getElementById('dqs-captcha-dismiss').addEventListener('click', () => alert.remove());
    }

    async function handleCaptcha(err) {
        _captchaPaused = true;
        postLog(`⚠️ CAPTCHA detected (${err.service}). Solve it on the page then click RESUME.`, 'log-warn');
        postStatus({ solving: false });
        showCaptchaAlert();

        for (let i = 0; i < 180 && _captchaPaused && !_stopRequested; i++) {
            await sleep(1000);
        }

        if (_stopRequested) return false;
        if (_captchaPaused) {
            _captchaPaused = false;
            const old = document.getElementById('dqs-captcha-alert');
            if (old) old.remove();
            postLog('Captcha wait timed out – trying to continue…', 'log-warn');
        }

        postStatus({ solving: true });
        await sleep(jitter(3000));
        return true;
    }

    /* ─────────────────────────────────────────────────────────────────────
       WEBPACK HELPERS
    ───────────────────────────────────────────────────────────────────── */
    function waitForWebpack(callback) {
        const maxAttempts = 100;
        let attempts = 0;

        const check = () => {
            if (attempts >= maxAttempts) {
                postLog('❌ Webpack not found – make sure Discord has finished loading.', 'log-err');
                postStatus({ solving: false });
                _solving = false;
                return;
            }

            if (typeof window.webpackChunkdiscord_app === 'undefined') {
                attempts++;
                setTimeout(check, 100);
                return;
            }

            try {
                const originalJQuery = window.$;
                delete window.$;

                const webpackRequire = window.webpackChunkdiscord_app.push([[Symbol()], {}, (r) => r]);
                window.webpackChunkdiscord_app.pop();

                if (originalJQuery) window.$ = originalJQuery;

                if (!webpackRequire || !webpackRequire.c || Object.keys(webpackRequire.c).length < 10) {
                    attempts++;
                    setTimeout(check, 100);
                    return;
                }

                callback(webpackRequire);
            } catch (_) {
                attempts++;
                setTimeout(check, 100);
            }
        };

        check();
    }

    function findModule(webpackRequire, filter) {
        for (const module of Object.values(webpackRequire.c)) {
            if (module && module.exports) {
                const exp = module.exports;
                if (exp.A   && filter(exp.A))   return exp.A;
                if (exp.Ay  && filter(exp.Ay))  return exp.Ay;
                if (exp.ZP  && filter(exp.ZP))  return exp.ZP;
                if (filter(exp))                return exp;
            }
        }
        return null;
    }

    function loadStores(webpackRequire) {
        try {
            const QuestsStore = findModule(webpackRequire, m => m.__proto__ && typeof m.__proto__.getQuest === 'function');
            if (!QuestsStore) { postLog('❌ QuestsStore not found – try refreshing Discord.', 'log-err'); return null; }

            const ChannelStore = findModule(webpackRequire, m => m.__proto__ && typeof m.__proto__.getAllThreadsForParent === 'function');
            const GuildChannelStore = findModule(webpackRequire, m => typeof m.getSFWDefaultChannel === 'function');

            const apiMod = findModule(webpackRequire, m => (m.Bo && typeof m.Bo.post === 'function') || (m.tn && typeof m.tn.post === 'function'));
            if (!apiMod) { postLog('❌ Internal API module not found – try refreshing Discord.', 'log-err'); return null; }

            const api = apiMod.Bo || apiMod.tn || apiMod;

            return { QuestsStore, ChannelStore, GuildChannelStore, api };
        } catch (err) {
            postLog(`❌ loadStores error: ${err.message}`, 'log-err');
            return null;
        }
    }

    /* ─────────────────────────────────────────────────────────────────────
       QUEST READING FROM STORE
    ───────────────────────────────────────────────────────────────────── */
    const SUPPORTED_TASK_TYPES = [
        'WATCH_VIDEO',
        'WATCH_VIDEO_ON_MOBILE',
        'PLAY_ON_DESKTOP',
        'STREAM_ON_DESKTOP',
        'PLAY_ACTIVITY',
    ];

    function getActiveQuests(QuestsStore) {
        try {
            return [...QuestsStore.quests.values()].filter(quest => {
                const isExpired   = new Date(quest.config.expiresAt).getTime() <= Date.now();
                const isCompleted = !!quest.userStatus?.completedAt;
                const isEnrolled  = !!quest.userStatus?.enrolledAt;
                const taskConfig  = quest.config.taskConfig ?? quest.config.taskConfigV2;
                if (!taskConfig || !taskConfig.tasks) return false;
                const hasSupportedTask = SUPPORTED_TASK_TYPES.some(type => taskConfig.tasks[type] != null);
                return isEnrolled && !isCompleted && !isExpired && hasSupportedTask;
            });
        } catch (err) {
            postLog(`Quest filter error: ${err.message}`, 'log-warn');
            return [];
        }
    }

    function initQuestState(quest) {
        const taskConfig  = quest.config.taskConfig ?? quest.config.taskConfigV2;
        const taskType    = SUPPORTED_TASK_TYPES.find(t => taskConfig.tasks[t] != null);
        const taskData    = taskConfig.tasks[taskType] || {};
        const secondsNeeded = taskData.target ?? taskData.targetSeconds ?? 0;
        const currentProgress = quest.userStatus?.progress?.[taskType]?.value
                             ?? quest.userStatus?.streamProgressSeconds
                             ?? 0;
        const questName = quest.config?.messages?.questName
                       || quest.config?.displayName
                       || quest.config?.name
                       || quest.id;

        return {
            quest,
            taskType,
            secondsNeeded,
            currentProgress,
            completed: currentProgress >= secondsNeeded,
            questName,
        };
    }

    /* ─────────────────────────────────────────────────────────────────────
       QUEST SOLVING – VIDEO PROGRESS
    ───────────────────────────────────────────────────────────────────── */
    async function processVideoStep(state, api) {
        const { quest, secondsNeeded } = state;
        const nextTime = Math.min(secondsNeeded, state.currentProgress + 1 + Math.random() * 0.5);

        try {
            const res = await api.post({
                url:  `/quests/${quest.id}/video-progress`,
                body: { timestamp: nextTime },
            });
            state.currentProgress = nextTime;

            const pct = secondsNeeded > 0 ? Math.min(100, Math.round((nextTime / secondsNeeded) * 100)) : 0;
            postStatus({ progress: `${pct}%` });
            postLog(`Video progress: ${Math.floor(nextTime)}/${secondsNeeded}s (${pct}%)`, '');

            if (res?.body?.completed_at !== null && res?.body?.completed_at !== undefined || state.currentProgress >= secondsNeeded) {
                try { await api.post({ url: `/quests/${quest.id}/video-progress`, body: { timestamp: secondsNeeded } }); } catch (_) {}
                state.completed = true;
                postStatus({ progress: '100%' });
                postLog(`✅ Video quest "${state.questName}" complete! Claim reward in Discord.`, 'log-ok');
            }
        } catch (err) {
            postLog(`Video progress error: ${err.message}`, 'log-warn');
        }
    }

    /* ─────────────────────────────────────────────────────────────────────
       QUEST SOLVING – HEARTBEAT
    ───────────────────────────────────────────────────────────────────── */
    async function processHeartbeatStep(state, stores) {
        const { api, ChannelStore, GuildChannelStore } = stores;
        const { quest, taskType, secondsNeeded } = state;

        let channelId = ChannelStore?.getSortedPrivateChannels?.()[0]?.id;
        if (!channelId && GuildChannelStore) {
            try {
                const guilds = Object.values(GuildChannelStore.getAllGuilds?.() || {});
                const withVoice = guilds.find(g => g?.VOCAL?.length > 0);
                if (withVoice) channelId = withVoice.VOCAL[0].channel.id;
            } catch (_) {}
        }
        const streamKey = channelId ? `call:${channelId}:1` : `call:${quest.id}:1`;

        try {
            const response = await api.post({
                url:  `/quests/${quest.id}/heartbeat`,
                body: { stream_key: streamKey, terminal: false },
            });

            const serverProgress = response?.body?.progress?.[taskType]?.value ?? state.currentProgress;
            state.currentProgress = serverProgress;

            const pct = secondsNeeded > 0 ? Math.min(100, Math.round((serverProgress / secondsNeeded) * 100)) : 0;
            postStatus({ progress: `${pct}%` });
            postLog(`Heartbeat: ${Math.floor(serverProgress)}/${secondsNeeded}s (${pct}%)`, '');

            if (state.currentProgress >= secondsNeeded) {
                try {
                    await api.post({
                        url:  `/quests/${quest.id}/heartbeat`,
                        body: { stream_key: streamKey, terminal: true },
                    });
                } catch (_) {}
                state.completed = true;
                postStatus({ progress: '100%' });
                postLog(`✅ Quest "${state.questName}" complete! Claim reward in Discord.`, 'log-ok');
            }
        } catch (err) {
            postLog(`Heartbeat error: ${err.message}`, 'log-warn');
        }
    }

    /* ─────────────────────────────────────────────────────────────────────
       MAIN SOLVE LOOP
    ───────────────────────────────────────────────────────────────────── */
    function solveAllQuests() {
        postLog('─── Quest Solver Starting ───', 'log-info');
        postStatus({ solving: true, questsFound: 0, questsDone: 0, currentQuest: null, progress: '---' });

        waitForWebpack(async (webpackRequire) => {
            try {
                await _solveWithWebpack(webpackRequire);
            } catch (err) {
                if (err instanceof CaptchaError) {
                    const resumed = await handleCaptcha(err);
                    if (resumed && !_stopRequested) {
                        waitForWebpack(async (wr2) => {
                            try { await _solveWithWebpack(wr2); }
                            catch (e2) { postLog(`❌ Error after captcha: ${e2.message}`, 'log-err'); }
                            postStatus({ solving: false }); _solving = false;
                        });
                    } else {
                        postStatus({ solving: false }); _solving = false;
                    }
                } else {
                    postLog(`❌ Solver error: ${err.message}`, 'log-err');
                    postStatus({ solving: false }); _solving = false;
                }
            }
        });
    }

    async function _solveWithWebpack(webpackRequire) {
        const stores = loadStores(webpackRequire);
        if (!stores) {
            postLog('❌ Could not load Discord stores. Try refreshing the page.', 'log-err');
            postStatus({ solving: false }); _solving = false; return;
        }
        postLog('Discord internals loaded ✓', 'log-ok');

        const activeQuests = getActiveQuests(stores.QuestsStore);
        if (activeQuests.length === 0) {
            postLog('No enrolled uncompleted quests found.', 'log-warn');
            postLog('💡 Make sure you are enrolled in a quest: open Discord → Gift icon → Quests → Accept quest.', 'log-info');
            postStatus({ solving: false, questsFound: 0, questsDone: 0, currentQuest: 'None', progress: '---' });
            _solving = false; return;
        }

        const questStates = activeQuests.map(initQuestState);
        postLog(`Found ${questStates.length} active quest(s)`, '');
        postStatus({ questsFound: questStates.length, questsDone: 0 });

        let doneCount = 0;

        for (const state of questStates) {
            if (_stopRequested) break;
            if (state.completed) { doneCount++; continue; }

            const isVideo = state.taskType === 'WATCH_VIDEO' || state.taskType === 'WATCH_VIDEO_ON_MOBILE';

            postLog(`─── Solving: "${state.questName}" [${state.taskType}] ───`, 'log-info');
            postStatus({ currentQuest: state.questName, progress: '0%' });

            while (!state.completed && !_stopRequested) {
                if (isVideo) {
                    await processVideoStep(state, stores.api);
                    if (!state.completed) await sleep(jitter(1000));
                } else {
                    await processHeartbeatStep(state, stores);
                    if (!state.completed) {
                        const speedMult   = Math.max(1, _settings.solveSpeed || 5);
                        const intervalMs  = Math.max(2000, (20000) / speedMult);
                        await sleep(jitter(intervalMs));
                    }
                }
            }

            if (state.completed) {
                doneCount++;
                postStatus({ questsDone: doneCount });
            }

            if (!_stopRequested && questStates.indexOf(state) < questStates.length - 1) {
                postLog('Pausing before next quest…', '');
                await sleep(jitter(3000));
            }
        }

        if (_stopRequested) {
            postLog('⏹ Solver stopped by user.', 'log-warn');
        } else {
            postLog(`─── Done! ${doneCount}/${questStates.length} quest(s) completed ───`, 'log-ok');
            postLog('ℹ️ Open Discord Quests tab to manually claim your rewards.', 'log-info');
        }

        postStatus({
            solving: false, questsDone: doneCount, questsFound: questStates.length,
            currentQuest: null,
            progress: doneCount === questStates.length ? '100%' : `${doneCount}/${questStates.length}`,
        });
        _solving = false;
    }

    /* ─────────────────────────────────────────────────────────────────────
       SETTINGS SYNC & COMMAND LISTENER
    ───────────────────────────────────────────────────────────────────── */
    window.addEventListener('message', function (e) {
        if (e.source !== window || !e.data) return;
        const msg = e.data;
        if (msg.type === 'DQS_SETTINGS_SYNC' && msg.settings) { Object.assign(_settings, msg.settings); if (window.__dqs_music_load) window.__dqs_music_load(_settings.musicUrl || ''); }
        if (msg.type === 'DQS_CMD') {
            if (msg.action === 'START') {
                if (_solving) { postLog('Already solving!', 'log-warn'); return; }
                if (msg.settings) Object.assign(_settings, msg.settings);
                _solving = true; _stopRequested = false;
                solveAllQuests();
            } else if (msg.action === 'STOP') {
                _stopRequested = true; _solving = false;
                postLog('Stop requested…', 'log-warn');
                postStatus({ solving: false });
            }
        }
    }, false);

    /* ─────────────────────────────────────────────────────────────────────
       FLOATING UI
    ───────────────────────────────────────────────────────────────────── */
    const FLOAT_CSS = `
        @keyframes dqs-slide-in { from { transform:translateY(-100%); opacity:0; } to { transform:translateY(0); opacity:1; } }
        @keyframes dqs-pulse { 0%,100%{box-shadow:0 0 14px rgba(91,140,255,.55),0 0 28px rgba(91,140,255,.2);} 50%{box-shadow:0 0 28px rgba(91,140,255,1),0 0 54px rgba(91,140,255,.5);} }
        @keyframes dqs-shimmer { 0%{background-position:100% 0;} 100%{background-position:-100% 0;} }
        #dqs-fab {
            position:fixed;z-index:2147483647;bottom:80px;right:16px;
            width:48px;height:48px;border-radius:50%;
            background:linear-gradient(135deg,#2a003a,#1a0028);
            border:2px solid #5b8cff;
            box-shadow:0 0 14px rgba(91,140,255,.55),0 0 28px rgba(91,140,255,.2),inset 0 0 8px rgba(91,140,255,.1);
            cursor:pointer;display:flex;align-items:center;justify-content:center;
            font-size:22px;user-select:none;touch-action:none;
            transition:box-shadow .2s,transform .15s;
        }
        #dqs-fab:hover{box-shadow:0 0 22px rgba(91,140,255,.8),0 0 40px rgba(91,140,255,.35);transform:scale(1.08);}
        #dqs-fab.solving{animation:dqs-pulse 1.4s ease-in-out infinite;}
        #dqs-panel {
            position:fixed;z-index:2147483646;bottom:140px;right:16px;width:300px;
            background:linear-gradient(180deg,rgba(5,7,16,.28),rgba(5,7,16,.52)),url(data:image/jpeg;base64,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) center top/cover no-repeat;border:1px solid rgba(120,160,255,.35);border-radius:18px;max-height:calc(100vh - 170px);
            box-shadow:0 0 30px rgba(91,140,255,.25),0 8px 32px rgba(0,0,0,.7);
            font-family:'Consolas','Courier New',monospace;font-size:11px;color:#b0a8c0;
            display:none;flex-direction:column;overflow:hidden;touch-action:pan-y;user-select:none;-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);
        }
        #dqs-panel.open{display:flex;}
        #dqs-panel-hdr {
            display:flex;align-items:center;justify-content:space-between;
            padding:10px 14px;
            background:linear-gradient(90deg,rgba(91,140,255,.15),rgba(40,60,170,.1));
            border-bottom:1px solid rgba(91,140,255,.25);cursor:grab;
        }
        #dqs-panel-hdr:active{cursor:grabbing;}
        .dqs-sicon{width:24px;height:24px;border-radius:50%;object-fit:cover;vertical-align:middle;box-shadow:0 0 8px rgba(91,140,255,.7);}
        .dqs-brand-link {
            display:inline-flex;align-items:center;text-decoration:none;
            padding:2px 8px;border-radius:6px;
            background:rgba(91,140,255,.1);border:1px solid rgba(91,140,255,.3);
            transition:all .2s ease;
        }
        .dqs-brand-link:hover {
            background:rgba(91,140,255,.25);
            border-color:#5b8cff;
            box-shadow:0 0 10px rgba(91,140,255,.5);
            transform:scale(1.03);
        }
        #dqs-panel-title {
            margin-left:7px;
            font-size:13px;font-weight:900;letter-spacing:2.5px;
            background:linear-gradient(90deg,#5b8cff,#ffffff,#a9c0ff,#5b8cff);
            background-size:200% 100%;-webkit-background-clip:text;
            -webkit-text-fill-color:transparent;background-clip:text;
            animation:dqs-shimmer 2.2s linear infinite;
            filter:drop-shadow(0 0 6px rgba(91,140,255,.8));
        }
        #dqs-panel-close{font-size:14px;color:#777;cursor:pointer;padding:2px 6px;border-radius:4px;transition:color .15s;}
        #dqs-panel-close:hover{color:#5b8cff;}
        #dqs-panel-body{min-height:0;flex:1 1 auto;padding:10px 12px;display:flex;flex-direction:column;gap:9px;overflow-y:auto;touch-action:pan-y;scrollbar-width:thin;}
        .dqs-stats{display:grid;grid-template-columns:1fr 1fr;gap:4px;}
        .dqs-stat{background:rgba(6,9,20,.45);border:1px solid rgba(120,160,255,.28);border-radius:10px;padding:5px 7px;display:flex;flex-direction:column;gap:2px;}
        .dqs-stat-lbl{font-size:7px;color:#444;letter-spacing:1px;text-transform:uppercase;}
        .dqs-stat-val{font-size:10px;font-weight:700;color:#b0a8c0;}
        .dqs-stat-val.ok{color:#5b8cff;text-shadow:0 0 5px rgba(91,140,255,.5);}
        .dqs-stat-val.info{color:#00c8ff;}
        .dqs-stat-val.warn{color:#ffaa00;}
        #dqs-log{background:rgba(4,6,14,.55);border:1px solid rgba(120,160,255,.22);border-radius:10px;padding:6px 8px;max-height:90px;min-height:36px;overflow-y:auto;font-size:9px;line-height:1.65;color:#555;}
        #dqs-log .log-ok{color:#5b8cff;}
        #dqs-log .log-err{color:#ff4466;}
        #dqs-log .log-info{color:#00c8ff;}
        #dqs-log .log-warn{color:#ffaa00;}
        .dqs-ctrl-row{display:flex;align-items:center;gap:7px;}
        .dqs-ctrl-lbl{width:80px;font-size:8px;color:#555;letter-spacing:.4px;text-transform:uppercase;flex-shrink:0;}
        .dqs-ctrl-val{width:36px;font-size:9px;color:#5b8cff;font-weight:700;text-align:right;flex-shrink:0;}
        .dqs-sl{flex:1;height:3px;-webkit-appearance:none;appearance:none;border-radius:2px;cursor:pointer;outline:none;background:linear-gradient(to right,#5b8cff var(--fill,50%),#1a0a2a var(--fill,50%));}
        .dqs-sl::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:#5b8cff;box-shadow:0 0 7px rgba(91,140,255,.9);border:2px solid #08020f;cursor:pointer;}
        #dqs-btn-start{width:100%;padding:8px;border-radius:7px;cursor:pointer;font:800 10px 'Consolas',monospace;letter-spacing:2px;text-transform:uppercase;background:linear-gradient(135deg,rgba(91,140,255,.22),rgba(50,80,210,.18));color:#5b8cff;border:1px solid #5b8cff;box-shadow:0 0 10px rgba(91,140,255,.3);transition:all .15s;}
        #dqs-btn-start:hover{box-shadow:0 0 20px rgba(91,140,255,.55);}
        #dqs-btn-start:active{transform:scale(.97);}
        #dqs-btn-stop{width:100%;padding:7px;border-radius:7px;cursor:pointer;font:800 10px 'Consolas',monospace;letter-spacing:2px;text-transform:uppercase;background:rgba(255,34,68,.08);color:#ff4466;border:1px solid rgba(255,34,68,.35);transition:all .15s;}
        #dqs-btn-stop:hover{background:rgba(255,34,68,.16);}
        #dqs-btn-stop:active{transform:scale(.97);}
        #dqs-panel-foot{padding:6px 12px 10px;font-size:9px;color:#9aa6c8;text-align:center;letter-spacing:.4px;line-height:1.7;background:rgba(3,5,12,.45);border-top:1px solid rgba(120,160,255,.18);}
        #dqs-risk{color:#ff7b8f;font-weight:700;letter-spacing:.6px;}
        .dqs-music{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:12px;background:rgba(4,6,14,.40);border:1px solid rgba(120,160,255,.26);}
        .dqs-msec{font-size:8px;letter-spacing:1.4px;color:#a9c0ff;font-weight:800;}
        .dqs-mrow{display:flex;gap:6px;}
        #dqs-m-url{flex:1;min-width:0;background:rgba(0,0,0,.45);border:1px solid rgba(120,160,255,.3);border-radius:8px;color:#e6ecff;font:10px 'Consolas',monospace;padding:7px 8px;outline:none;user-select:text;-webkit-user-select:text;}
        #dqs-m-url:focus{border-color:#5b8cff;}
        .dqs-mb{cursor:pointer;border-radius:8px;border:1px solid #5b8cff;background:rgba(91,140,255,.18);color:#cfdcff;font:800 10px 'Consolas',monospace;padding:7px 10px;letter-spacing:1px;text-align:center;}
        .dqs-mb:active{transform:scale(.96);}
        #dqs-m-player iframe{width:100%;border:0;border-radius:12px;display:block;}
        #dqs-m-audio{width:100%;height:34px;}
        #dqs-m-list{max-height:84px;overflow-y:auto;font-size:9px;display:flex;flex-direction:column;gap:2px;touch-action:pan-y;}
        #dqs-m-list div{padding:3px 6px;border-radius:6px;color:#9aa6c8;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
        #dqs-m-list div.on{background:rgba(91,140,255,.22);color:#fff;}
        .dqs-mhint{font-size:8px;color:#7d89ad;line-height:1.5;}
        .dqs-author-link{background:linear-gradient(90deg,#5b8cff,#a9c0ff,#3a5bff,#a9c0ff,#5b8cff);background-size:300% 100%;-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;animation:dqs-shimmer 2.8s linear infinite;font-weight:900;text-decoration:none;}
    `;

    function injectFloatingUI() {
        if (document.getElementById('dqs-fab')) return;

        const style = document.createElement('style');
        style.textContent = FLOAT_CSS;
        document.head.appendChild(style);

        const fab = document.createElement('div');
        fab.id = 'dqs-fab'; fab.textContent = '🎯';
        fab.title = 'Quest Completer';
        document.body.appendChild(fab);

        const panel = document.createElement('div');
        panel.id = 'dqs-panel';
        panel.innerHTML = `
            <div id="dqs-panel-hdr">
                <a href="https://tyrant.pc.ci" target="_blank" rel="noopener" class="dqs-brand-link" title="Open Tyrant website"><img class="dqs-sicon" src="data:image/png;base64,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TwEASsYve1MUTi4aZPz48fHAAw9EW5v/lQIAjXXwl70XLlyYegockX8TbqDLLrss3ve+96WeAQCU0LZt2+J1r3tdvP71r4/t27enngOH5FpUgx04cCDmzZsXP/vZz1JPAQBK6qyzzor58+fHpZdemnoKPIOTiwb7lV/5lZg/f3485znPST0FACipRx55JK644or40z/9U4+9yYq4aIIZM2bEJz/5ydQzAIASGxgYiA9/+MNxxRVXxOrVq1PPgYhwLapphoaG4rd+67fiO9/5TuopAEDJdXZ2xp133hk333xz6ilUnLhoovXr18d5550XmzdvTj0FAKiA173udfG5z30uOjs7U0+holyLaqLTTjst7r777tQzAICKWLBgQcydOzd+9KMfpZ5CRYmLJrv++uvjDW94Q+oZAEBFeOxNSq5FtcD27duju7s71qxZk3oKAFAhl156aSxYsCDOPPPM1FOoCCcXLdDZ2Rn333+/X+8GAFrqRz/6kV/2pqX8226LXHHFFfHe97439QwAoGK2b9/ul71pGdeiWmjfvn3xwhe+MHp6elJPAQAqyC9702xOLlpo7NixsWDBghg7dmzqKQBABT3yyCPxohe9KP7kT/4k+vv7U8+hhMRFi82aNSs+8YlPpJ4BAFTU4OBgfOQjH4krrrgiVq1alXoOJeNaVAJDQ0NxzTXXxHe/+93UUwCAChs/fnx87nOfi9e//vWpp1AS4iKRdevWxezZs2Pr1q2ppwAAFffa17427rzzzpgwYULqKRSca1GJnH766XHnnXemngEAEF/+8pdjzpw58V//9V+pp1Bw4iKhm266KW6++ebUMwAAYs2aNXHFFVd47M2ouBaV2NatW6O7uzseffTR1FMAACIi4pJLLon58+fHlClTUk+hYJxcJHbSSSfF/fffH8cdd1zqKQAAERHx3//93zF37tyYP39+6ikUjLjIwJVXXhnvec97Us8AAPilHTt2xBve8Ia4+eabY9u2bannUBCuRWVi3759cdFFF8VDDz2UegoAwDN0dXXFggUL4rLLLks9hcw5ucjE2LFjY/78+TFmzJjUUwAAnsFjb4ZLXGSku7s7Pvaxj6WeAQDwLH7Zm+FwLSozg4OD8Ru/8Rvxve99L/UUAIBDGj9+fNxxxx3xhje8IfUUMiMuMrR27dro7u72eAoAyNqNN94Yd911V5x00kmpp5AJ16IydMYZZ8Qdd9yRegYAwBF95StfiTlz5sQPfvCD1FPIhLjI1Ote97q48cYbU88AADiitWvXxpVXXhkf/OAHPfbGtaicbdmyJc4777xYt25d6ikAAEf1whe+MBYsWBBTp05NPYVEnFxk7OSTT44vfelLqWcAAAzLT37yk5g7d65/f6kwcZG5q6++Ot797nenngEAMCw7d+6MN7/5zXHTTTfF1q1bU8+hxVyLKoC9e/fGhRdeGH19famnAAAM2xlnnBHz58+PF73oRamn0CJOLgrgOc95TixYsMCvdwMAheKxd/WIi4KYO3dufOQjH0k9AwDgmAwODsZHP/rRuPzyy2PlypWp59BkrkUVyODgYFx55ZW+JQ0AFNKJJ54Yt99+e7zpTW9KPYUmERcFs3r16uju7o4dO3akngIAMCJ+2bu8XIsqmDPPPDNuv/321DMAAEbML3uXl7gooDe+8Y1x/fXXp54BADBiBx97f+ADH4gDBw6knkODuBZVUJs2bYru7u5Yv3596ikAAKNy0UUXxcKFC+Pss89OPYVRcnJRUBMnTox777039QwAgFF78MEHY+7cufHFL34x9RRGSVwU2LXXXhvvete7Us8AABi1Xbt2xVvf+tZ4zWteE1u2bEk9hxFyLarg9uzZExdccEE8/PDDqacAADTE85///Jg/f368+MUvTj2FY+TkouBOOOGEWLBgQbS3t6eeAgDQEI899lhcddVVceutt3rsXTDiogQuuOACv94NAJTK4OBgfPzjH4/LLrssVqxYkXoOw+RaVEkMDAzEFVdcET/60Y9STwEAaKhx48bFZz/72XjLW96SegpHIS5KZNWqVTFnzpzYuXNn6ikAAA13ww03xN133x0nn3xy6ikchmtRJTJlypT4zGc+k3oGAEBTfPWrX43u7u74/ve/n3oKhyEuSuatb31rvOpVr0o9AwCgKTz2zptrUSX01FNPxezZs+PJJ59MPQUAoGn8snd+nFyU0KRJk+ILX/hC6hkAAE3ll73zIy5K6qUvfWm84x3vSD0DAKCpDv6y9w033BCbN29OPafyXIsqsd27d8f5558fy5YtSz0FAKDpTj/99HjggQfi13/911NPqSwnFyXW0dER8+fP9+vdAEAlrFu3Lq6++up43/ve57F3IuKi5C666KL40Ic+lHoGAEBLDA0NxZ//+Z/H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" alt="Tyrant icon"><span id="dqs-panel-title">Tyrant</span></a>
                <span id="dqs-panel-close">✕</span>
            </div>
            <div id="dqs-panel-body">
                <div class="dqs-stats">
                    <div class="dqs-stat"><span class="dqs-stat-lbl">Quests Found</span><span class="dqs-stat-val" id="dqs-s-found">---</span></div>
                    <div class="dqs-stat"><span class="dqs-stat-lbl">Completed</span><span class="dqs-stat-val" id="dqs-s-done">---</span></div>
                    <div class="dqs-stat"><span class="dqs-stat-lbl">Current Quest</span><span class="dqs-stat-val" id="dqs-s-current">None</span></div>
                    <div class="dqs-stat"><span class="dqs-stat-lbl">Progress</span><span class="dqs-stat-val" id="dqs-s-progress">---</span></div>
                </div>
                <div class="dqs-ctrl-row">
                    <span class="dqs-ctrl-lbl">SOLVE SPEED</span>
                    <input type="range" class="dqs-sl" id="dqs-speed" min="1" max="10" step="1" value="5" style="--fill:44%">
                    <span class="dqs-ctrl-val" id="dqs-speed-val">5x</span>
                </div>
                <div id="dqs-music-root"></div>
                <div id="dqs-log"></div>
                <button id="dqs-btn-start">▶ START SOLVING</button>
                <button id="dqs-btn-stop" style="display:none;">⏹ STOP</button>
            </div>
            <div id="dqs-panel-foot">Made by <a href="https://www.errorr.bond" target="_blank" rel="noopener" class="dqs-author-link">Error</a> · <a href="https://nissu.xyz" target="_blank" rel="noopener" class="dqs-author-link">Nissan Dela Cruz</a><br><span id="dqs-risk">Use at your own risk</span></div>
        `;
        document.body.appendChild(panel);

        document.getElementById('dqs-panel-close').addEventListener('click', () => panel.classList.remove('open'));

        let fabDragMoved = false, fabDragging = false, dragStartX, dragStartY, fabStartRight, fabStartBottom;
        fab.addEventListener('click', () => { if (fabDragMoved) { fabDragMoved = false; return; } panel.classList.toggle('open'); });
        fab.addEventListener('pointerdown', (e) => {
            fabDragging = true; fabDragMoved = false;
            dragStartX = e.clientX; dragStartY = e.clientY;
            const rect = fab.getBoundingClientRect();
            fabStartRight  = window.innerWidth  - rect.right;
            fabStartBottom = window.innerHeight - rect.bottom;
            fab.setPointerCapture(e.pointerId); e.preventDefault();
        });
        fab.addEventListener('pointermove', (e) => {
            if (!fabDragging) return;
            const dx = e.clientX - dragStartX, dy = e.clientY - dragStartY;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) fabDragMoved = true;
            fab.style.right  = Math.max(0, Math.min(window.innerWidth  - 48, fabStartRight  - dx)) + 'px';
            fab.style.bottom = Math.max(0, Math.min(window.innerHeight - 48, fabStartBottom + dy)) + 'px';
            panel.style.right  = fab.style.right;
            panel.style.bottom = (parseFloat(fab.style.bottom) + 60) + 'px';
        });
        fab.addEventListener('pointerup', () => { fabDragging = false; });

        const speedSlider = document.getElementById('dqs-speed');
        const speedVal    = document.getElementById('dqs-speed-val');
        speedSlider.addEventListener('input', () => {
            const v = parseInt(speedSlider.value);
            speedVal.textContent = v + 'x';
            speedSlider.style.setProperty('--fill', (((v - 1) / 9) * 100) + '%');
            _settings.solveSpeed = v;
        });
        function syncSpeedSlider() {
            const v = _settings.solveSpeed || 5;
            speedSlider.value = v; speedVal.textContent = v + 'x';
            speedSlider.style.setProperty('--fill', (((v - 1) / 9) * 100) + '%');
        }

        document.getElementById('dqs-btn-start').addEventListener('click', () => {
            if (_solving) return;
            _solving = true; _stopRequested = false;
            document.getElementById('dqs-btn-start').style.display = 'none';
            document.getElementById('dqs-btn-stop').style.display  = '';
            fab.classList.add('solving');
            solveAllQuests();
        });
        document.getElementById('dqs-btn-stop').addEventListener('click', () => {
            _stopRequested = true; _solving = false;
            document.getElementById('dqs-btn-start').style.display = '';
            document.getElementById('dqs-btn-stop').style.display  = 'none';
            fab.classList.remove('solving');
        });

        const logBox = document.getElementById('dqs-log');
        window.__dqs_log = function(msg, cls) {
            const line = document.createElement('div');
            if (cls) line.className = cls;
            const ts = new Date().toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
            line.textContent = `[${ts}] ${msg}`;
            logBox.appendChild(line);
            if (logBox.children.length > 80) logBox.removeChild(logBox.children[0]);
            logBox.scrollTop = logBox.scrollHeight;
        };

        window.__dqs_updateUI = function(patch) {
            if (patch.questsFound !== undefined) {
                const el = document.getElementById('dqs-s-found');
                if (el) { el.textContent = patch.questsFound; el.className = 'dqs-stat-val' + (patch.questsFound > 0 ? ' ok' : ''); }
            }
            if (patch.questsDone !== undefined) {
                const el = document.getElementById('dqs-s-done');
                if (el) { el.textContent = patch.questsDone; el.className = 'dqs-stat-val' + (patch.questsDone > 0 ? ' ok' : ''); }
            }
            if (patch.currentQuest !== undefined) {
                const el = document.getElementById('dqs-s-current');
                if (el) { el.textContent = patch.currentQuest || 'None'; el.className = 'dqs-stat-val' + (patch.currentQuest ? ' info' : ''); }
            }
            if (patch.progress !== undefined) {
                const el = document.getElementById('dqs-s-progress');
                if (el) { el.textContent = patch.progress; el.className = 'dqs-stat-val' + (patch.progress && patch.progress !== '---' ? ' ok' : ''); }
            }
            if (patch.solving) {
                fab.classList.add('solving');
                document.getElementById('dqs-btn-start').style.display = 'none';
                document.getElementById('dqs-btn-stop').style.display  = '';
            } else if (patch.solving === false) {
                fab.classList.remove('solving');
                document.getElementById('dqs-btn-start').style.display = '';
                document.getElementById('dqs-btn-stop').style.display  = 'none';
            }
        };

        /* Draggable panel header */
        const panelHdr = document.getElementById('dqs-panel-hdr');
        let panelDrag = false, panelDx = 0, panelDy = 0;
        panelHdr.addEventListener('pointerdown', (e) => {
            if (e.target.id === 'dqs-panel-close' || e.target.closest('a')) return;
            panelDrag = true;
            panelDx = e.clientX - panel.getBoundingClientRect().left;
            panelDy = e.clientY - panel.getBoundingClientRect().top;
            panel.setPointerCapture(e.pointerId);
        });
        panel.addEventListener('pointermove', (e) => {
            if (!panelDrag) return;
            panel.style.left   = Math.max(0, Math.min(window.innerWidth  - 300, e.clientX - panelDx)) + 'px';
            panel.style.top    = Math.max(0, Math.min(window.innerHeight - 200, e.clientY - panelDy)) + 'px';
            panel.style.right  = 'auto';
            panel.style.bottom = 'auto';
        });
        panel.addEventListener('pointerup', () => { panelDrag = false; });

        /* ───────── MUSIC (shared player, saved on the user's own device) ───────── */
        (function () {
            const pend = {}; let rid = 0;
            window.addEventListener('message', function (e) {
                if (e.source !== window || !e.data) return;
                if (e.data.type === 'DQS_M_RES' && pend[e.data.rid]) { pend[e.data.rid](e.data.res); delete pend[e.data.rid]; }
                if (e.data.type === 'DQS_M_CHANGED' && player) player.reload();
            });
            function call(op) {
                const args = [].slice.call(arguments, 1);
                return new Promise(function (resolve) {
                    const id = ++rid; pend[id] = resolve;
                    window.postMessage({ type: 'DQS_M', op: op, args: args, rid: id }, '*');
                    setTimeout(function () { if (pend[id]) { delete pend[id]; resolve(null); } }, 20000);
                });
            }
            const store = {
                load: () => call('load'), saveItems: (i) => call('saveItems', i), setCur: (c) => call('setCur', c),
                putFile: (id, d) => call('putFile', id, d), getFile: (id) => call('getFile', id), delFile: (id) => call('delFile', id)
            };
            let player = null;
            if (window.DQSMusic) player = window.DQSMusic.mount(document.getElementById('dqs-music-root'), store);
        })();

        syncSpeedSlider();
    }

    if (document.body) {
        injectFloatingUI();
    } else {
        document.addEventListener('DOMContentLoaded', injectFloatingUI);
        setTimeout(injectFloatingUI, 2000);
    }

    /* ─────────────────────────────────────────────────────────────────────
       AUTO-START
    ───────────────────────────────────────────────────────────────────── */
    async function tryAutoStart() {
        await sleep(5000);
        if (!_settings.enabled || _solving) return;
        postLog('Auto-start active – launching solver…', 'log-info');
        _solving = true; _stopRequested = false;
        solveAllQuests();
    }

    /* ─────────────────────────────────────────────────────────────────────
       STARTUP
    ───────────────────────────────────────────────────────────────────── */
    window.postMessage({ type: 'DQS_REQUEST_SETTINGS' }, '*');
    postLog('Quest Completer · made by Error – tap 🎯 on the page to open controls. Use at your own risk.', 'log-info');
    tryAutoStart();

})();