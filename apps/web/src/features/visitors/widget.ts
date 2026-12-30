/**
 * Runs on other people's websites, so it is plain JavaScript without any help from ours, touches nothing there and keeps its looks in a
 * shadow root. The chat itself lives in a frame from our address: the website cannot read it, and it cannot read the website.
 */
export const WIDGET = String.raw`function (c) {
  'use strict';
  var w = window, d = document;
  if (w.__omniai) return; w.__omniai = true;
  var host = location.hostname;
  if (c.domains.length && !c.domains.some(function (x) { return host === x || host.slice(-x.length - 1) === '.' + x; })) { console.info('OmniAI: this website is not on the list of the agent.'); return; }
  var lang = (d.documentElement.lang || navigator.language || 'en').slice(0, 2);
  var words = { en: ['Chat with ' + c.name, 'Close the chat'], ta: [c.name + ' உடன் பேசுங்கள்', 'உரையாடலை மூடு'], si: [c.name + ' සමඟ කතා කරන්න', 'සංවාදය වසන්න'] }[lang] || ['Chat with ' + c.name, 'Close the chat'];
  var origin = new URL(c.url).origin, frame = null, open = false;
  function start() {
    var box = d.createElement('div'), root = box.attachShadow({ mode: 'open' }), style = d.createElement('style'), button = d.createElement('button'), panel = d.createElement('div');
    style.textContent = ':host{all:initial}button{position:fixed;right:20px;bottom:20px;z-index:2147483001;width:60px;height:60px;padding:0;border:0;border-radius:50%;cursor:pointer;background:' + c.color + ';color:' + c.ink + ';box-shadow:0 6px 24px rgba(0,0,0,.28);display:grid;place-items:center}button:focus-visible{outline:3px solid ' + c.ink + ';outline-offset:-6px}svg{width:28px;height:28px}.panel{position:fixed;right:20px;bottom:92px;z-index:2147483000;width:390px;max-width:calc(100vw - 40px);height:620px;max-height:calc(100vh - 112px);border-radius:20px;overflow:hidden;background:#fff;box-shadow:0 12px 48px rgba(0,0,0,.3)}.panel[hidden]{display:none}iframe{width:100%;height:100%;border:0;display:block}@media(max-width:520px){.panel{inset:0;width:100%;max-width:none;height:100%;max-height:none;border-radius:0}.open button{display:none}}@media print{button,.panel{display:none}}';
    var area = d.createElement('div');
    var CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>', DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    button.type = 'button'; panel.className = 'panel'; panel.hidden = true;
    function show(on) {
      open = on;
      // The frame is only loaded when somebody wants to talk, so the website stays as fast as before.
      if (on && !frame) { frame = d.createElement('iframe'); frame.title = words[0]; frame.referrerPolicy = 'origin'; frame.src = c.url; panel.appendChild(frame); }
      panel.hidden = !on; area.className = on ? 'open' : ''; button.innerHTML = on ? DOWN : CHAT;
      button.setAttribute('aria-expanded', String(on)); button.setAttribute('aria-label', on ? words[1] : words[0]); button.title = on ? words[1] : words[0];
      if (on) frame.focus();
    }
    button.onclick = function () { show(!open); };
    w.addEventListener('message', function (e) { if (frame && e.source === frame.contentWindow && e.origin === origin && e.data === 'omniai:close') { show(false); button.focus(); } });
    show(false);
    area.appendChild(panel); area.appendChild(button); root.appendChild(style); root.appendChild(area); d.body.appendChild(box);
  }
  if (d.body) start(); else d.addEventListener('DOMContentLoaded', start);
}`;
