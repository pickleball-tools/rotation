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
   *   redo:   [round, ...]   「戻す」で取り消した試合（最後が直前に取り消したもの）。「次の試合」で復元する
   *   timerMin: 試合時間（分）。0 = タイマーなし
   *   timer: { status: 'idle'|'run'|'pause'|'up', endAt: 終了予定時刻(ms, 計測中のみ), remain: 残り(ms, 計測中以外) }
   * }
   * 保存するのは今の練習会1回分だけ。新しく始めると上書きされ、前の記録は消える。
   */
  let state = load();
  // 設定画面を開いたときの初期値（常にこの値から始める）。試合時間は 0 = タイマーなし
  const DEFAULT_N = 5, DEFAULT_C = 1, DEFAULT_T = 0;
  const MAX_T = 10;
  const setup = { n: DEFAULT_N, c: DEFAULT_C, t: DEFAULT_T };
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
    setup.t = DEFAULT_T;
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
    // 試合時間のプルダウン（なし・1〜10分）。設定画面とメニューの両方で使う
    let t = '<option value="0">なし</option>';
    for (let m = 1; m <= MAX_T; m++) t += `<option value="${m}">${m}分</option>`;
    $('tSelect').innerHTML = t;
    $('menuTSelect').innerHTML = t;
  })();

  function renderSetup() {
    $('nSelect').value = String(setup.n);
    $('tSelect').value = String(setup.t);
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
  $('tSelect').addEventListener('change', (e) => { setup.t = +e.target.value; });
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
  $('setupBack').addEventListener('click', () => resumeGame());

  $('startBtn').addEventListener('click', () => {
    if (courtShortage(setup.n, setup.c)) return;
    const players = [];
    for (let i = 1; i <= setup.n; i++) players.push({ id: i, active: true, joinedAt: 0 });
    // 前の記録はここで丸ごと置き換える（確認なし）
    state = { v: 1, courts: setup.c, nextId: setup.n + 1, players, rounds: [], timerMin: setup.t };
    state.rounds.push(S.generateRound(state.players, state.rounds, state.courts));
    resetTimer();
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
    renderTimer();
  }

  // 「戻す」で取り消した試合が、今の参加者・コート数でもそのまま使えるか
  function fitsNow(round) {
    const act = activePlayers();
    const ids = new Set(act.map((p) => p.id));
    const inRound = [];
    round.courts.forEach((c) => inRound.push(...c.top, ...c.bottom));
    inRound.push(...round.rest);
    return round.courts.length === S.usableCourts(act.length, state.courts)
      && inRound.length === ids.size && inRound.every((id) => ids.has(id));
  }

  function goNext() {
    if (courtShortage(activePlayers().length, state.courts)) return false;
    let r;
    const redo = state.redo || [];
    if (redo.length && fitsNow(redo[redo.length - 1])) {
      r = redo.pop(); // 「戻す」で取り消した試合をそのまま復元する
    } else {
      state.redo = []; // メンバーやコート数が変わって使えないときは捨てて、新しく組み合わせる
      r = S.generateRound(state.players, state.rounds, state.courts);
    }
    if (!r) return false;
    state.rounds.push(r);
    justAdded = null;
    resetTimer(); // 組み合わせが変わったらタイマーは待機に戻す（自動では開始しない）
    save();
    renderGame(true);
    return true;
  }
  $('nextBtn').addEventListener('click', goNext);

  // 1つ前に戻す：試合の結果だけを戻す（メンバーの変更はそのまま）
  $('undoBtn').addEventListener('click', () => {
    if (state.rounds.length <= 1) return;
    // 取り消した試合は捨てずに取っておき、「次の試合」で同じ組み合わせを復元する
    if (!state.redo) state.redo = [];
    state.redo.push(state.rounds.pop());
    resetTimer();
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

  /* ---------- 試合タイマー ---------- */
  const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/></svg>';
  const ICON_BELL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
  const LAST_MS = 60 * 1000; // 残りこの時間を切ったら色を変える
  let tickId = null;
  let audioCtx = null;
  let wakeLock = null;
  let alarmId = null;

  const timerOn = () => !!(state && state.timerMin > 0);
  const totalMs = () => state.timerMin * 60 * 1000;

  function resetTimer() {
    state.timer = { status: 'idle', remain: (state.timerMin || 0) * 60 * 1000 };
    $('upModal').hidden = true;
    stopTick();
    stopAlarm();
    releaseWakeLock();
  }

  function remainMs() {
    const t = state.timer;
    if (!t) return 0;
    return t.status === 'run' ? Math.max(0, t.endAt - Date.now()) : t.remain;
  }

  function fmt(ms) {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function renderTimer() {
    const on = timerOn();
    const btn = $('timerBtn');
    btn.hidden = !on;
    $('timerBar').hidden = !on;
    btn.closest('.bar').classList.toggle('has-timer', on);
    if (!on) return;
    if (!state.timer) resetTimer();
    const t = state.timer;
    const ms = remainMs();
    const last = ms <= LAST_MS && t.status !== 'idle';
    btn.className = 'timer' + (t.status === 'idle' ? '' : ' ' + t.status) + (last && t.status !== 'up' ? ' last' : '');
    const icon = t.status === 'idle' ? ICON_PLAY : t.status === 'pause' ? ICON_PAUSE : t.status === 'up' ? ICON_BELL : '';
    btn.innerHTML = `${icon}<span class="t">${fmt(ms)}</span>`;
    $('timerBar').classList.toggle('last', last);
    $('timerBar').firstElementChild.style.width = (totalMs() ? (ms / totalMs()) * 100 : 0) + '%';
  }

  function startTick() {
    stopTick();
    tickId = setInterval(onTick, 250);
  }
  function stopTick() {
    if (tickId) { clearInterval(tickId); tickId = null; }
  }
  function onTick() {
    if (!state || !state.timer || state.timer.status !== 'run') { stopTick(); return; }
    if (state.timer.endAt <= Date.now()) timeUp(true);
    else renderTimer();
  }

  function timeUp(alert) {
    state.timer = { status: 'up', remain: 0 };
    save();
    stopTick();
    renderTimer();
    $('upModal').hidden = false;
    if (alert) startAlarm();
    else releaseWakeLock();
  }

  // タイムアップのお知らせ：止める操作（閉じる・次の試合へ・タイマーをタップ・リセット）をするまで繰り返す
  // 気づかない場合に備えて、小さい音から1回ごとに少しずつ大きくし、上限で止める（約15秒で上限）
  const ALARM_INTERVAL = 1000;
  const VOL_START = 0.1;   // 最初の大きさ
  const VOL_MAX = 0.9;     // 上限（1.0 を超えると音が割れるので手前で止める）
  const VOL_RAMP_RINGS = 15; // 上限に届くまでの回数
  const VOL_STEP = Math.pow(VOL_MAX / VOL_START, 1 / (VOL_RAMP_RINGS - 1));
  function startAlarm() {
    stopAlarm();
    requestWakeLock(); // 鳴っている間に画面が消えると音も止まるので、画面を消さない
    let vol = VOL_START;
    const ring = () => {
      beep(vol);
      vol = Math.min(VOL_MAX, vol * VOL_STEP);
      if (navigator.vibrate) navigator.vibrate([150, 80, 150, 80, 150]);
    };
    ring();
    alarmId = setInterval(ring, ALARM_INTERVAL);
  }
  function stopAlarm() {
    if (alarmId) { clearInterval(alarmId); alarmId = null; }
    if (navigator.vibrate) navigator.vibrate(0);
  }

  // タイムアップの音（ピピピッ 1回分）。iPhoneは最初のタップで音を出せる状態にしておく必要がある
  function unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { /* 音が出せなくても続行 */ }
  }
  function beep(vol) {
    if (!audioCtx) return;
    try {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      for (let i = 0; i < 3; i++) {
        const at = now + i * 0.16;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'square';
        osc.frequency.value = 1760;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(vol, at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.11);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(at);
        osc.stop(at + 0.12);
      }
    } catch (e) { /* 音が出せなくても続行 */ }
  }

  // 計測中だけ画面を消さない
  async function requestWakeLock() {
    try {
      if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (e) { wakeLock = null; }
  }
  function releaseWakeLock() {
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  $('timerBtn').addEventListener('click', () => {
    unlockAudio();
    const t = state.timer;
    if (t.status === 'idle' || t.status === 'pause') {
      if (t.remain <= 0) return;
      state.timer = { status: 'run', endAt: Date.now() + t.remain };
      requestWakeLock();
      startTick();
    } else if (t.status === 'run') {
      state.timer = { status: 'pause', remain: Math.max(0, t.endAt - Date.now()) };
      stopTick();
      releaseWakeLock();
    } else if (t.status === 'up') {
      resetTimer(); // 終了表示をタップしたら、同じ時間でもう一度計れる状態に戻す
    }
    save();
    renderTimer();
  });

  $('upNext').addEventListener('click', () => {
    if (goNext()) return; // 次の試合に進むとタイマーがリセットされ、音も止まる
    // 人数不足などで進めなかったときも音は止める
    $('upModal').hidden = true;
    stopAlarm();
    releaseWakeLock();
  });
  $('upClose').addEventListener('click', () => {
    $('upModal').hidden = true;
    stopAlarm();
    releaseWakeLock();
  });

  // 画面が消えた・アプリを切り替えた後に戻ってきたとき：残り時間を計算し直す
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !timerOn() || !state.timer) return;
    if (alarmId) requestWakeLock(); // 鳴り続けている間は画面を消さない
    if (state.timer.status === 'run') {
      if (state.timer.endAt <= Date.now()) timeUp(true);
      else { requestWakeLock(); startTick(); renderTimer(); }
    }
  });

  /* ---------- メニュー ---------- */
  $('menuBtn').addEventListener('click', () => {
    $('menuTSelect').value = String(state.timerMin || 0);
    $('timerReset').hidden = !timerOn();
    $('menuSheet').hidden = false;
  });
  $('menuTSelect').addEventListener('change', (e) => {
    state.timerMin = +e.target.value; // 試合の途中でも変えられる。記録は消さない
    resetTimer();
    save();
    renderTimer();
    $('timerReset').hidden = !timerOn();
  });
  $('timerReset').addEventListener('click', () => {
    resetTimer();
    save();
    renderTimer();
    $('menuSheet').hidden = true;
  });
  $('menuClose').addEventListener('click', () => { $('menuSheet').hidden = true; });
  $('menuSheet').addEventListener('click', (e) => { if (e.target === $('menuSheet')) $('menuSheet').hidden = true; });
  $('newSession').addEventListener('click', () => { $('menuSheet').hidden = true; openSetup(); });

  /* ---------- 起動 ---------- */
  // 保存してある試合の続きを表示する（計測中だったタイマーも続きから）
  function resumeGame() {
    renderGame(false);
    show('game');
    if (timerOn() && state.timer && state.timer.status === 'run') {
      if (state.timer.endAt <= Date.now()) timeUp(false);
      else { requestWakeLock(); startTick(); }
    }
  }

  // アプリを終了（スワイプで停止）してから起動したときは「新しく始める」の画面から始める。
  // 再読み込み（新しい版への自動更新など）のときは試合の続きを表示する。
  // sessionStorage はアプリを開いている間だけ残り、終了すると消えるので、これで見分ける。
  const OPEN_KEY = 'pb-rotation-open';
  let reopened = false;
  try {
    reopened = sessionStorage.getItem(OPEN_KEY) === '1';
    sessionStorage.setItem(OPEN_KEY, '1');
  } catch (e) { /* 使えないときは終了後の起動として扱う */ }

  if (state && state.timerMin === undefined) state.timerMin = 0; // タイマー追加前に保存された記録
  if (state && reopened) resumeGame();
  else openSetup(); // 前の記録は「スタート」を押すまで残る（「戻る」で続きに戻れる）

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
