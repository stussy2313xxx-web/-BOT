// ==UserScript==
// @name         LivePocket 自動申込
// @namespace    uzura.livepocket.autoapply
// @version      1.1.3
// @updateURL    https://raw.githubusercontent.com/stussy2313xxx-web/-BOT/main/LivePocket_auto.user.js
// @downloadURL  https://raw.githubusercontent.com/stussy2313xxx-web/-BOT/main/LivePocket_auto.user.js
// @description  LivePocketの抽選ページを開いたら、枚数選択→確認→同意→申込まで自動で進める。申込済みはスキップ。¥0以外の有料受付は確認画面で停止。
// @author       姉川
// @match        https://livepocket.jp/*
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';

  var VERSION = '1.1.3';
  var CFG_KEY = 'lp_auto_cfg';        // {on:true, qty:'max'}
  var DONE_PREFIX = 'lp_done_';      // lp_done_<eventCode> = ISO日時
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
  function pageText() { return norm(document.body ? document.body.innerText : ''); }

  // 表示テキストでクリック対象を探す（ボタン/a/submit/input）
  function findClickable(texts, root) {
    root = root || document;
    var els = root.querySelectorAll('a,button,input[type="submit"],input[type="button"],[role="button"]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var t = norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title || '');
      if (!t) continue;
      for (var j = 0; j < texts.length; j++) {
        if (t.indexOf(texts[j]) !== -1) return el;
      }
    }
    return null;
  }
  function findAllClickable(texts, root) {
    root = root || document;
    var out = [];
    var els = root.querySelectorAll('a,button,input[type="submit"],input[type="button"],[role="button"]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var t = norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title || '');
      if (!t) continue;
      for (var j = 0; j < texts.length; j++) {
        if (t.indexOf(texts[j]) !== -1) { out.push(el); break; }
      }
    }
    return out;
  }

  // ---------- パネル ----------
  var panel, logBox, statusEl, toggleBtn;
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
      '<pre id="lp-auto-log" style="max-height:120px;overflow:auto;background:#f6f6f6;' +
      'margin:4px 0 0;padding:4px;white-space:pre-wrap;word-break:break-all;"></pre>';
    document.body.appendChild(panel);
    logBox = document.getElementById('lp-auto-log');
    statusEl = document.getElementById('lp-auto-status');
    toggleBtn = document.getElementById('lp-auto-toggle');
    toggleBtn.addEventListener('click', async function () {
      var cfg = await loadCfg();
      cfg.on = !cfg.on;
      await GM.setValue(CFG_KEY, JSON.stringify(cfg));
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
      var cfg = await loadCfg();
      cfg.prefer = (preferInput.value || '').trim();
      await GM.setValue(CFG_KEY, JSON.stringify(cfg));
      log(cfg.prefer ? ('優先キーワードを保存しました：' + cfg.prefer) : '優先キーワードを消去しました');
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
      if (raw) { var c = JSON.parse(raw); if (typeof c.on === 'boolean') return c; }
    } catch (e) {}
    return { on: true, qty: 'max' };
  }
  async function isDone(code) {
    if (!code) return false;
    try { return !!(await GM.getValue(DONE_PREFIX + code, '')); } catch (e) { return false; }
  }
  async function markDone(code) {
    if (!code) return;
    try { await GM.setValue(DONE_PREFIX + code, new Date().toISOString()); } catch (e) {}
  }

  // ---------- 判定ヘルパー ----------
  function isLoginPage() {
    return /\/login/.test(location.pathname) ||
      !!document.querySelector('input[type="password"]') && /ログイン|login/i.test(pageText().slice(0, 500));
  }
  function alreadyAppliedText() {
    var t = pageText();
    return /申込済|申込み済|申込が完了しました|申込みが完了しました|すでに申込|既に申込/.test(t);
  }
  function isCompletePage() {
    if (/\/purchase\/complete|\/complete/.test(location.pathname)) return true;
    return /申込が完了しました|申込みが完了しました|応募が完了しました|申込を受け付けました|ご応募ありがとうございました/.test(pageText());
  }
  // 確認画面の合計金額（¥0以外なら有料→停止）
  function totalYen() {
    var els = document.querySelectorAll('*');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.children.length === 0) continue;
      var t = norm(el.textContent || '');
      if (!t || t.length > 300) continue;
      if (/合計/.test(t) && /¥|円/.test(t)) {
        var m = t.match(/¥\s*([\d,]+)/);
        if (m) return parseInt(m[1].replace(/,/g, ''), 10);
      }
    }
    return null;
  }

  // ---------- 各ステップ ----------
  var running = false;
  async function runFlow(trigger) {
    if (running) return;
    running = true;
    try {
      var cfg = await loadCfg();
      if (!cfg.on && trigger !== '手動実行') { setStatus('自動申込OFF'); log('自動申込OFFのため待機します'); return; }
      var code = eventCode();
      var path = location.pathname;

      if (isCompletePage()) {
        if (code) await markDone(code);
        setStatus('✅ 申込完了');
        log('申込完了を確認しました' + (code ? '（' + code + '）' : ''));
        return;
      }
      if (isLoginPage()) {
        setStatus('🔑 ログインが必要です');
        log('ログイン画面です。ログインしてからもう一度開いてください');
        return;
      }
      if (code && await isDone(code)) {
        // イベントページが「受付中・未申込」を示している場合、記録の方が誤りなので消して進む
        var staleDone = false;
        if (/^\/e\/[^/]+\/?$/.test(path) && !alreadyAppliedText() &&
            !!findClickable(['チケットを申込む', 'チケットを申し込む'])) staleDone = true;
        if (!staleDone) {
          setStatus('申込済み（記録あり）');
          log('このイベントは申込済みとして記録があります。スキップします');
          return;
        }
        try { await GM.deleteValue(DONE_PREFIX + code); } catch (e) {}
        log('申込済み記録がありましたが、ページは受付中のため記録を消して申し込みます');
      }

      // STEP 1: イベントページ → 受付へ
      if (/^\/e\/[^/]+\/?$/.test(path)) {
        if (alreadyAppliedText()) {
          if (code) await markDone(code);
          setStatus('申込済みです');
          log('ページに申込済みの表示があります。スキップします');
          return;
        }
        // 受付中リンク/ボタンを探す（「チケットを申込む」を最優先で探し、無ければ広く探す）
        var btn = findClickable(['チケットを申込む', 'チケットを申し込む']) ||
          findClickable(['申込む', '受付へ', '抽選に申し込む']);
        if (!btn) {
          // 受付エントリが閉じているとリンクが現れない構成があるため、見出しを押して展開してから探し直す
          var head = null;
          var cands = document.querySelectorAll('button,a,[role="button"]');
          for (var h = 0; h < cands.length; h++) {
            var ht = norm(cands[h].innerText || '');
            if (/抽選/.test(ht) && /受付/.test(ht) && /販売中|受付中/.test(ht)) { head = cands[h]; break; }
          }
          if (head) {
            log('受付エントリを展開します');
            head.click();
            await sleep(900);
            btn = findClickable(['チケットを申込む', 'チケットを申し込む']) ||
              findClickable(['申込む', '受付へ', '抽選に申し込む']);
          }
        }
        if (!btn) {
          setStatus('受付ボタンが見つかりません');
          log('受付ボタンが見つかりません。受付期間外か、申込済みの可能性があります');
          return;
        }
        setStatus('受付へ進みます…');
        log('「' + norm(btn.innerText || btn.value || '') + '」を押します');
        btn.click();
        return; // 遷移後のページで再開
      }

      // STEP 1.5: 購入処理中のチケットがあるページ /e/{code}/receptions/{id}/reserved
      // 仮予約が残っていると枚数ページからここへ飛ばされる。「チケットを購入する」で確認画面へ進む。
      if (/\/receptions\/[^/]+\/reserved/.test(path) ||
          (pageText().indexOf('購入処理中のチケットがあります') !== -1 && !!findClickable(['チケットを購入する']))) {
        var buyBtn = findClickable(['チケットを購入する']);
        if (buyBtn) {
          setStatus('購入処理中のチケットから続行します…');
          log('「チケットを購入する」を押して確認画面へ進みます');
          buyBtn.click();
          return;
        }
      }

      // STEP 2: 枚数選択ページ /e/{code}/receptions/{id}/tickets
      if (/\/receptions\/[^/]+\/tickets/.test(path)) {
        try { sessionStorage.setItem('lp_tickets_url', location.href); } catch (e) {}
        // 枚数セレクトはページ側の初期化が終わるまで disabled／選択肢0のみのことがあるため、最大10秒待つ
        // 候補（1枚以上選べるセレクト）を全部集める。券種が複数ある受付でも、申し込むのは1券種だけ。
        var cands = [];
        for (var tries = 0; tries < 14 && !cands.length; tries++) {
          var allSels = document.querySelectorAll('select');
          for (var i = 0; i < allSels.length; i++) {
            if (allSels[i].disabled) continue;
            var mx = -1, mi = -1;
            for (var j = 0; j < allSels[i].options.length; j++) {
              var ov = parseInt(allSels[i].options[j].value, 10);
              if (!isNaN(ov) && ov > mx) { mx = ov; mi = j; }
            }
            if (mx > 0) cands.push({ el: allSels[i], max: mx, idx: mi });
          }
          if (!cands.length) await sleep(700);
        }
        if (!cands.length) {
          setStatus('選べる枚数がありません');
          log('枚数のプルダウンに1枚以上の選択肢が現れませんでした。売り切れ/受付終了か、初期化待ちの可能性があります');
          return;
        }
        // 優先キーワードがあれば、その語を含む一番小さい券種ブロックのセレクトを優先する
        var chosen = cands[0];
        if (cfg.prefer && cands.length > 1) {
          var bestScore = null, bestCand = null;
          for (var p = 0; p < cands.length; p++) {
            var node = cands[p].el;
            for (var up = 0; up < 8 && node; up++) {
              node = node.parentElement;
              if (!node) break;
              var tx = norm(node.innerText || '');
              if (tx.indexOf(cfg.prefer) !== -1) {
                if (bestScore === null || tx.length < bestScore) { bestScore = tx.length; bestCand = cands[p]; }
                break;
              }
            }
          }
          if (bestCand) { chosen = bestCand; log('優先キーワード「' + cfg.prefer + '」の券種を選びます'); }
          else log('優先キーワード「' + cfg.prefer + '」に一致する券種が見つからないため、先頭の券種で申し込みます');
        }
        if (cands.length > 1) log('券種が' + cands.length + '種類あります。申し込むのは1券種のみです（他は0枚にします）');
        // 選ばなかった券種は0枚に固定する（複数応募で無効になるのを防ぐ）
        for (var z = 0; z < cands.length; z++) {
          if (cands[z].el === chosen.el) continue;
          var s0 = cands[z].el;
          for (var zi = 0; zi < s0.options.length; zi++) {
            if (parseInt(s0.options[zi].value, 10) === 0) { s0.selectedIndex = zi; break; }
          }
          s0.dispatchEvent(new Event('change', { bubbles: true }));
          s0.dispatchEvent(new Event('input', { bubbles: true }));
        }
        // 選んだ券種名をログに出す
        var hn = chosen.el, headTxt = '';
        for (var hu = 0; hu < 8 && hn; hu++) {
          hn = hn.parentElement;
          if (!hn) break;
          var h3 = hn.querySelector ? hn.querySelector('h3') : null;
          if (h3) { headTxt = norm(h3.innerText); break; }
        }
        if (headTxt) log('券種：' + headTxt);
        var sel = chosen.el, bestVal = chosen.max, bestIdx = chosen.idx;
        sel.selectedIndex = bestIdx;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        log('枚数を選択しました：' + bestVal + '枚');
        // 「チケットを申込む」は枚数を選ぶまで disabled。有効化を最大10秒待つ
        var next = null;
        for (var t2 = 0; t2 < 14; t2++) {
          next = findClickable(['チケットを申込む', 'チケットを申し込む']) ||
            findClickable(['申込む', '確認', '次へ', '購入手続きへ', '申込手続きへ', '進む']);
          if (next && !next.disabled) break;
          next = null;
          await sleep(700);
        }
        if (!next) {
          setStatus('申込ボタンが有効になりません');
          log('枚数選択後のボタンが見つからないか、有効になりませんでした。手動で進めてください');
          return;
        }
        setStatus('確認画面へ進みます…');
        log('「' + norm(next.innerText || next.value || '') + '」を押します（仮予約は10分以内に完了が必要です）');
        next.click();
        return;
      }

      // STEP 3: 確認画面 /purchase/confirm
      if (/\/purchase\/confirm/.test(path)) {
        // 描画や有効化が遅れることがあるため、最大約20秒ポーリングしながら進める
        for (var s3 = 0; s3 < 28; s3++) {
          // 仮予約が失効していたら、チケット選択へ戻って自動でやり直す
          if (pageText().indexOf('確保したチケットが無効になりました') !== -1) {
            setStatus('仮予約が失効していました。やり直します');
            log('確保したチケットが無効になっていたため、チケット選択へ戻ります');
            var backBtn = findClickable(['チケットを選び直す', '選び直す', '戻る']);
            if (backBtn) { backBtn.click(); return; }
            var savedTickets = null;
            try { savedTickets = sessionStorage.getItem('lp_tickets_url'); } catch (e) {}
            if (savedTickets) { location.href = savedTickets; return; }
            history.back();
            return;
          }
          var yen = totalYen();
          if (yen !== null && yen > 0) {
            setStatus('⚠️ 有料（¥' + yen.toLocaleString() + '）のため停止');
            log('合計 ¥' + yen.toLocaleString() + ' の有料受付です。自動では申し込まず、確認画面で停止します');
            return;
          }
          // 同意チェック（未チェックのものだけ入れる）
          var boxes = document.querySelectorAll('input[type="checkbox"]');
          var checkedNow = 0, agreeLeft = 0;
          for (var c = 0; c < boxes.length; c++) {
            var cb = boxes[c];
            if (cb.disabled) continue;
            var label = '';
            if (cb.id) { var lb = document.querySelector('label[for="' + cb.id + '"]'); if (lb) label = norm(lb.innerText); }
            if (!label && cb.closest('label')) label = norm(cb.closest('label').innerText);
            if (!label) {
              // label要素と紐付いていない場合は、親要素をたどって近くの文言を使う
              var anc = cb;
              for (var au = 0; au < 4 && anc; au++) {
                anc = anc.parentElement;
                if (!anc) break;
                var at = norm(anc.innerText || '');
                if (at && at.length <= 300) { label = at; if (/同意|利用規約|注意事項|確認しました/.test(at)) break; }
              }
            }
            if (/同意|利用規約|注意事項|確認しました/.test(label) || boxes.length === 1) {
              if (!cb.checked) { cb.click(); checkedNow++; }
              if (!cb.checked) agreeLeft++;
            }
          }
          if (checkedNow) log('同意チェックを入れました（' + checkedNow + '件）');
          // 最終ボタン（同意が残っている間は押さない）
          var fin = findClickable(['チケットを申込む', 'チケットを申し込む', '申込む', '申込を確定', '確定する', '購入する']);
          if (fin && !fin.disabled && agreeLeft === 0) {
            setStatus('申込ボタンを押します…');
            log('最終ボタン「' + norm(fin.innerText || fin.value || '') + '」を押します');
            fin.click();
            // 画面遷移しない完了形式にも備えて、その場でも完了を確認する
            for (var w3 = 0; w3 < 20; w3++) {
              await sleep(500);
              if (isCompletePage()) {
                if (code) await markDone(code);
                setStatus('✅ 申込完了');
                log('申込完了を確認しました' + (code ? '（' + code + '）' : ''));
                return;
              }
            }
            return;
          }
          await sleep(700);
        }
        setStatus('確認画面で止まりました');
        log('同意チェックか最終ボタンの有効化が時間内に進みませんでした。手動で進めてください');
        return;
      }

      setStatus('このページでは動作しません');
      log('対象外のページです：' + path);
    } catch (e) {
      setStatus('エラー：' + (e && e.message ? e.message : e));
      log('エラー：' + (e && e.stack ? e.stack.split('\n')[0] : e));
    } finally {
      running = false;
    }
  }

  // ---------- 起動 ----------
  async function boot() {
    if (!document.body) return;
    try { buildPanel(); } catch (e) { try { console.log('[LP自動申込] panel error', e); } catch (e2) {} }
    var cfg = await loadCfg();
    toggleBtn.textContent = '自動申込：' + (cfg.on ? 'ON' : 'OFF');
    log('LivePocket 自動申込 v' + VERSION + ' を読み込みました');
    if (!cfg.on) { setStatus('自動申込OFF（手動のみ）'); return; }
    // ページ描画を少し待ってから実行
    await sleep(1200);
    await runFlow('自動');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
