/**
 * Tyrant music player – shared by the Discord panel (MAIN world) and the popup.
 * Everything is stored on the user's own device (chrome.storage.local). No server, no database.
 */
(function (g) {
    'use strict';
    var K_IDX = 'dqs_mq', K_CUR = 'dqs_mq_cur', K_F = 'dqs_mf_';

    /* ---------- storage (works where chrome.storage exists: popup + content script) ---------- */
    function cs() { return chrome.storage.local; }
    function get(k) { return new Promise(function (r) { cs().get(k, function (v) { r(v || {}); }); }); }
    function set(o) { return new Promise(function (r) { cs().set(o, function () { r(!chrome.runtime.lastError); }); }); }
    function del(k) { return new Promise(function (r) { cs().remove(k, function () { r(true); }); }); }
    var chromeStore = {
        load: function () { return get([K_IDX, K_CUR]).then(function (r) { return { items: r[K_IDX] || [], cur: r[K_CUR] || 0 }; }); },
        saveItems: function (items) { var o = {}; o[K_IDX] = items; return set(o); },
        setCur: function (c) { var o = {}; o[K_CUR] = c; return set(o); },
        putFile: function (id, d) { var o = {}; o[K_F + id] = d; return set(o); },
        getFile: function (id) { return get(K_F + id).then(function (r) { return r[K_F + id] || null; }); },
        delFile: function (id) { return del(K_F + id); }
    };

    /* ---------- helpers ---------- */
    function spotify(u) {
        u = (u || '').trim();
        var m = u.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|playlist|album|episode|show|artist)\/([A-Za-z0-9]+)/i) ||
                u.match(/^spotify:(track|playlist|album|episode|show|artist):([A-Za-z0-9]+)/i);
        if (!m) return null;
        var t = m[1].toLowerCase();
        return { type: t, id: m[2], src: 'https://open.spotify.com/embed/' + t + '/' + m[2] + '?utm_source=generator&theme=0' };
    }
    function dataUrlToBlob(d) {
        var i = d.indexOf(','), head = d.slice(0, i), mime = (head.match(/data:([^;]+)/) || [])[1] || 'audio/mpeg';
        var bin = atob(d.slice(i + 1)), a = new Uint8Array(bin.length);
        for (var k = 0; k < bin.length; k++) a[k] = bin.charCodeAt(k);
        return new Blob([a], { type: mime });
    }
    function readFile(f) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsDataURL(f); }); }
    function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

    var CSS = '.dqm{display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:14px;background:rgba(4,6,14,.5);border:1px solid rgba(120,160,255,.28);font:11px Consolas,"Courier New",monospace;color:#c9d3f2;text-align:left}' +
        '.dqm *{box-sizing:border-box}' +
        '.dqm-h{display:flex;justify-content:space-between;font-size:9px;letter-spacing:1.4px;color:#a9c0ff;font-weight:800}' +
        '.dqm-row{display:flex;gap:6px;align-items:stretch}' +
        '.dqm-url{flex:1;min-width:0;background:rgba(0,0,0,.5);border:1px solid rgba(120,160,255,.35);border-radius:9px;color:#eaf0ff;font:11px Consolas,monospace;padding:9px;outline:none;user-select:text;-webkit-user-select:text}' +
        '.dqm-url:focus{border-color:#5b8cff}' +
        '.dqm-b{cursor:pointer;border-radius:9px;border:1px solid #5b8cff;background:rgba(91,140,255,.2);color:#dbe5ff;font:800 10px Consolas,monospace;padding:9px 11px;letter-spacing:1px;text-align:center;display:flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent;user-select:none}' +
        '.dqm-b:active{transform:scale(.96)}.dqm-up{flex:1}.dqm-clr{border-color:rgba(255,100,130,.6);background:rgba(255,80,110,.12);color:#ff9fb0}' +
        '.dqm-player iframe{width:100%;border:0;border-radius:12px;display:block}' +
        '.dqm-player audio{width:100%;height:38px}' +
        '.dqm-ctl{display:flex;justify-content:center;gap:10px}' +
        '.dqm-c{width:46px;height:40px;font-size:16px;padding:0}' +
        '.dqm-list{max-height:120px;overflow-y:auto;display:flex;flex-direction:column;gap:3px;touch-action:pan-y;scrollbar-width:thin}' +
        '.dqm-it{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,.04);color:#9aa6c8}' +
        '.dqm-it span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}' +
        '.dqm-it b{cursor:pointer;color:#ff9fb0;padding:0 4px}' +
        '.dqm-it.on{background:rgba(91,140,255,.25);color:#fff}' +
        '.dqm-hint{font-size:9px;color:#8793b8;line-height:1.5}.dqm-hint.bad{color:#ff8da1}';

    function mount(root, store, opt) {
        opt = opt || {};
        if (!document.getElementById('dqm-css')) { var st = document.createElement('style'); st.id = 'dqm-css'; st.textContent = CSS; (document.head || document.documentElement).appendChild(st); }
        root.innerHTML =
            '<div class="dqm">' +
            '<div class="dqm-h"><span>♫ MUSIC · WHILE YOU WAIT</span><span class="dqm-count"></span></div>' +
            '<div class="dqm-row"><input class="dqm-url" type="text" inputmode="url" placeholder="Paste Spotify track / playlist link" autocomplete="off" spellcheck="false"><button class="dqm-b dqm-go" type="button">ADD</button></div>' +
            '<div class="dqm-row"><label class="dqm-b dqm-up">⬆ UPLOAD SONGS<input class="dqm-file" type="file" accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac,.aac,.opus" multiple style="display:none"></label><button class="dqm-b dqm-clr" type="button">CLEAR</button></div>' +
            '<div class="dqm-player"></div>' +
            '<div class="dqm-ctl"><button class="dqm-b dqm-c dqm-prev" type="button" title="Previous">⏮</button><button class="dqm-b dqm-c dqm-pp" type="button" title="Play / Pause">⏯</button><button class="dqm-b dqm-c dqm-next" type="button" title="Next">⏭</button></div>' +
            '<div class="dqm-list"></div>' +
            '<div class="dqm-hint">' + (opt.hint || 'Saved only on your own device. Your links and songs are still here after a refresh.') + '</div>' +
            '</div>';
        var $ = function (s) { return root.querySelector(s); };
        var items = [], cur = 0, audio = null, objUrl = null, tok = 0;

        function msg(t, bad) { var h = $('.dqm-hint'); h.textContent = t; h.classList.toggle('bad', !!bad); }
        function stopPlayer() {
            tok++;
            if (audio) { try { audio.pause(); audio.removeAttribute('src'); } catch (_) {} }
            $('.dqm-player').innerHTML = ''; audio = null;
            if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; }
        }
        function renderList() {
            var l = $('.dqm-list'); l.innerHTML = '';
            items.forEach(function (it, i) {
                var d = document.createElement('div'); d.className = 'dqm-it' + (i === cur ? ' on' : '');
                var n = document.createElement('span'); n.textContent = (it.kind === 'spotify' ? '● ' : '♪ ') + it.name;
                n.addEventListener('click', function () { show(i, true); });
                var x = document.createElement('b'); x.textContent = '✕'; x.title = 'Remove';
                x.addEventListener('click', function (e) { e.stopPropagation(); removeAt(i); });
                d.appendChild(n); d.appendChild(x); l.appendChild(d);
            });
            $('.dqm-count').textContent = items.length ? (cur + 1) + '/' + items.length : '';
        }
        async function show(i, play) {
            if (!items.length) { stopPlayer(); cur = 0; renderList(); return; }
            cur = ((i % items.length) + items.length) % items.length;
            store.setCur(cur); stopPlayer(); renderList();
            var my = tok, it = items[cur], box = $('.dqm-player');
            if (it.kind === 'spotify') {
                var e = spotify(it.url); if (!e) return;
                var f = document.createElement('iframe'); f.src = e.src; f.height = '152';
                f.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture'; f.loading = 'lazy';
                box.appendChild(f);
            } else {
                var d = await store.getFile(it.id);
                if (my !== tok) return;
                if (!d) { msg('Could not load that song.', true); return; }
                objUrl = URL.createObjectURL(dataUrlToBlob(d));
                audio = document.createElement('audio'); audio.controls = true; audio.src = objUrl;
                audio.addEventListener('ended', function () { show(cur + 1, true); });
                audio.addEventListener('error', function () { msg('This page blocked or could not play that file.', true); });
                box.appendChild(audio);
                if (play) audio.play().catch(function () {});
            }
        }
        async function addSpotify() {
            var inp = $('.dqm-url'), url = inp.value.trim(); if (!url) return;
            var e = spotify(url);
            if (!e) { msg('That is not a Spotify track / playlist link.', true); return; }
            var ex = items.findIndex(function (x) { return x.kind === 'spotify' && x.url === url; });
            if (ex < 0) {
                items.push({ id: uid(), kind: 'spotify', name: e.type[0].toUpperCase() + e.type.slice(1) + ' · ' + e.id.slice(0, 8), url: url });
                await store.saveItems(items); ex = items.length - 1;
            }
            inp.value = ''; msg('Saved on this device.'); show(ex, true);
        }
        async function addFiles(files) {
            files = [].slice.call(files).filter(function (f) { return /^audio\//.test(f.type) || /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i.test(f.name); });
            if (!files.length) { msg('Pick audio files (mp3, m4a, wav…).', true); return; }
            var first = items.length, ok = 0;
            for (var k = 0; k < files.length; k++) {
                msg('Saving ' + (k + 1) + '/' + files.length + '…');
                try {
                    var id = uid(), d = await readFile(files[k]);
                    if (await store.putFile(id, d)) { items.push({ id: id, kind: 'file', name: files[k].name.replace(/\.[^.]+$/, '') }); ok++; }
                } catch (_) {}
            }
            if (ok) { await store.saveItems(items); msg(ok + ' song(s) saved on this device.'); show(first, true); }
            else msg('Could not save (storage full?).', true);
        }
        async function removeAt(i) {
            var it = items[i]; if (!it) return;
            if (it.kind === 'file') store.delFile(it.id);
            items.splice(i, 1); if (cur > i) cur--; if (cur >= items.length) cur = 0;
            await store.saveItems(items);
            if (i === cur || !items.length) show(cur, false); else renderList();
        }
        async function clearAll() {
            stopPlayer(); items.forEach(function (it) { if (it.kind === 'file') store.delFile(it.id); });
            items = []; cur = 0; await store.saveItems(items); store.setCur(0); renderList(); msg('Music cleared.');
        }

        $('.dqm-go').addEventListener('click', addSpotify);
        var inp = $('.dqm-url');
        ['keydown', 'keyup', 'keypress'].forEach(function (ev) { inp.addEventListener(ev, function (e) { e.stopPropagation(); if (ev === 'keydown' && e.key === 'Enter') addSpotify(); }); });
        $('.dqm-file').addEventListener('change', function (e) { var f = e.target.files; addFiles(f).then(function () { e.target.value = ''; }); });
        $('.dqm-clr').addEventListener('click', clearAll);
        $('.dqm-prev').addEventListener('click', function () { show(cur - 1, true); });
        $('.dqm-next').addEventListener('click', function () { show(cur + 1, true); });
        $('.dqm-pp').addEventListener('click', function () { if (audio) { audio.paused ? audio.play().catch(function () {}) : audio.pause(); } else msg('Use the play button inside the Spotify player.'); });

        async function init(retry) {
            var st = await store.load();
            if (!st) { if (!retry) setTimeout(function () { init(true); }, 1500); return; }
            items = st.items || []; cur = Math.min(st.cur || 0, Math.max(0, items.length - 1));
            if (items.length) show(cur, false); else renderList();
        }
        async function reload() {
            var st = await store.load(); if (!st) return;
            if (JSON.stringify(st.items || []) === JSON.stringify(items)) return;
            var curId = items[cur] && items[cur].id; items = st.items || [];
            var k = items.findIndex(function (x) { return x.id === curId; });
            if (k >= 0) { cur = k; renderList(); } else { cur = Math.min(st.cur || 0, Math.max(0, items.length - 1)); show(cur, false); }
        }
        init(false);
        return { reload: reload };
    }

    g.DQSMusic = { mount: mount, chromeStore: chromeStore };
})(window);
