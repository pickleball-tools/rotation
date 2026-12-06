(() => {
  'use strict';

  const STORE_KEY = 'pb-rotation-v1';
  const COURT_NAMES = ['A', 'B', 'C', 'D'];
  const MIN_N = 5, MAX_N = 20, MAX_ACTIVE = 20, MAX_COURTS = 4;
  const S = window.Scheduler;

  const $ = (id) => document.getElementById(id);
  const maxCourtsFor = (n) => Math.min(MAX_COURTS, Math.floor(n / 4));
  const courtLabel = (c) => COURT_NAMES.slice(0, c).join('・');

  /*
   * state = {
   *   v: 1,
   *   courts: 設定中のコート数,
   *   nextId: 次に追加する番号,
   *   players: [{ id, active, joinedAt, leftAt?, prevJoinedAt? }],
   *   rounds:  [{ courts: [{ top: [a,b], bottom: [c,d] }], rest: [...] }]   最後が表示中の試合
   * }
   * 保存するのは今の練習会1回分だけ。新しく始めると上書きされ、前の記録は消える。
   */
  let state = load();
  const DEFAULT_N = 5, DEFAULT_C = 1; // 設定画面を開いたときの初期値（常にこの値から始める）
  const setup = { n: DEFAULT_N, c: DEFAULT_C };
  let justAdded = null;

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.v === 1 && Array.isArray(s.players) && Array.isArray(s.rounds) && s.rounds.length) return s;
    } catch (e) { /* 壊れたデータは無視 */ }
    return null;
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 保存できなくても続行 */ }
  }

  const activePlayers = () => state.players.filter((p) => p.active);

  /* ---------- 画面切り替え ---------- */
  function show(id) {
    $('setup').hidden = id !== 'setup';
    $('game').hidden = id !== 'game';
  }

  /* ---------- 設定画面 ---------- */
  function openSetup() {
    setup.n = DEFAULT_N;
    setup.c = DEFAULT_C;
    $('setupBack').hidden = !state;
    renderSetup();
    show('setup');
  }

  function courtButtons(selected, n) {
    let html = '';
    for (let c = 1; c <= MAX_COURTS; c++) {
      const ng = c * 4 > n ? ' ng' : '';
      html += `<button class="opt c${c === selected ? ' on' : ''}${ng}" data-c="${c}" type="button"><span>${c}<small>面</small></span><span class="names">${courtLabel(c)}</span></button>`;
    }
    return html;
  }

  function courtShortage(n, c) {
    const max = maxCourtsFor(n);
    if (n < 4) return { text: `参加者が${n}人です。試合には4人以上必要です。`, fix: null };
    if (c > max) return { text: `${n}人では${max}面までしか使えません。コート数を${max}面に減らしてください。`, fix: max };
    return null;
  }

  function warnInner(w) {
    return `<span>${w.text}</span>${w.fix ? `<button class="fix-btn" data-fix="${w.fix}" type="button">${w.fix}面に変更</button>` : ''}`;
  }
  const warnHtml = (w) => `<div class="warn-box">${warnInner(w)}</div>`;

  function summaryHtml(n, c) {
    return `<div class="card summary">
      <div>使うコート<b>${c}面</b></div>
      <div>試合に出る人<b>${c * 4}人</b></div>
      <div>休憩<b>${n - c * 4}人</b></div>
    </div>`;
  }

  // 参加人数のプルダウン（5〜20人）
  (function buildNSelect() {
    let html = '';
    for (let n = MIN_N; n <= MAX_N; n++) html += `<option value="${n}">${n}人</option>`;
    $('nSelect').innerHTML = html;
  })();

  function renderSetup() {
    $('nSelect').value = String(setup.n);
    $('cGrid').innerHTML = courtButtons(setup.c, setup.n);
    const w = courtShortage(setup.n, setup.c);
    let info = w ? warnHtml(w) : summaryHtml(setup.n, setup.c);
    if (state) info += '<p class="note">スタートすると、今の記録は消えて新しく始まります。</p>';
    $('setupInfo').innerHTML = info;
    $('startBtn').disabled = !!w;
  }

  $('nSelect').addEventListener('change', (e) => {
    setup.n = +e.target.value;
    renderSetup();
  });
  $('cGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    setup.c = +b.dataset.c;
    renderSetup();
  });
  $('setupInfo').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fix]');
    if (!b) return;
    setup.c = +b.dataset.fix;
    renderSetup();
  });
  $('setupBack').addEventListener('click', () => { renderGame(false); show('game'); });

  $('startBtn').addEventListener('click', () => {
    if (courtShortage(setup.n, setup.c)) return;
    const players = [];
    for (let i = 1; i <= setup.n; i++) players.push({ id: i, active: true, joinedAt: 0 });
    // 前の記録はここで丸ごと置き換える（確認なし）
    state = { v: 1, courts: setup.c, nextId: setup.n + 1, players, rounds: [] };
    state.rounds.push(S.generateRound(state.players, state.rounds, state.courts));
    save();
    renderGame(true);
    show('game');
  });

  /* ---------- 試合画面 ---------- */
  function courtHtml(c, i) {
    return `<div class="court-wrap">
      <div class="court-name"><b>${COURT_NAMES[i]}</b>コート</div>
      <div class="court-area"><div class="court">
        <div class="half top"><span class="p l">${c.top[0]}</span><span class="p r">${c.top[1]}</span></div>
        <div class="net"></div>
        <div class="half bottom"><span class="p l">${c.bottom[0]}</span><span class="p r">${c.bottom[1]}</span></div>
      </div></div>
    </div>`;
  }

  function renderGame(animate) {
    const round = state.rounds[state.rounds.length - 1];
    $('roundNo').textContent = state.rounds.length;
    $('gameMeta').innerHTML = `参加 ${activePlayers().length}人<br>${state.courts}面`;

    const courts = $('courts');
    courts.dataset.count = round.courts.length;
    courts.innerHTML = round.courts.map(courtHtml).join('');
    courts.classList.remove('anim');
    if (animate) { void courts.offsetWidth; courts.classList.add('anim'); }

    const rest = $('restList');
    rest.classList.toggle('many', round.rest.length > 6);
    rest.innerHTML = round.rest.length
      ? round.rest.map((id) => `<span class="chip">${id}</span>`).join('')
      : '<span class="rest-none">なし</span>';

    const w = courtShortage(activePlayers().length, state.courts);
    $('gameWarn').hidden = !w;
    if (w) $('gameWarn').innerHTML = warnInner(w);
    $('nextBtn').disabled = !!w;
    $('undoBtn').disabled = state.rounds.length <= 1;
  }

  $('nextBtn').addEventListener('click', () => {
    if (courtShortage(activePlayers().length, state.courts)) return;
    const r = S.generateRound(state.players, state.rounds, state.courts);
    if (!r) return;
    state.rounds.push(r);
    justAdded = null;
    save();
    renderGame(true);
  });

  // 1つ前に戻す：試合の結果だけを戻す（メンバーの変更はそのまま）
  $('undoBtn').addEventListener('click', () => {
    if (state.rounds.length <= 1) return;
    state.rounds.pop();
    save();
    renderGame(true);
  });

  $('gameWarn').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fix]');
    if (!b) return;
    state.courts = +b.dataset.fix;
    save();
    renderGame(false);
  });

  /* ---------- メンバー（途中参加・離脱） ---------- */
  function renderMembers() {
    const act = activePlayers().length;
    $('memberCount').innerHTML = `参加中 <b>${act}</b>人 <span class="hint">（最大${MAX_ACTIVE}人）</span>`;
    $('memberGrid').innerHTML = state.players.map((p) =>
      `<button class="mem${p.active ? '' : ' out'}${p.id === justAdded ? ' new' : ''}" data-id="${p.id}" type="button">${p.id}<span class="st">${p.active ? (p.id === justAdded ? '追加' : '参加中') : '離脱'}</span></button>`
    ).join('');
    $('addMember').disabled = act >= MAX_ACTIVE;
    $('memberCourts').innerHTML = courtButtons(state.courts, act);
    const w = courtShortage(act, state.courts);
    $('memberInfo').innerHTML = w ? warnHtml(w) : '';
  }

  function openMembers() { renderMembers(); $('membersSheet').hidden = false; }
  function closeMembers() { $('membersSheet').hidden = true; renderGame(false); }

  $('membersBtn').addEventListener('click', openMembers);
  $('membersDone').addEventListener('click', closeMembers);
  $('membersSheet').addEventListener('click', (e) => { if (e.target === $('membersSheet')) closeMembers(); });

  $('memberGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    const p = state.players.find((x) => x.id === +b.dataset.id);
    const now = state.rounds.length; // 次に作る試合のインデックス
    if (p.active) {
      p.active = false;
      p.leftAt = now;
      p.prevJoinedAt = p.joinedAt;
    } else {
      if (activePlayers().length >= MAX_ACTIVE) return;
      p.active = true;
      // 試合を挟まずに戻した（押し間違い）なら元どおり、そうでなければ復帰として次の試合に優先して出す
      p.joinedAt = p.leftAt === now ? p.prevJoinedAt : now;
      delete p.leftAt; delete p.prevJoinedAt;
    }
    save();
    renderMembers();
  });

  $('addMember').addEventListener('click', () => {
    if (activePlayers().length >= MAX_ACTIVE) return;
    const id = state.nextId++;
    state.players.push({ id, active: true, joinedAt: state.rounds.length });
    justAdded = id;
    save();
    renderMembers();
  });

  $('memberCourts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    state.courts = +b.dataset.c; // 途中で面数を変えても記録は消さない
    save();
    renderMembers();
  });
  $('memberInfo').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fix]');
    if (!b) return;
    state.courts = +b.dataset.fix;
    save();
    renderMembers();
  });

  /* ---------- メニュー ---------- */
  $('menuBtn').addEventListener('click', () => { $('menuSheet').hidden = false; });
  $('menuClose').addEventListener('click', () => { $('menuSheet').hidden = true; });
  $('menuSheet').addEventListener('click', (e) => { if (e.target === $('menuSheet')) $('menuSheet').hidden = true; });
  $('newSession').addEventListener('click', () => { $('menuSheet').hidden = true; openSetup(); });

  /* ---------- 起動 ---------- */
  if (state) { renderGame(false); show('game'); } else { openSetup(); }

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    // 新しい版が届いたら自動で再読み込みする（進行状況は保存済みなので消えない）
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return; // 初回インストール時は再読み込みしない
      reloading = true;
      location.reload();
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
        // ホーム画面のアプリは開きっぱなしになりやすいので、前面に戻ったときにも更新を確認する
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      }).catch(() => {});
    });
  }
})();
