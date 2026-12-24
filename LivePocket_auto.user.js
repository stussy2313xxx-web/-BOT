// ==UserScript==
// @name         LivePocket 自動申込
// @namespace    uzura.livepocket.autoapply
// @version      1.3.2
// @updateURL    https://raw.githubusercontent.com/stussy2313xxx-web/-BOT/main/LivePocket_auto.user.js
// @downloadURL  https://raw.githubusercontent.com/stussy2313xxx-web/-BOT/main/LivePocket_auto.user.js
// @description  LivePocketの抽選・先着（時間枠選択含む）ページを開いたら、時間枠→枚数→確認→同意→申込まで自動で進める。販売前は開始時刻まで待って自動再読み込み。申込済みはスキップ。¥0以外の有料受付は確認画面で停止。
// @match        https://livepocket.jp/*
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.listValues
// @grant        GM.xmlHttpRequest
// @connect      discord.com
// @connect      discordapp.com
// @run-at       document-end
// ==/UserScript==
(function () {
  'use strict';

  var VERSION = '1.3.2';
  var CFG_KEY = 'lp_auto_cfg';        // 旧設定互換。枚数は誤申込防止のため1枚固定。
  var DONE_PREFIX = 'lp_done_';      // lp_done_<eventCode> = ISO日時
  var UNKNOWN_PREFIX = 'lp_unknown_'; // 送信後に完了不明（再送しない）
  var LOG_MAX = 200;

  var logs = [];
  function ts() {
    var d = new Date();
    function p(n) { return ('0' + n).slice(-2); }
    return p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function log(msg) {
    var line = ts() + ' ' + msg;
    logs.push(line);
    if (logs.length > LOG_MAX) logs.shift();
    try { console.log('[LP自動申込] ' + line); } catch (e) {}
    renderLog();
  }

  // ---------- 小物 ----------
  function norm(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function eventCode() {
    var m = location.pathname.match(/^\/e\/([^/?#]+)/);
    return m ? m[1] : null;
  }
  function own(el) { return !!(el && el.closest && el.closest('#lp-auto-panel')); }
  function rendered(el) {
    if (!el || el.nodeType!==1 || !el.isConnected || own(el)) return false;
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || n.inert || n.getAttribute('aria-hidden') === 'true') return false;
      var cs = window.getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    }
    return !!el.getClientRects().length;
  }
  function isVisible(el) {
    return rendered(el) && !el.matches(':disabled') && !el.closest('[aria-disabled="true"],[inert]');
  }
  function siteText(el) {
    if (!el || own(el)) return '';
    if (el === document.body) {
      return norm(Array.from(el.childNodes).map(function(n) {
        if (n.nodeType === 3) return n.nodeValue;
        return rendered(n) && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.tagName) ? n.innerText : '';
      }).join(' '));
    }
    return rendered(el) ? norm(el.innerText || '') : '';
  }
  function pageText() { return siteText(document.body); }
  function elText(el) { return norm(el ? (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '') : ''); }
  function half(s) { return String(s || '').replace(/￥/g,'¥').replace(/[０-９：／，]/g, function(c) { return String.fromCharCode(c.charCodeAt(0)-0xFEE0); }); }
  function parseTimeList(str) {
    var out = [], seen = {}, re = /(\d{1,2}):(\d{2})(?!\d)/g, m;
    while ((m = re.exec(half(str)))) {
      if (+m[1] > 23 || +m[2] > 59) continue;
      var v = ('0' + m[1]).slice(-2) + ':' + m[2];
      if (!seen[v]) { seen[v] = 1; out.push(v); }
    }
    return out;
  }
  function dateKey(t) {
    var m = half(t).match(/(?:(\d{4})[年/.-])?(\d{1,2})[月/](\d{1,2})(?:日)?/);
    if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
    // 年省略時はJSTの現在年。年末→年始の枠は翌年として扱う。
    var now = new Date(Date.now() + 9*3600000), year = m[1] ? +m[1] : now.getUTCFullYear();
    if (!m[1] && now.getUTCMonth() === 11 && +m[2] === 1) year++;
    var d = new Date(Date.UTC(year, +m[2]-1, +m[3]));
    return d.getUTCMonth() === +m[2]-1 && d.getUTCDate() === +m[3] ? year*10000 + +m[2]*100 + +m[3] : null;
  }
  function slotInfo(label) {
    var t = half(label), times = parseTimeList(t);
    if (!times.length) return null;
    var hm = times[0].split(':');
    return { start: times[0], dayKey: dateKey(t), min: +hm[0]*60 + +hm[1] };
  }
  // LivePocketの日時表示はJST。端末のタイムゾーンを使用しない。
  function parseSaleStart(text) {
    var m = half(text).match(/(?:販売受付期間|受付期間|販売期間)\s*[:：]?\s*(\d{4})年(\d{1,2})月(\d{1,2})日[^0-9]{0,20}(\d{1,2}):(\d{2})/);
    if (!m || +m[4] > 23 || +m[5] > 59) return null;
    var utc = Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5])-9*3600000;
    var d = new Date(utc+9*3600000);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2]-1 && d.getUTCDate() === +m[3] ? new Date(utc) : null;
  }
  function storeGet(k) { try { return sessionStorage.getItem(k); } catch(e) { return null; } }
  function storeSet(k,v) { try { sessionStorage.setItem(k,v); return true; } catch(e) { return false; } }
  function receptionId() { var m = location.pathname.match(/\/receptions\/([^/]+)/); return m ? m[1] : storeGet('lp_active_reception') || ''; }
  function attemptKey(code) { return 'lp_attempts_v131_' + code + '_' + receptionId(); }
  function attempts(code) {
    try { var a=JSON.parse(storeGet(attemptKey(code)) || '[]'); return Array.isArray(a) ? a : []; } catch(e) { return []; }
  }
  function markAttempt(code, key) {
    var a = attempts(code);
    if (!code || !key || a.length >= 2 || a.indexOf(key) !== -1) return false;
    a.push(key); return storeSet(attemptKey(code),JSON.stringify(a));
  }
  // 1つのselectだけを含む祖先以外から券種情報は採らない。
  // 見出しを含む最小ブロックから、隣接する状態表示も含む専用カードまで広げる。
  function ticketBlock(el) {
    var label = '', text = '', node = el && el.parentElement;
    var headings = 'h1,h2,h3,h4,h5,h6,[role="heading"],legend';
    if (!el) return {label:'',text:''};
    for (var up=0; node && node !== document.body && up<12; up++,node=node.parentElement) {
      if (node.querySelectorAll('select').length !== 1) break;
      var hd = Array.from(node.querySelectorAll(headings)).filter(rendered);
      if (hd.length > 1) break;
      var t = siteText(node);
      if (t.length > 900) break;
      var h = hd.length === 1 ? elText(hd[0]) : '';
      if (!label && h) label = h;
      // 先に確定した見出しとは違う親見出しを混ぜない
      if (label && h && h !== label) break;
      if (label || up === 0) text = t;
      // 明示的な単独券種カードを超えない
      if (label && /(^|[\s_-])(ticket[-_ ]?(item|card|type|row)|ticketItem|ticketCard|ticketType)([\s_-]|$)/i.test(String(node.className || ''))) break;
    }
    if (!label) {
      var lbs = Array.from(el.labels || []).filter(rendered);
      label = norm(lbs.map(elText).join(' ')) || norm(el.getAttribute('aria-label') || '');
    }
    return { label: label, text: text };
  }
  function isSoldOutText(t) {
    return /予定販売数終了|売り?切れ?|販売終了|受付終了|完売/.test(String(t || '').replace(/売り?切れ?間近/g,''));
  }
  function numericOption(o) {
    if (!o || o.disabled || (o.parentElement && o.parentElement.tagName==='OPTGROUP' && o.parentElement.disabled)) return null;
    return /^\d+$/.test(o.value) ? Number(o.value) : null;
  }
  function selectKey(c) { return (c.el.name || c.el.id || ('dom:'+c.dom)) + '|' + c.label; }
  function slotCompare(a,b,prefs) {
    var ar = a.slot ? prefs.indexOf(a.slot.start) : -1, br = b.slot ? prefs.indexOf(b.slot.start) : -1;
    if (ar !== br) return (ar < 0 ? 999 : ar) - (br < 0 ? 999 : br);
    var ad=a.slot && a.slot.dayKey, bd=b.slot && b.slot.dayKey;
    if (ad && bd && ad !== bd) return ad-bd;
    if (!!ad !== !!bd) return ad ? -1 : 1;
    var am=a.slot ? a.slot.min : 99999, bm=b.slot ? b.slot.min : 99999;
    if (am !== bm) return am-bm;
    return (a.dom || 0)-(b.dom || 0);
  }
  // DOM変化を即検知し、変化がない場合も最大200msで再評価。パネル自身の更新を除外。
  function waitChange(ms) {
    return new Promise(function(resolve) {
      var observer, timer, scheduled;
      function finish() { if(observer) observer.disconnect(); clearTimeout(timer); clearTimeout(scheduled); document.removeEventListener('visibilitychange',finish); resolve(); }
      timer=setTimeout(finish,ms);document.addEventListener('visibilitychange',finish);
      if(typeof MutationObserver !== 'undefined') {
        observer=new MutationObserver(function(records) {
          if (!scheduled && records.some(function(r) { return !own(r.target.nodeType===1 ? r.target : r.target.parentElement); })) {
            scheduled=setTimeout(finish,20);
          }
        });
        observer.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
      }
    });
  }
  // 販売前のみ、同一オリジンへのHEADを同一タブ・イベントにつき最大1回。失敗時は端末時計へ。
  // Dateは秒精度なので+0.5秒を中心とする推定値。ネットワーク遅延の大きい標本は採用しない。
  var offsetMs=0, clockSynced=false, clockAnchorWall=Date.now(), clockAnchorMono=performance.now();
  function serverNow() { return clockAnchorWall+offsetMs+(performance.now()-clockAnchorMono); }
  async function syncClock(code) {
    var k='lp_clock_v131_'+code, cached=storeGet(k);
    if(cached) {
      try { var c=JSON.parse(cached); if (Math.abs(Date.now()-c.at)<900000 && Number.isFinite(c.offset)) { offsetMs=c.offset;clockSynced=true; } } catch(e) {}
      return;
    }
    if (!storeSet(k,'attempted') || typeof fetch!=='function' || typeof AbortController==='undefined') return;
    var controller=new AbortController(), start=Date.now(), mono=performance.now();
    var timer=setTimeout(function(){controller.abort();},1000);
    try {
      var res=await fetch(location.href,{method:'HEAD',cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal});
      var rtt=performance.now()-mono, date=Date.parse(res.headers.get('Date') || '');
      if (res.ok && rtt<=1000 && Number.isFinite(date) && Number(res.headers.get('Age') || '0')===0) {
        var offset=date+500-(start+rtt/2);
        if(Math.abs(offset)<=86400000) {
          offsetMs=offset;clockSynced=true;
          storeSet(k,JSON.stringify({at:Date.now(),offset:offset}));
          log('サーバーDateによる時計補正（推定 '+Math.round(offset)+'ms、RTT '+Math.round(rtt)+'ms）');
          return;
        }
      }
    } catch(e) {} finally { clearTimeout(timer); }
    log('サーバー時計を取得できないため端末時計（JST換算）で待機します');
  }

  // 表示テキストでクリック対象を探す（ボタン/a/submit/input）
  function findClickable(texts, root) {
    root = root || document;
    var els = root.querySelectorAll('a,button,input[type="submit"],input[type="button"],[role="button"]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!isVisible(el)) continue;
      if (el.closest && el.closest('#lp-auto-panel')) continue;
      var t = elText(el);
      if (!t || /ログイン|新規会員/.test(t)) continue;
      for (var j = 0; j < texts.length; j++) {
        if (t.indexOf(texts[j]) !== -1) return el;
      }
    }
    return null;
  }
  // ---------- パネル ----------
  var panel, logBox, statusEl, toggleBtn, cancelEpoch=0, cfgQueue=Promise.resolve();
  function buildPanel() {
    if (document.getElementById('lp-auto-panel')) return;
    panel = document.createElement('div');
    panel.id = 'lp-auto-panel';
    panel.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483647;' +
      'background:#fff;border:2px solid #e60012;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.25);' +
      'font-size:12px;line-height:1.5;color:#222;width:280px;padding:8px 10px;font-family:sans-serif;';
    panel.innerHTML =
      '<div style="font-weight:bold;">🎫 LivePocket 自動申込 <span style="color:#888;font-weight:normal;">v' + VERSION + '</span></div>' +
      '<div id="lp-auto-status" style="margin:4px 0;">待機中…</div>' +
      '<div style="display:flex;gap:6px;margin:4px 0;">' +
      '<button id="lp-auto-toggle" style="flex:1;padding:4px 6px;cursor:pointer;">自動申込：ON</button>' +
      '<button id="lp-auto-run" style="flex:1;padding:4px 6px;cursor:pointer;">今すぐ申込</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;margin:4px 0;">' +
      '<button id="lp-auto-copy" style="flex:1;padding:3px 6px;cursor:pointer;">ログをコピー</button>' +
      '<button id="lp-auto-clear" style="flex:1;padding:3px 6px;cursor:pointer;">ログ消去</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;margin:4px 0;align-items:center;">' +
      '<input id="lp-auto-prefer" type="text" placeholder="優先キーワード（例：ST38）" style="flex:1;padding:3px 6px;min-width:0;">' +
      '<button id="lp-auto-prefer-save" style="padding:3px 8px;cursor:pointer;">保存</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;margin:4px 0;align-items:center;">' +
      '<input id="lp-auto-time" type="text" placeholder="希望時間（例：10:00,11:00 空欄=空き最速）" style="flex:1;padding:3px 6px;min-width:0;">' +
      '<button id="lp-auto-time-save" style="padding:3px 8px;cursor:pointer;">保存</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;margin:4px 0;align-items:center;">' +
      '<input id="lp-auto-reception" type="text" placeholder="受付指定（任意・日付や受付名）" style="flex:1;padding:3px 6px;min-width:0;">' +
      '<button id="lp-auto-reception-save" style="padding:3px 8px;cursor:pointer;">保存</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;margin:4px 0;align-items:center;">' +
      '<input id="lp-auto-webhook" type="password" placeholder="Discord Webhook（任意・通知用）" style="flex:1;padding:3px 6px;min-width:0;">' +
      '<button id="lp-auto-webhook-save" style="padding:3px 8px;cursor:pointer;">保存</button>' +
      '</div>' +
      '<div style="margin:4px 0;"><label><input type="checkbox" id="lp-auto-retry-slots"> 次枠への切替を許可（最大2枠）</label></div>' +
      '<div style="display:flex;gap:6px;margin:4px 0;">' +
      '<button id="lp-auto-export" style="flex:1;padding:3px 6px;cursor:pointer;">申込記録CSVコピー</button>' +
      '<button id="lp-auto-unknown-clear" style="flex:1;padding:3px 6px;cursor:pointer;">不明記録を消す</button>' +
      '</div>' +
      '<pre id="lp-auto-log" style="max-height:120px;overflow:auto;background:#f6f6f6;' +
      'margin:4px 0 0;padding:4px;white-space:pre-wrap;word-break:break-all;"></pre>';
    document.body.appendChild(panel);
    logBox = document.getElementById('lp-auto-log');
    statusEl = document.getElementById('lp-auto-status');
    toggleBtn = document.getElementById('lp-auto-toggle');
    toggleBtn.addEventListener('click', async function () {
      cancelEpoch++;
      var cfg = await changeCfg(function(c){c.on=!c.on;});
      setStatus(cfg.on ? '自動申込ON' : '自動申込OFF（手動のみ）');
      toggleBtn.textContent = '自動申込：' + (cfg.on ? 'ON' : 'OFF');
      log('自動申込を' + (cfg.on ? 'ON' : 'OFF') + 'にしました');
      if (cfg.on) runFlow('手動ON');
    });
    document.getElementById('lp-auto-run').addEventListener('click', function () { runFlow('手動実行'); });
    document.getElementById('lp-auto-copy').addEventListener('click', function () {
      var t = logs.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(t).then(function () { log('ログをコピーしました'); });
      } else {
        var ta = document.createElement('textarea');
        ta.value = t; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); document.body.removeChild(ta);
        log('ログをコピーしました');
      }
    });
    document.getElementById('lp-auto-clear').addEventListener('click', function () {
      logs = []; renderLog(); log('ログを消去しました');
    });
    var preferInput = document.getElementById('lp-auto-prefer');
    loadCfg().then(function (c) { if (preferInput && c.prefer) preferInput.value = c.prefer; });
    document.getElementById('lp-auto-prefer-save').addEventListener('click', async function () {
      var cfg = await changeCfg(function(c){c.prefer=(preferInput.value || '').trim();});
      log(cfg.prefer ? ('優先キーワードを保存しました：' + cfg.prefer) : '優先キーワードを消去しました');
    });
    var timeInput = document.getElementById('lp-auto-time');
    loadCfg().then(function (c) { if (timeInput && c.timePrefer) timeInput.value = c.timePrefer; });
    document.getElementById('lp-auto-time-save').addEventListener('click', async function () {
      var list = parseTimeList(timeInput.value);
      var cfg = await changeCfg(function(c){c.timePrefer=list.join(',');});
      timeInput.value = cfg.timePrefer;
      log(list.length ? ('希望時間を保存しました：' + list.join(' → ') + '（空きが無ければ空いてる最速枠で申し込みます）') : '希望時間を消去しました（空いてる一番早い時間枠で申し込みます）');
    });
    var receptionInput = document.getElementById('lp-auto-reception');
    loadCfg().then(function(c){if(c.reception) receptionInput.value=c.reception;});
    document.getElementById('lp-auto-reception-save').addEventListener('click',async function(){
      var c=await changeCfg(function(cfg){cfg.reception=norm(receptionInput.value);});
      log(c.reception ? '受付指定を保存しました：'+c.reception : '受付指定を消去しました');
    });
    var retryInput=document.getElementById('lp-auto-retry-slots');
    loadCfg().then(function(c){retryInput.checked=c.retrySlots!==false;});
    retryInput.addEventListener('change',async function(){
      var c=await changeCfg(function(cfg){cfg.retrySlots=retryInput.checked;});
      log(c.retrySlots?'次枠への切替を許可しました（最大2枠）':'次枠への切替を停止しました（1枠のみ）');
    });
    var webhookInput = document.getElementById('lp-auto-webhook');
    loadCfg().then(function (c) { if (webhookInput && c.webhook) webhookInput.placeholder = 'Discord Webhook（保存済み）'; });
    document.getElementById('lp-auto-webhook-save').addEventListener('click', async function () {
      var cfg=await changeCfg(function(c){c.webhook=(webhookInput.value || '').trim();});
      webhookInput.value = '';
      webhookInput.placeholder = cfg.webhook ? 'Discord Webhook（保存済み）' : 'Discord Webhook（任意・通知用）';
      log(cfg.webhook ? 'Discord Webhookを保存しました' : 'Discord Webhookを消去しました');
    });
    document.getElementById('lp-auto-export').addEventListener('click', async function () {
      var rows = ['eventCode,状態,日時'];
      try {
        var keys = GM.listValues ? await GM.listValues() : [];
        for (var i = 0; i < keys.length; i++) {
          if (keys[i].indexOf(DONE_PREFIX) === 0) rows.push(keys[i].slice(DONE_PREFIX.length) + ',申込済み,' + (await GM.getValue(keys[i], '')));
          if (keys[i].indexOf(UNKNOWN_PREFIX) === 0) rows.push(keys[i].slice(UNKNOWN_PREFIX.length) + ',完了不明,' + (await GM.getValue(keys[i], '')));
        }
      } catch (e) {}
      var t = rows.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(t);
      log('申込記録CSVをコピーしました（' + (rows.length - 1) + '件）');
    });
    document.getElementById('lp-auto-unknown-clear').addEventListener('click', async function () {
      var code = eventCode() || activeCode();
      if(running || !code) {log('動作中またはイベント不明のため不明記録を消去できません');return;}
      if(!window.confirm('申込履歴を確認し、未申込と確認できた場合のみ消去してください。消去しますか？')) return;
      try {await GM.deleteValue(UNKNOWN_PREFIX+code);log('このイベントの完了不明記録を消しました');} catch(e){log('不明記録の消去に失敗しました');}
    });
    // ドラッグで移動
    var head = panel.firstElementChild;
    head.style.cursor = 'move';
    head.addEventListener('pointerdown', function (e) {
      var sx = e.clientX, sy = e.clientY;
      var r = panel.getBoundingClientRect();
      var ox = sx - r.left, oy = sy - r.top;
      function mv(ev) {
        panel.style.right = 'auto'; panel.style.bottom = 'auto';
        panel.style.left = Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - ox)) + 'px';
        panel.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - oy)) + 'px';
      }
      function up() { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      e.preventDefault();
    });
  }
  function renderLog() { if (logBox) { logBox.textContent = logs.join('\n'); logBox.scrollTop = logBox.scrollHeight; } }
  function setStatus(s) { if (statusEl) statusEl.textContent = s; }

  // ---------- 設定・完了記録 ----------
  async function loadCfg() {
    try {
      var raw = await GM.getValue(CFG_KEY, '');
      if (raw) {
        var c = JSON.parse(raw);
        if (typeof c.on === 'boolean') return c;
      } else return { on: true, qty: '1' };
    } catch(e) {}
    return {on:false, qty:'1',invalid:true}; // 設定破損/読み込み失敗時は停止
  }
  function changeCfg(fn) {
    var work=cfgQueue.then(async function(){ var c=await loadCfg(); fn(c); await GM.setValue(CFG_KEY,JSON.stringify(c)); return c; });
    cfgQueue=work.catch(function(e){log('設定保存に失敗しました：'+e.message);});
    return work;
  }
  function activeCode() {
    if (!/^\/(?:purchase\/(?:confirm|complete)|complete)(?:\/|$)/.test(location.pathname)) return null;
    var code=storeGet('lp_active_event'), at=Number(storeGet('lp_active_at') || 0);
    return code && Date.now()-at>=0 && Date.now()-at<30*60000 ? code : null;
  }
  function rememberEvent(code) {
    if (!code) return;
    if (storeGet('lp_active_event') && storeGet('lp_active_event')!==code) {
      try {sessionStorage.removeItem('lp_active_reception');sessionStorage.removeItem('lp_tickets_url');sessionStorage.removeItem('lp_chosen_label');} catch(e){}
    }
    storeSet('lp_active_event',code);storeSet('lp_active_at',String(Date.now()));
    var r=location.pathname.match(/\/receptions\/([^/]+)/);
    if(r) storeSet('lp_active_reception',r[1]);
  }
  async function isDone(code) { return !!(code && await GM.getValue(DONE_PREFIX+code,'')); }
  async function isUnknown(code) { return !!(code && await GM.getValue(UNKNOWN_PREFIX+code,'')); }
  async function markDone(code) {
    if(!code) return;
    await GM.setValue(DONE_PREFIX+code,new Date().toISOString());
    await GM.deleteValue(UNKNOWN_PREFIX+code);
  }
  async function markUnknown(code) {
    if(!code) throw Error('イベントを特定できないため送信しません');
    var value=new Date().toISOString();
    await GM.setValue(UNKNOWN_PREFIX+code,value);
    if(await GM.getValue(UNKNOWN_PREFIX+code,'')!==value) throw Error('完了不明記録の書き込み確認に失敗しました');
    return value;
  }

  async function notify(kind, msg) {
    try {
      var cfg = await loadCfg();
      if (!cfg.webhook) return;
      var body = JSON.stringify({ content: '🎫 LivePocket ' + kind + '：' + msg + ' ' + location.href });
      if (typeof GM !== 'undefined' && GM.xmlHttpRequest) {
        GM.xmlHttpRequest({ method: 'POST', url: cfg.webhook, headers: { 'Content-Type': 'application/json' }, data: body });
      } else if (window.fetch) {
        fetch(cfg.webhook, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/json' }, body: body });
      }
    } catch (e) {}
  }
  function needsManualReason() {
    var t = pageText();
    var serialInputs = Array.from(document.querySelectorAll('input[type="text"],input:not([type])')).filter(function(el){return rendered(el)&&!el.disabled;});
    if (/シリアルコード|シリアルナンバー/.test(t) && serialInputs.length) return 'シリアルコード入力が必要です';
    if (/認証コード/.test(t) && /\/login/.test(location.pathname)) return 'メール認証コードの入力が必要です';
    if (Array.from(document.querySelectorAll('iframe[src*="challenges.cloudflare.com"],iframe[src*="hcaptcha"],iframe[src*="recaptcha"],.g-recaptcha,.h-captcha,.cf-turnstile')).some(function(el){return !own(el);})) return 'CAPTCHA／Cloudflare確認が必要です';
    return null;
  }
  function agreementLabel(cb) {
    var lbs=Array.from(cb.labels || []);
    var label=norm(lbs.map(function(l){return l.innerText || '';}).join(' '));
    if(!label) {
      var p=cb.parentElement;
      for(var i=0;p && i<2;i++,p=p.parentElement) {
        if(p.querySelectorAll('input,select,textarea').length!==1) break;
        var t=siteText(p);
        if(t && t.length<=250){label=t; if(/同意|利用規約|注意事項|確認しました/.test(t)) break;}
      }
    }
    return label;
  }
  function agreementBoxes() {
    return Array.from(document.querySelectorAll('input[type="checkbox"]')).filter(function(el){
      return !own(el) && (rendered(el) || Array.from(el.labels || []).some(rendered)) && /同意|利用規約|注意事項|確認しました/.test(agreementLabel(el));
    });
  }
  function confirmExtraInputs() {
    var agrees=agreementBoxes();
    return Array.from(document.querySelectorAll('input,select,textarea,[contenteditable="true"]')).filter(function(el){
      if(own(el) || el.matches(':disabled') || /^(hidden|submit|button|reset|image)$/.test(el.type || '')) return false;
      if(!rendered(el) && !Array.from(el.labels || []).some(rendered) && !el.required) return false;
      return agrees.indexOf(el)===-1;
    }).map(function(el){return el.type || el.tagName.toLowerCase();});
  }
  function isLoginPage() {
    if(/\/(?:login|sign_in)(?:\/|$)/.test(location.pathname)) return true;
    return Array.from(document.querySelectorAll('input[type="password"]')).some(rendered) && /ログイン|login/i.test(pageText());
  }
  function statusText(pattern) {
    return Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,p,div,span,li,td,[role="alert"],[role="status"]')).some(function(el){
      var raw=norm(el.textContent || '');
      return raw.length<=120 && pattern.test(raw) && rendered(el) && pattern.test(siteText(el));
    });
  }
  function alreadyAppliedText() {
    return statusText(/^(?:(?:このイベントは|こちらは)?(?:お?申込済み?|お?申込み済み?)(?:です)?|すでに申込(?:み済みです|まれています)|既に申込(?:み済みです|まれています)|抽選待ち)[。！!]?$/);
  }
  function isCompletePage() {
    return /\/purchase\/complete(?:\/|$)/.test(location.pathname) ||
      (/^\/e\/[^/]+(?:\/[^/]+)*\/complete\/?$/.test(location.pathname)) ||
      (/^\/complete\/?$/.test(location.pathname) && !!activeCode()) ||
      statusText(/^(?:お?申込が完了しました|お?申込みが完了しました|応募が完了しました|申込を受け付けました|ご応募ありがとうございました|購入が完了しました)[。！!]?$/);
  }
  // 「合計」ラベルと、同じ行/隣接する金額だけを照合。欠落・矛盾・複数金額は不明として停止。
  function totalYen() {
    var vals=[], ambiguous=false;
    var label='(?:お支払い|お支払|支払い|支払|ご購入|購入)?(?:総合計|合計)(?:金額|額)?(?:\\s*[（(]税込[）)])?';
    var labelOnly=new RegExp('^'+label+'\\s*[:：]?\\s*$');
    var row=new RegExp('^'+label+'\\s*[:：]?\\s*(.+)$');
    function money(t) {
      t=half(norm(t)).replace(/￥/g,'¥');
      var m=t.match(/^(?:¥\s*([\d,]+)|([\d,]+)\s*円)(?:\s*[（(]税込[）)])?$/);
      if(!m) return null;
      var n=Number((m[1] || m[2]).replace(/,/g,''));
      return Number.isSafeInteger(n) && n>=0 ? n:null;
    }
    function add(t) {var n=money(t); if(n!==null) vals.push(n); else if (/¥|￥|円/.test(t)) ambiguous=true;}
    var nodes=document.querySelectorAll('body *');
    for(var i=0;i<nodes.length;i++) {
      var el=nodes[i],raw=norm(el.textContent || ''); if(!raw || raw.length>150 || !/合計/.test(raw) || /^(SCRIPT|STYLE|OPTION)$/.test(el.tagName) || !rendered(el)) continue;
      var t=siteText(el); if(!t || t.length>120) continue;
      var m=t.match(row);
      if(m && !labelOnly.test(t)) {
        // 親の集約テキストが複数行を含む場合は子の行を優先。
        if(money(m[1])!==null) add(m[1]);
        else if(el.children.length===0 || el.matches('tr,dt,dd')) add(m[1]);
      }
      if(labelOnly.test(t)) {
        var next=el.nextElementSibling;
        if(next && rendered(next)) add(siteText(next));
      }
    }
    if(ambiguous || !vals.length || vals.some(function(v){return v!==vals[0];})) return null;
    return vals[0];
  }

  var APPLY_TEXTS=['チケットを申込む','チケットを申し込む','チケットを購入する','抽選に申し込む','申込む','申し込む','受付へ'];
  function applyControl(el) {
    if(own(el)) return false;
    var t=elText(el);
    if(!APPLY_TEXTS.some(function(x){return t===x || (x.length>5 && t.indexOf(x)===0);})) return false;
    if(/ログイン|新規会員|申込済|申込内容|キャンセル|変更/.test(t)) return false;
    if(el.tagName==='A') {
      var href=el.getAttribute('href') || '';
      if(href && href[0]!=='#' && !/^javascript:/i.test(href)) {
        try {var u=new URL(href,location.href); if(u.origin!==location.origin || !u.pathname.startsWith('/e/'+eventCode()+'/receptions/')) return false;} catch(e){return false;}
      }
    }
    return true;
  }
  function allApply() {
    return Array.from(document.querySelectorAll('a,button,input[type="submit"],input[type="button"],[role="button"]')).filter(applyControl);
  }
  function receptionBlock(btn, all) {
    var best=null;
    for(var n=btn.parentElement, up=0;n && n!==document.body && up<9;n=n.parentElement,up++) {
      if(all.filter(function(b){return n.contains(b);}).length!==1) break;
      var t=siteText(n), hs=n.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],summary');
      if(t.length>2400) break;
      if(n.matches('section,article,[data-reception-id]') || /(^|[\s_-])reception[-_ ]?(item|card|row)([\s_-]|$)/i.test(String(n.className||''))) return n;
      // 上位に他受付の見出しが増えたら混ぜない。
      if(best && hs.length>best.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],summary').length) break;
      if(/販売受付期間|受付期間|販売前|販売中|受付中|先着|抽選/.test(t) || hs.length) best=n;
    }
    return best;
  }
  function removeSaleText(t) {
    return half(t).replace(/(?:販売受付期間|受付期間|販売期間)\s*[:：]?\s*\d{4}年\d{1,2}月\d{1,2}日[^0-9]{0,20}\d{1,2}:\d{2}(?:\s*[〜～~-]\s*(?:\d{4}年\d{1,2}月\d{1,2}日[^0-9]{0,20})?\d{1,2}:\d{2})?/g,'');
  }
  function receptionData(btn,all,dom,prefs) {
    var block=receptionBlock(btn,all), txt=block?siteText(block):'';
    var headings=block ? Array.from(block.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],summary')).filter(rendered).map(elText).map(removeSaleText) : [];
    var title=headings.join(' '), eventText=removeSaleText(txt), sale=parseSaleStart(txt);
    // 個別見出しの開始時刻を優先。本文の終了時刻を希望枠と誤認しない。
    var inheritedDate=dateKey(title), slots=headings.map(slotInfo).filter(Boolean);
    if(!slots.length){
      var tm=slotInfo(eventText);if(tm) slots.push(tm);
    }
    slots.forEach(function(t){if(!t.dayKey && inheritedDate)t.dayKey=inheritedDate;});
    slots.sort(function(a,b){return slotCompare({slot:a},{slot:b},prefs);});
    var timing=slots[0] || ((dateKey(title)||dateKey(eventText)) ? {dayKey:dateKey(title)||dateKey(eventText),start:'',min:99999}:null);
    return {btn:btn,block:block,txt:txt,title:title,sale:sale,slot:timing,dom:dom};
  }
  function nextSale(dates) {
    var now=serverNow();
    dates=dates.filter(Boolean).sort(function(a,b){return a-b;});
    return dates.find(function(d){return +d>=now-15*60000;}) || dates[dates.length-1] || null;
  }
  function chooseReception(cfg) {
    var all=allApply(),prefs=parseTimeList(cfg.timePrefer);
    var records=all.map(function(b,i){return receptionData(b,all,i,prefs);}), selected=records;
    if(cfg.reception) selected=selected.filter(function(r){return r.txt.indexOf(cfg.reception)!==-1;});
    if(cfg.prefer && !cfg.reception && selected.length>1) {
      var kw=selected.filter(function(r){return r.txt.indexOf(cfg.prefer)!==-1;});
      if(kw.length) selected=kw;
    }
    var visible=selected.filter(function(r){return isVisible(r.btn);});
    if(visible.some(function(r){return /^チケットを/.test(elText(r.btn)) && r.block;})) visible=visible.filter(function(r){return r.block || /^チケットを/.test(elText(r.btn));});
    if(visible.length===1) return {btn:visible[0].btn,sale:visible[0].sale};
    if(visible.length>1) {
      if(cfg.prefer && !cfg.reception && !visible.some(function(r){return r.txt.indexOf(cfg.prefer)!==-1;})) return {ambiguous:true};
      visible.sort(function(a,b){return slotCompare(a,b,prefs);});
      if(visible.every(function(r){return !!r.slot;}) && slotCompare(Object.assign({},visible[0],{dom:0}),Object.assign({},visible[1],{dom:0}),prefs)!==0)
        return {btn:visible[0].btn,sale:visible[0].sale};
      return {ambiguous:true};
    }
    return {btn:null,sale:nextSale(selected.map(function(r){return r.sale;})),unmatched:!!cfg.reception&&!selected.length};
  }
  function expandReceptions(cfg,expanded,explicitOnly) {
    var changed=false, cands=document.querySelectorAll('button,a,[role="button"],summary');
    for(var el of cands) {
      if(!isVisible(el) || expanded.has(el) || applyControl(el)) continue;
      var t=elText(el), aria=el.getAttribute('aria-expanded');
      if(aria==='true' || (el.tagName==='SUMMARY' && el.parentElement.open)) continue;
      if(explicitOnly && aria!=='false' && el.tagName!=='SUMMARY') continue;
      if(!/(抽選|先着)/.test(t) || !/(受付|販売)/.test(t) || !/(販売中|受付中|販売前)/.test(t)) continue;
      var controlled=el.getAttribute('aria-controls'), content=controlled?document.getElementById(controlled):null;
      if(content && rendered(content)) continue;
      if(el.tagName!=='SUMMARY') {
        // 展開状態が不明な時は、その受付内の見える券種/受付ボタンがあれば押さない。
        var parent=el.closest('section,article,[data-reception-id]') || el.parentElement;
        if(parent && (allApply().some(function(b){return parent.contains(b)&&isVisible(b);}) || /\d{1,2}:\d{2}\s*[-〜～~]\s*\d{1,2}:\d{2}/.test(siteText(parent)))) continue;
      }
      if(cfg.reception && t.indexOf(cfg.reception)===-1 && !controlled && !(el.parentElement && siteText(el.parentElement).indexOf(cfg.reception)!==-1)) continue;
      expanded.add(el);changed=true;log('受付エントリを展開します');el.click();
    }
    return changed;
  }
  function hasReservationSignal() {
    return /購入処理中のチケット|仮予約(?:中|済み|しました|が(?:あります|成立|完了))|チケットを確保しました|確保済み|処理中です|処理しています|予約中/.test(pageText()) ||
      Array.from(document.querySelectorAll('[aria-busy="true"]')).some(rendered);
  }

  // ---------- 各ステップ ----------
  var running=false, stepClicked=new Set();
  function stop(status,message) {setStatus(status);log(message);}
  function clickStep(el,path) {
    if(stepClicked.has(path) || !isVisible(el) || location.pathname!==path) return false;
    stepClicked.add(path);el.click();return true;
  }
  function saleFromPage(cfg) {
    var t=pageText(), re=/(?:販売受付期間|受付期間|販売期間)\s*[:：]?\s*\d{4}年\d{1,2}月\d{1,2}日[^0-9]{0,20}\d{1,2}:\d{2}/g;
    if(cfg.reception) {
      // 指定受付の専用コンテナのみを評価する（他受付の日付を使わない）。
      var blocks=Array.from(document.querySelectorAll('section,article,[data-reception-id],div')).filter(function(n){
        var raw=norm(n.textContent || '');
        return raw.length<=2400 && raw.indexOf(cfg.reception)!==-1 && /販売受付期間|受付期間|販売期間/.test(raw) && rendered(n);
      }).filter(function(n){return !Array.from(n.children).some(function(c){
        var x=siteText(c);return x.indexOf(cfg.reception)!==-1 && /販売受付期間|受付期間|販売期間/.test(x);
      });});
      var scoped=blocks.map(function(n){return parseSaleStart(siteText(n));}).filter(Boolean);
      if(scoped.length && scoped.every(function(d){return +d===+scoped[0];})) return scoped[0];
      return null;
    }
    var matches=t.match(re) || [], dates=matches.map(parseSaleStart).filter(Boolean).sort(function(a,b){return a-b;});
    return nextSale(dates);
  }
  function collectTickets() {
    var all=Array.from(document.querySelectorAll('select')).filter(function(el){return !own(el) && rendered(el);});
    var cands=[],sold=[];
    all.forEach(function(el,i){
      var block=ticketBlock(el), idx=Array.from(el.options).findIndex(function(o){return numericOption(o)===1;});
      if(!isVisible(el) || idx<0 || isSoldOutText(block.text)) {if(block.label) sold.push(block.label);return;}
      cands.push({el:el,idx:idx,label:block.label,slot:slotInfo(block.label),dom:i});
    });
    return {all:all,cands:cands,sold:sold};
  }
  function currentQty(el) {var o=el.options[el.selectedIndex];return o && /^\d+$/.test(o.value) ? Number(o.value):null;}
  function changeQty(el,idx) {
    if(el.selectedIndex===idx) return;
    el.selectedIndex=idx;
    el.dispatchEvent(new Event('input',{bubbles:true}));
    if(el.isConnected) el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function ticketNext(chosen) {
    var texts=['チケットを申込む','チケットを申し込む','チケットを購入する','申込む','申し込む','購入手続きへ','申込手続きへ','確認画面へ'];
    var form=chosen.el.form;
    function pool(root,allowGeneric) {
      return Array.from(root.querySelectorAll('button,a,input[type="submit"],input[type="button"],[role="button"]')).filter(function(el){
        if(!isVisible(el)) return false;
        var t=elText(el);
        return texts.indexOf(t)!==-1 || (allowGeneric && /^(次へ|進む)$/.test(t));
      });
    }
    var a=form?pool(form,true):[];
    if(!a.length) a=pool(document,false);
    return a.length===1 ? a[0] : null;
  }
  function finalButton() {
    var texts=['チケットを申込む','チケットを申し込む','申込む','申し込む','申込を確定','申込を確定する','確定する','購入する','チケットを購入する','購入を確定する'];
    var a=Array.from(document.querySelectorAll('button,a,input[type="submit"],input[type="button"],[role="button"]')).filter(function(el){
      if(!isVisible(el) || texts.indexOf(elText(el))===-1) return false;
      return !/^(戻る|変更|キャンセル)$/.test(elText(el));
    });
    return a.length===1 ? a[0]:null;
  }
  async function runFlow(trigger) {
    if(running) return;
    running=true;
    var epoch=cancelEpoch, path=location.pathname, manual=trigger==='手動実行';
    function alive(){return epoch===cancelEpoch && location.pathname===path;}
    async function latest() {
      var c=await loadCfg();
      if(!alive() || c.invalid || (!c.on && !manual)) return null;
      return c;
    }
    function canceled(){stop('自動申込停止','自動申込が停止されたか、ページが変わったため処理を中断します');}
    try {
      var cfg=await loadCfg(), code=eventCode() || activeCode();
      if(eventCode()) rememberEvent(eventCode());
      // 完了ページはOFFでも記録する。イベント不明なら他イベントの記録を作らない。
      if(code && isCompletePage()) {
        await markDone(code);stop('✅ 申込完了','申込完了を確認しました（'+code+'）');
        await notify('申込完了',code);return;
      }
      if(cfg.invalid){stop('✋ 設定読込エラー','設定を読み込めないため停止します');return;}
      if(!cfg.on && !manual) {stop('自動申込OFF','自動申込OFFのため待機します');return;}
      if(isLoginPage()){stop('🔑 ログインが必要です','ログイン画面です。ログインしてからもう一度開いてください');return;}
      var reason=needsManualReason();
      if(reason){stop('✋ 手動対応が必要です',reason+'。自動では進めません');await notify('手動対応',reason);return;}
      if(code && await isDone(code)) {stop('申込済み（記録あり）','このイベントは申込済みとして記録があります。スキップします');return;}
      if(code && await isUnknown(code)) {
        stop('⚠️ 完了不明（再送しません）','送信記録があります。二重申込防止のため再送しません。申込履歴で確認してください');return;
      }
      if(stepClicked.has(path)){stop('遷移待ち','このページのボタンは既に押しました。再クリックしません');return;}
      if(!alive()){canceled();return;}
      if(code && /アクセスが集中しています|混み合っています|しばらくしてから再度/.test(pageText()) && !allApply().some(isVisible)) {
        var ck='lp_congestion_'+code, cn=Number(storeGet(ck)||0);
        if(!Number.isInteger(cn) || cn<0 || cn>=30 || !storeSet(ck,String(cn+1))) {
          stop('混雑が続いています','混雑表示の再読み込み上限（30回）または記録不能のため停止します');return;
        }
        stop('混雑中です。再読み込みします（'+(cn+1)+'回目）…','混雑表示のため2.5秒後に再読み込みします（'+(cn+1)+'/30回）');
        await sleep(2500);if(!await latest()){canceled();return;}location.reload();return;
      }

      // STEP 1: イベントページ → 受付へ
      if(/^\/e\/[^/]+\/?$/.test(path)) {
        if(alreadyAppliedText()){await markDone(code);stop('申込済みです','ページに申込済みの表示があります。スキップします');return;}
        var expanded=new WeakSet(), started=performance.now(), cfgAt=-Infinity, clockPromise=null, clockStarted=false, choice=null, countdownLogged=false;
        for(;;) {
          if(!alive()){canceled();return;}
          if(performance.now()-cfgAt>=1000) {
            cfgAt=performance.now();cfg=await latest();if(!cfg){canceled();return;}
          }
          reason=needsManualReason();if(reason){stop('✋ 手動対応が必要です',reason);return;}
          choice=chooseReception(cfg);
          // 明示された受付や時間に合う非表示受付を展開できるよう、1つずつ状態を確認。
          if(expandReceptions(cfg,expanded,!!choice.btn&&!choice.ambiguous)) {await waitChange(200);continue;}
          choice=chooseReception(cfg);
          if(choice.ambiguous) {
            stop('✋ 受付を指定してください','複数受付の対象を一意に特定できません。パネルの「受付指定」に日付または受付名を入力して保存し、今すぐ申込を押してください');return;
          }
          if(choice.btn) {
            var fresh=await latest();if(!fresh){canceled();return;}
            choice=chooseReception(fresh);
            if(!choice.btn || choice.ambiguous) continue;
            if(await isDone(code)||await isUnknown(code)){stop('申込済み／完了不明','申込記録があるため受付を押しません');return;}
            if(!alive()){canceled();return;}
            setStatus('受付へ進みます…');log('「'+elText(choice.btn)+'」を押します');
            clickStep(choice.btn,path);return;
          }
          var isPreSale=/販売前/.test(pageText()), sale=choice.sale || saleFromPage(cfg);
          if(isPreSale && sale && !clockStarted) {
            clockStarted=true;
            // 時計補正は非同期。受付出現の監視を阻害しない。
            clockPromise=syncClock(code);
          }
          var now=serverNow();
          if(sale && isPreSale && now<+sale+(clockSynced?500:0)) {
            if(!countdownLogged){countdownLogged=true;log('販売開始は '+sale.toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})+' JST です。開始まで待機します');}
            var remain=Math.max(0,Math.ceil((+sale-now)/1000));
            setStatus('⏳ 販売開始まで '+Math.floor(remain/60)+'分'+('0'+remain%60).slice(-2)+'秒');
          } else if(sale && now>=+sale && now-+sale<15*60000) {
            if(clockPromise) {await clockPromise;clockPromise=null;now=serverNow();if(now<+sale+(clockSynced?500:0)) continue;}
            var key='lp_reload_'+code, last=Number(storeGet(key)||0), wall=Date.now();
            // 同一タブで最短3秒間隔。時計変更で未来の記録になった場合は再読み込みしない。
            if(wall-last>=3000) {
              var fresh2=await latest();if(!fresh2){canceled();return;}
              if(chooseReception(fresh2).btn) continue;
              if(!storeSet(key,String(wall))){stop('再読み込み停止','再読み込み間隔を記録できないため停止します');return;}
              setStatus('販売開始直後です。再読み込みします…');
              log('受付ボタンがまだ出ていないため再読み込みします（最短3秒間隔）');
              location.reload();return;
            }
          } else if(performance.now()-started>=8000) {
            if(choice.unmatched) {stop('受付指定に一致しません','指定受付のボタン・販売時刻を特定できません。受付名や日付を確認してください');return;}
            if(/ログイン[／/]新規会員登録/.test(pageText())) {stop('🔑 ログインが必要です','受付欄がログイン表示です。先にログインしてください');return;}
            stop(isPreSale?'販売前です':'受付ボタンが見つかりません',isPreSale?'販売前表示です。開始時刻を特定できないか、15分の自動再読み込み期間が終了しました':'受付ボタンが見つかりません。売切・受付終了の可能性があります');return;
          }
          await waitChange(200);
        }
      }

      // STEP 1.5: 仮予約済み画面から確認へ（既存機能）
      if(/\/receptions\/[^/]+\/reserved(?:\/|$)/.test(path) || /購入処理中のチケットがあります/.test(pageText())) {
        var buy=findClickable(['チケットを購入する']);
        if(buy && await latest() && alive()) {log('購入処理中のチケットから確認画面へ進みます');clickStep(buy,path);return;}
        stop('✋ 手動対応が必要です','購入処理中のチケットがあります。状態を確認してください');return;
      }

      // STEP 2: 枚数選択
      if(/\/receptions\/[^/]+\/tickets(?:\/|$)/.test(path)) {
        if(!code || !storeSet('lp_tickets_url',location.href)) {stop('✋ 手動対応が必要です','イベントまたはチケットURLを記録できません');return;}
        var ticketStarted=performance.now(), data;
        do {
          if(!alive()){canceled();return;}
          data=collectTickets();
          if(data.cands.length || (data.all.length && performance.now()-ticketStarted>=1000)) break;
          await waitChange(120);
        }while(performance.now()-ticketStarted<8000);
        if(!data.cands.length) {
          stop('選べる枠・枚数がありません','選べるプルダウンがありません（全'+data.all.length+'件'+(data.sold.length?'、売切表示：'+data.sold.join(' / '):'')+'）。全枠売切・受付終了の可能性があります');return;
        }
        cfg=await latest();if(!cfg){canceled();return;}
        var prefs=parseTimeList(cfg.timePrefer), old=attempts(code), cands=data.cands, limit=cfg.retrySlots===false?1:2;
        if(cfg.prefer) {
          var kwCands=cands.filter(function(c){return c.label.indexOf(cfg.prefer)!==-1;});
          if(kwCands.length) {cands=kwCands;log('優先キーワード「'+cfg.prefer+'」の券種に絞ります（'+cands.length+'件）');}
          else if(prefs.length) {
            // 希望時間指定がある時間枠型では、保存残りの優先キーワードで止めない（v1.3.2）
            log('優先キーワード「'+cfg.prefer+'」に一致する券種がありません。希望時間の指定で進みます（キーワードが不要ならパネルで消去してください）');
          }
          else {stop('✋ 優先キーワードに一致する券種がありません','優先キーワード「'+cfg.prefer+'」に一致する空き券種がないため停止します');return;}
        }
        cands=cands.filter(function(c){return old.indexOf(selectKey(c))===-1;});
        cands.sort(function(a,b){return slotCompare(a,b,prefs);});
        if(!cands.length || old.length>=limit) {stop('✋ 試行上限です','試行済み枠または試行上限（同一タブ・受付で'+limit+'枠）のため停止します');return;}
        if(data.sold.length) log('売切枠：'+data.sold.join(' / '));
        if(cands.some(function(c){return !!c.slot;})) log('空き枠：'+cands.map(function(c){return c.label || '名称不明';}).join(' / '));
        if(prefs.length && cands.some(function(c){return !!c.slot;}) && (!cands[0].slot || prefs.indexOf(cands[0].slot.start)===-1)) log('希望時間に空きがありません。空いてる最速枠「'+cands[0].label+'」で申し込みます');
        // 既存の選択や仮予約がある場合に、勝手に解除しない。
        if(data.all.some(function(el){return currentQty(el)>0;}) || hasReservationSignal()) {
          stop('✋ 既存の選択・仮予約を確認してください','既に枚数が選択されているか確保処理の表示があるため、勝手に変更しません');return;
        }
        var signature=JSON.stringify([cfg.prefer||'',cfg.timePrefer||'',cfg.reception||'',cfg.retrySlots!==false]);
        for(var i=0;i<cands.length && attempts(code).length<limit;i++) {
          var chosen=cands[i], current=await latest();
          if(!current || JSON.stringify([current.prefer||'',current.timePrefer||'',current.reception||'',current.retrySlots!==false])!==signature){canceled();return;}
          if(await isDone(code)||await isUnknown(code)){stop('申込済み／完了不明','申込記録があるため停止します');return;}
          if(!alive() || !isVisible(chosen.el) || numericOption(chosen.el.options[chosen.idx])!==1 || isSoldOutText(ticketBlock(chosen.el).text)) continue;
          // 券種名が判別できない複数selectでは誤選択しない。
          if(data.all.length>1 && !chosen.label){stop('✋ 券種名を特定できません','複数券種のラベルとselectの対応が不明なため停止します');return;}
          if(!markAttempt(code,selectKey(chosen))){stop('✋ 試行記録を保存できません','仮予約の重複を避けるため停止します');return;}
          storeSet('lp_chosen_label',chosen.label||'');
          changeQty(chosen.el,chosen.idx);
          log('券種：'+(chosen.label||'名称不明')+'／1枚を選択しました（試行 '+attempts(code).length+'/'+limit+'）');
          var selectedAt=performance.now(), next=null;
          do {
            if(!alive()){canceled();return;}
            reason=needsManualReason();if(reason){stop('✋ 手動対応が必要です',reason);return;}
            if(chosen.el.isConnected && isVisible(chosen.el) && numericOption(chosen.el.options[chosen.el.selectedIndex])===1 && !collectTickets().all.some(function(el){return el!==chosen.el && currentQty(el)>0;})) {
              next=ticketNext(chosen);
              if(next) break;
            }
            await waitChange(100);
          }while(performance.now()-selectedAt<2500);
          if(next) {
            var ready=await latest();
            if(!ready || JSON.stringify([ready.prefer||'',ready.timePrefer||'',ready.reception||'',ready.retrySlots!==false])!==signature || !alive() || currentQty(chosen.el)!==1 || ticketNext(chosen)!==next || collectTickets().all.some(function(el){return el!==chosen.el && currentQty(el)>0;})) {canceled();return;}
            log('「'+elText(next)+'」を押します');setStatus('確認画面へ進みます…');clickStep(next,path);return;
          }
          // 候補変更は最大1回だけ。確保/処理中/DOM差し替えがある場合は触らない。
          if(attempts(code).length>=limit || !alive() || !chosen.el.isConnected || hasReservationSignal() || needsManualReason()) {
            stop('✋ 申込ボタンが有効になりません','仮予約や処理中の可能性、または試行上限のため停止します。手動で確認してください');return;
          }
          var zero=Array.from(chosen.el.options).findIndex(function(o){return numericOption(o)===0;});
          if(zero<0 || currentQty(chosen.el)!==1 || !await latest()) {stop('✋ 枚数を戻せません','選択の解除を安全に確認できないため停止します');return;}
          changeQty(chosen.el,zero);
          await sleep(350);
          if(!alive() || !chosen.el.isConnected || currentQty(chosen.el)!==0 || hasReservationSignal() ||
             collectTickets().all.some(function(el){return currentQty(el)>0;})) {
            stop('✋ 仮予約状態を確認してください','前の選択を0枚に戻せない、または予約・処理の表示があるため次の候補は試しません');return;
          }
          log('「'+chosen.label+'」のボタンが無効のままでした。0枚に戻したことを確認し、次の候補を最大1枠試します');
        }
        stop('申込ボタンが有効になりません','候補を試しても申込ボタンが有効になりませんでした。追加試行はしません');return;
      }

      // STEP 3: 確認画面
      if(/\/purchase\/confirm(?:\/|$)/.test(path)) {
        if(!code){stop('✋ イベント不明','イベントを特定できない確認画面のため送信しません');return;}
        var confirmAt=performance.now();
        do {
          if(!alive()){canceled();return;}
          reason=needsManualReason();if(reason){stop('✋ 手動対応が必要です',reason);return;}
          if(/確保したチケットが無効になりました|予定販売数終了しました|チケットを確保できませんでした|在庫がありません/.test(pageText())) {
            // 明示的に確保失敗が表示され、試行予算が残っているときだけ元の同一受付へ。
            var saved=storeGet('lp_tickets_url'), safe=false;
            try{var u=new URL(saved);safe=u.origin===location.origin && u.pathname.startsWith('/e/'+code+'/receptions/')&&/\/tickets\/?$/.test(u.pathname);}catch(e){}
            var retryCfg=await latest();
            if(safe && retryCfg && retryCfg.retrySlots!==false && attempts(code).length===1) {
              log('確保失敗が明示されたため、残り1枠の試行に限り元の枚数選択へ戻ります');location.href=saved;return;
            }
            stop('✋ 仮予約失効・確保失敗','確保失敗が表示されています。再試行可能な同一受付を確認できないため停止します');return;
          }
          var yen=totalYen();
          if(yen!==null && yen>0) {stop('⚠️ 有料（¥'+yen.toLocaleString()+'）のため停止','合計 ¥'+yen.toLocaleString()+' の有料受付です。自動では送信しません');return;}
          if(yen===null) {setStatus('合計金額の確認待ち（¥0のみ送信）');await waitChange(150);continue;}
          var extra=confirmExtraInputs();
          if(extra.length){stop('✋ 追加入力があるため停止','確認画面に追加の入力欄（'+extra.join(',')+'）があります。手動で申し込んでください');return;}
          var boxes=agreementBoxes(), checked=0;
          for(var cb of boxes) {
            if(!cb.checked && !cb.matches(':disabled')) {cb.click();if(cb.checked) checked++;}
          }
          if(checked) log('同意チェックを入れました（'+checked+'件）');
          var fin=finalButton();
          if(fin && boxes.every(function(cb){return cb.checked;})) {
            // Web Locksが利用可能なら別タブとの並行送信も抑止する。
            var submit=async function(){
              if(!await latest() || !alive()) {canceled();return;}
              if(await isDone(code)||await isUnknown(code)){stop('申込済み／完了不明','送信直前の記録照合で停止しました');return;}
              if(totalYen()!==0 || needsManualReason() || confirmExtraInputs().length || !agreementBoxes().every(function(cb){return cb.checked;}) || finalButton()!==fin) {
                stop('✋ 確認内容が変更されました','送信直前の再確認に失敗したため停止します');return;
              }
              // 先に不明記録を永続化。クリック直後の遷移・クラッシュでも再送しない。
              var marker=await markUnknown(code);
              if(!alive() || !await latest() || !alive() || totalYen()!==0 || needsManualReason() || confirmExtraInputs().length || !agreementBoxes().every(function(cb){return cb.checked;}) || finalButton()!==fin) {
                if(await GM.getValue(UNKNOWN_PREFIX+code,'')===marker) await GM.deleteValue(UNKNOWN_PREFIX+code);
                stop('✋ 送信前に停止','確認状態が変わったためクリックしませんでした');return;
              }
              setStatus('申込ボタンを押します…');log('最終ボタン「'+elText(fin)+'」を押します（完了不明記録保存済み）');
              if(!clickStep(fin,path)){stop('⚠️ 完了不明（再送しません）','クリック前後の状態が変わったため記録を保持します');return;}
              var sentAt=performance.now();
              do {
                if(isCompletePage()){
                  await markDone(code);stop('✅ 申込完了','申込完了を確認しました（'+code+'）');await notify('申込完了',code);return;
                }
                await waitChange(250);
              }while(performance.now()-sentAt<10000);
              stop('⚠️ 完了不明（再送しません）','送信後の完了を確認できませんでした。再送せず、申込履歴で確認してください');
              await notify('完了不明','送信後の完了を確認できませんでした');
            };
            if(navigator.locks && navigator.locks.request) {
              await navigator.locks.request('lp-auto-submit-'+code,{ifAvailable:true},async function(lock){
                if(!lock){stop('✋ 別タブで処理中','別タブで同一イベントの送信処理中です');return;}
                await submit();
              });
            } else {
              // Web Locks未対応でも止めない（v1.3.2）。申込済み／完了不明記録の照合はsubmit内で実施済み。
              // 同一イベントを複数タブで開いている場合だけ二重送信の恐れがあるため、1タブ運用が前提。
              log('Web Locks未対応環境です。記録照合のみで送信します（同一イベントは1タブで開いてください）');
              await submit();
            }
            return;
          }
          await waitChange(150);
        }while(performance.now()-confirmAt<20000);
        stop('確認画面で止まりました',totalYen()===null?'合計金額を一意に¥0と確認できないため送信しません':'同意チェックまたは最終ボタンを確認できませんでした');return;
      }
      stop('このページでは動作しません','対象外のページです：'+path);
    } catch(e) {stop('エラー：'+(e && e.message?e.message:e),'エラー：'+(e && e.stack?e.stack.split('\n')[0]:e));}
    finally{running=false;}
  }

  // ---------- 起動 ----------
  async function boot() {
    for (var bw = 0; bw < 50 && !document.body; bw++) await sleep(100);
    if (!document.body) return;
    try { buildPanel(); } catch (e) { try { console.log('[LP自動申込] panel error', e); } catch (e2) {} }
    var cfg = await loadCfg();
    if(toggleBtn) toggleBtn.textContent = '自動申込：' + (cfg.on ? 'ON' : 'OFF');
    log('LivePocket 自動申込 v' + VERSION + ' を読み込みました');
    await runFlow('自動');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
