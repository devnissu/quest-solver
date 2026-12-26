/**
 * DISCORD QUEST SOLVER – popup.js
 * Controls the extension toolbar popup.
 * Reads/writes directly to chrome.storage.local.
 * Communicates with content.js via messages.
 */
'use strict';

/* ── Slider definitions ── */
const SLIDERS = [
    { id: 'q-speed',     key: 'solveSpeed',     min: 1,  max: 10, step: 1,   fmt: v => v + 'x' },
    { id: 'q-heartbeat', key: 'heartbeatRate',  min: 5,  max: 60, step: 5,   fmt: v => v + 's' },
    { id: 'q-stream',    key: 'streamDuration', min: 1,  max: 60, step: 1,   fmt: v => v + 'm' },
    { id: 'q-boost',     key: 'boostMult',      min: 1,  max: 5,  step: 0.5, fmt: v => v + 'x' }
];

/* ── Toggle definitions ── */
const TOGGLES = [
    { id: 'tog-enabled', key: 'enabled' },
    { id: 'tog-stream',  key: 'doStream' },
    { id: 'tog-watch',   key: 'doWatch' },
    { id: 'tog-play',    key: 'doPlay' },
    { id: 'tog-chat',    key: 'doChat' },
    { id: 'tog-voice',   key: 'doVoice' },
    { id: 'tog-react',   key: 'doReact' },
    { id: 'tog-invite',  key: 'doInvite' },
    { id: 'tog-boost',   key: 'doBoost' },
    { id: 'tog-nitro',   key: 'doNitro' }
];

/* ── Quest category presets ── */
const QUEST_PRESETS = ['All', 'Stream', 'Watch', 'Play', 'Chat', 'Voice'];

let _settings = {};
let _solving = false;
let _statusPollInterval = null;

/* ── Storage helpers ── */
function loadSettings(cb) {
    chrome.storage.local.get('dqs_settings', (r) => {
        _settings = (r && r.dqs_settings) ? { ...r.dqs_settings } : {};
        if (cb) cb(_settings);
    });
}

function saveSettings(patch) {
    Object.assign(_settings, patch);
    chrome.storage.local.set({ dqs_settings: _settings });
}

/* ── Apply settings to UI ── */
function applyToUI(s) {
    SLIDERS.forEach(({ id, key, fmt }) => {
        const el  = document.getElementById(id);
        const val = document.getElementById(id + '-val');
        if (!el) return;
        el.value = s[key] !== undefined ? s[key] : parseFloat(el.value);
        fillSlider(el);
        if (val && fmt) val.textContent = fmt(parseFloat(el.value));
    });

    TOGGLES.forEach(({ id, key }) => {
        const el = document.getElementById(id);
        if (el) el.checked = s[key] !== undefined ? !!s[key] : el.checked;
    });

    const preset = s.questFilter || 'All';
    document.querySelectorAll('.preset-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.preset === preset);
    });
}

/* ── Slider fill helper ── */
function fillSlider(el) {
    const min = parseFloat(el.min) || 0;
    const max = parseFloat(el.max) || 100;
    const pct = Math.max(0, Math.min(100, ((parseFloat(el.value) - min) / (max - min)) * 100));
    el.style.setProperty('--fill', pct + '%');
}

/* ── Log helper ── */
function log(msg, cls = '') {
    const box = document.getElementById('solve-log');
    if (!box) return;
    box.classList.add('visible');
    const line = document.createElement('div');
    if (cls) line.className = cls;
    const ts = new Date().toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    line.textContent = `[${ts}] ${msg}`;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
}

/* ── Status poll from storage ── */
function pollStatus() {
    chrome.storage.local.get('dqs_status', (r) => {
        const st = (r && r.dqs_status) ? r.dqs_status : {};

        const found    = document.getElementById('stat-found');
        const done     = document.getElementById('stat-done');
        const current  = document.getElementById('stat-current');
        const progress = document.getElementById('stat-progress');
        const badge    = document.getElementById('status-badge');

        if (found) {
            found.textContent = st.questsFound !== undefined ? st.questsFound : '---';
            found.className = 's-val' + (st.questsFound > 0 ? ' ok' : '');
        }
        if (done) {
            done.textContent = st.questsDone !== undefined ? st.questsDone : '---';
            done.className = 's-val' + (st.questsDone > 0 ? ' ok' : '');
        }
        if (current) {
            current.textContent = st.currentQuest || 'None';
            current.className = 's-val' + (st.currentQuest ? ' info' : '');
        }
        if (progress) {
            progress.textContent = st.progress || '---';
            progress.className = 's-val' + (st.progress && st.progress !== '---' ? ' ok' : '');
        }

        if (badge) {
            if (st.solving) {
                badge.textContent = 'RUNNING';
                badge.className = 'badge active';
            } else if (st.questsDone > 0 && st.questsDone === st.questsFound) {
                badge.textContent = 'DONE';
                badge.className = 'badge done';
            } else {
                badge.textContent = 'STANDBY';
                badge.className = 'badge standby';
            }
        }

        /* Mirror log messages */
        if (st.lastLog && st.lastLog !== _lastLogSeen) {
            _lastLogSeen = st.lastLog;
            log(st.lastLog.msg, st.lastLog.cls || '');
        }
    });
}

