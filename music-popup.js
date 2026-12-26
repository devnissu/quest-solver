/* Mounts the music player in the popup. Plays while the popup is open; the 🎯 panel on the Discord page keeps playing. */
(function () {
    var root = document.getElementById('music-root');
    if (!root || !window.DQSMusic) return;
    var p = DQSMusic.mount(root, DQSMusic.chromeStore, { hint: 'Saved only on your own device. For non-stop music, play it from the 🎯 panel on the Discord page. Same list in both places.' });
    chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'local' && (ch.dqs_mq || ch.dqs_mq_cur)) p.reload(); });
})();