let _lastLogSeen = null;

/* ── Bind preset buttons ── */
function bindPresets() {
    document.querySelectorAll('.preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            saveSettings({ questFilter: btn.dataset.preset });
        });
    });
}

/* ── Bind sliders ── */
function bindSliders() {
    SLIDERS.forEach(({ id, key, fmt }) => {
        const el  = document.getElementById(id);
        const val = document.getElementById(id + '-val');
        if (!el) return;
        fillSlider(el);
        el.addEventListener('input', () => {
            const v = parseFloat(el.value);
            if (val && fmt) val.textContent = fmt(v);
            fillSlider(el);
            saveSettings({ [key]: v });
        });
    });
}

/* ── Bind toggles ── */
function bindToggles() {
    TOGGLES.forEach(({ id, key }) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
            saveSettings({ [key]: el.checked });
        });
    });
}

/* ── Start / Stop buttons ── */
function bindStartStop() {
    const btnStart = document.getElementById('btn-start');
    const btnStop  = document.getElementById('btn-stop');
    if (!btnStart || !btnStop) return;

    btnStart.addEventListener('click', () => {
        if (!_settings.enabled) {
            log('Enable Auto Solve first!', 'log-warn');
            return;
        }
        _solving = true;
        btnStart.style.display = 'none';
        btnStop.style.display  = '';
        log('Starting quest solver...', 'log-info');

        /* Send command to background → content → injector */
        chrome.runtime.sendMessage({
            type:     'DQS_CMD',
            action:   'START',
            settings: { ..._settings }
        }).catch(() => {
            log('Error: Open discord.com/app first!', 'log-err');
            btnStart.style.display = '';
            btnStop.style.display  = 'none';
            _solving = false;
        });
    });

    btnStop.addEventListener('click', () => {
        _solving = false;
        btnStart.style.display = '';
        btnStop.style.display  = 'none';
        log('Stopping...', 'log-warn');

        chrome.runtime.sendMessage({
            type:   'DQS_CMD',
            action: 'STOP'
        }).catch(() => {});
    });
}

/* ── Check active tab status ── */
function checkTabStatus() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const badge = document.getElementById('status-badge');
        if (!tabs || !tabs[0]) {
            if (badge) { badge.textContent = 'NO TAB'; badge.className = 'badge error'; }
            return;
        }
        const url = tabs[0].url || '';
        const isDiscord = url.includes('discord.com');
        if (!isDiscord && badge && badge.textContent === 'STANDBY') {
            log('Navigate to discord.com/app for best results', 'log-warn');
        }
    });
}

/* ── Drop zone for config import ── */
function setupDropZone() {
    const area  = document.getElementById('drop-area');
    const input = document.getElementById('file-input');
    if (!area || !input) return;

    area.addEventListener('click', () => input.click());
    area.addEventListener('dragover',  e => { e.preventDefault(); area.classList.add('over'); });
    area.addEventListener('dragleave', () => area.classList.remove('over'));
    area.addEventListener('drop', e => {
        e.preventDefault(); area.classList.remove('over');
        if (e.dataTransfer.files[0]) processConfigFile(e.dataTransfer.files[0], area);
    });
    input.addEventListener('change', () => {
        if (input.files[0]) processConfigFile(input.files[0], area);
    });
}

function processConfigFile(file, area) {
    const r = new FileReader();
    r.onload = e => {
        try {
            const data = JSON.parse(e.target.result);
            saveSettings(data);
            applyToUI(_settings);
            const txt = area.querySelector('.drop-text');
            if (txt) txt.textContent = '✅ Loaded: ' + (data.name || file.name);
            log('Config imported: ' + (data.name || file.name), 'log-ok');
        } catch {
            const txt = area.querySelector('.drop-text');
            if (txt) txt.textContent = '❌ Invalid JSON config';
            log('Config import failed – invalid JSON', 'log-err');
        }
    };
    r.readAsText(file);
}

/* ── Init ── */
document.addEventListener('DOMContentLoaded', () => {
    bindPresets();
    bindSliders();
    bindToggles();
    bindStartStop();
    setupDropZone();
    checkTabStatus();

    loadSettings((s) => {
        applyToUI(s);
    });

    /* Poll status every second */
    _statusPollInterval = setInterval(pollStatus, 1000);

    /* Also check if currently solving and restore button state */
    chrome.storage.local.get('dqs_status', (r) => {
        const st = (r && r.dqs_status) ? r.dqs_status : {};
        if (st.solving) {
            document.getElementById('btn-start').style.display = 'none';
            document.getElementById('btn-stop').style.display  = '';
            _solving = true;
        }
    });
});
