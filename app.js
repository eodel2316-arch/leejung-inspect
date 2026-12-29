// 이정그룹 매장 점검 앱 (무드·육부·주방)
(function () {
  const CFG = window.APP_CONFIG;
  const CL = window.CHECKLISTS;
  const $app = document.getElementById('app');
  const STORES = CFG.STORES;
  const storeName = id => (STORES.find(s => s.id === id) || {}).name || id;

  // ---------- 작은 도우미 ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];
  const fmtDate = iso => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${Number(m)}월 ${Number(d)}일`; };
  const fmtDateY = iso => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${y}년 ${Number(m)}월 ${Number(d)}일`; };
  const fmtTime = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const num = n => (Math.round(n * 10) / 10).toString();
  const byName = by => by === 'hq' ? '본사 점검' : '매장 자체 점검';
  const ICON = {
    camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l1.6-2h6.8L17 8h3v11H4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="13.2" r="3.4" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.className = 'show';
    clearTimeout(t._h); t._h = setTimeout(() => { t.className = ''; }, 2800);
  }
  function go(h) { if (location.hash === h) route(); else location.hash = h; }
  let routeSeq = 0; // 화면을 옮기면 늦게 온 응답으로 다시 그리지 않음

  // ---------- 점수 ----------
  function itemScore(cl, it, st) {
    if (!st || !st.done) return null;
    if (cl.scoring === 'deduct') return Math.max(0, it.max - (st.light || 0) - 3 * (st.big || 0));
    return { full: it.max, half: it.max / 2, zero: 0 }[st.level] ?? null;
  }
  // 12-22 과장님: 주방 점검에서 중대사항(6개)이 하나라도 안 지켜지면 등급 대신 KO(점수는 그대로 −10점씩)
  const KO = { g: 'KO', label: '중대사항 위반' };
  function grade(total, pen) {
    if (pen) return KO;
    for (const [min, g, label] of CL.grades) if (total >= min) return { g, label };
    return { g: 'D', label: '개선 필요' };
  }
  function sections(cl) {
    const out = [];
    for (const it of cl.items) {
      let s = out.find(x => x.name === it.section);
      if (!s) { s = { name: it.section, items: [], max: 0 }; out.push(s); }
      s.items.push(it); s.max += it.max;
    }
    return out;
  }
  function summarize(cl, items) {
    let total = 0, done = 0; const subs = {};
    for (const sec of sections(cl)) {
      let sub = 0;
      for (const it of sec.items) { const sc = itemScore(cl, it, items[it.no]); if (sc != null) { sub += sc; done++; } }
      subs[sec.name] = sub; total += sub;
    }
    const critical = cl.scoring === 'level' ? cl.items.filter(it => it.level === '상' && itemScore(cl, it, items[it.no]) === 0).map(it => it.no) : [];
    // 주방 점검: 중대사항(crit)이 0점이면 그 항목 0점에 더해 총점에서 penalty 점을 더 뺌(스타필드 SGS 점검 방식)
    const crit0 = cl.items.filter(it => it.crit && itemScore(cl, it, items[it.no]) === 0).length;
    const penalty = (cl.penalty || 0) * crit0;
    if (penalty) total = Math.max(0, total - penalty);
    return { total, done, count: cl.items.length, subs, critical, penalty, grade: grade(total, penalty) };
  }
  const deducted = (cl, x) => cl.items.filter(it => { const v = x.items[it.no]; return v && v.score != null && v.score < it.max; });
  const openFixes = x => deducted(CL[x.type], x).filter(it => !x.items[it.no].fix).length;
  // ---------- 조치 기한(12-18 과장님 결정) ----------
  // 처음 기한 = 점검일 다음 날. 기한이 지나고 LOCK_DAYS 일이 더 지나면 조치를 못 올리고 그 점검은 최하위 등급(D)으로 봄. 기한은 본사만 바꿈
  const LOCK_DAYS = 5;
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const ymdOf = iso => { const d = new Date(iso); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const daysFrom = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
  const lockDay = x => x.dueDate ? addDays(x.dueDate, LOCK_DAYS) : null; // 이 날까지는 늦게라도 올릴 수 있음
  const isLocked = x => !!(x.dueDate && openFixes(x) && today() > lockDay(x));
  const xGrade = x => x.penalty ? KO : isLocked(x) ? { g: 'D', label: '조치 기한 지남' } : grade(x.total);
  const lateText = (x, f) => { if (!x.dueDate) return ''; const n = daysFrom(x.dueDate, ymdOf(f.at)); return n > 0 ? `기한 ${n}일 지나 올림` : '기한 안에 올림'; };
  const openText = x => { if (!x.dueDate || today() <= x.dueDate) return ''; const n = daysFrom(x.dueDate, today()); return isLocked(x) ? `기한 ${n}일 지남 · 조치 막힘` : `기한 ${n}일 지남 · ${fmtDate(lockDay(x))}까지 올리지 않으면 막힘`; };

  // ---------- 사진 ----------
  // 사진을 긴 쪽 1280px JPEG로 줄인다. 휴대폰마다 사진을 읽는 방법이 달라 차례로 시도한다.
  const isHeic = f => /hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name || '');
  let heicLib = null;
  function loadHeicLib() { // 갤럭시 '고효율 사진(HEIC)'은 크롬이 못 읽어서, 그때만 변환 도구를 받음
    if (window.heic2any) return Promise.resolve();
    return heicLib || (heicLib = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
      const tm = setTimeout(() => { heicLib = null; s.remove(); rej(new Error('HEIC 변환 도구를 받지 못했습니다(신호 약함)')); }, 20000);
      s.onload = () => { clearTimeout(tm); res(); }; s.onerror = () => { clearTimeout(tm); heicLib = null; rej(new Error('HEIC 변환 도구를 받지 못했습니다')); };
      document.head.appendChild(s);
    }));
  }
  async function decode(blob) {
    if (window.createImageBitmap) { try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) { /* 다음 방법 */ } }
    return new Promise((res, rej) => {
      const i = new Image(); const u = URL.createObjectURL(blob);
      i.onload = () => { URL.revokeObjectURL(u); res(i); };
      i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('사진을 읽지 못했습니다')); };
      i.src = u;
    });
  }
  async function compress(file) {
    let img;
    try { img = await decode(file); }
    catch (e) {
      if (!isHeic(file)) throw e;
      await loadHeicLib();
      const jpg = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.8 });
      img = await decode(Array.isArray(jpg) ? jpg[0] : jpg);
    }
    const M = 1280; let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('사진 크기를 읽지 못했습니다');
    if (Math.max(w, h) > M) { const k = M / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    if (img.close) img.close();
    const out = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.72));
    if (!out) throw new Error('사진을 줄이지 못했습니다');
    return out;
  }
  // 아이폰은 화면에 붙지 않은 파일 선택 칸을 버려서 고른 사진이 사라질 수 있다 → 숨겨서 화면에 붙여 둠
  // 사진 파일들을 줄여서 휴대폰(브라우저)에 넣고 참조 목록을 돌려줌
  let shrinking = 0; // 줄이는 중인 사진 묶음 수
  let submitting = 0; // 진행 중인 제출 수(새 판이 와도 이 동안은 새로 고치지 않음)
  const sendingKeys = new Set(); // 제출 중인 초안(초안 안에 적지 않음: 앱이 꺼져도 남지 않게)
  let afterSubmit = () => {}; // 제출이 끝난 뒤 미뤄 둔 새로 고침(아래 서비스워커 부분에서 채움)
  async function ingestFiles(files) {
    const all = Array.from(files || []);
    files = all.filter(f => /^image\//.test(f.type) || isHeic(f) || /\.(jpe?g|png|gif|webp|bmp|hei[cf])$/i.test(f.name || ''));
    if (!files.length) { if (all.length) toast('사진 파일(JPG·PNG 등)만 넣을 수 있습니다. ' + (all[0].name || '') + '은(는) 사진이 아닙니다.'); return []; }
    toast(files.length > 1 ? `사진 ${files.length}장 넣는 중` : '사진 넣는 중');
    const ids = []; let bad = 0, why = '';
    shrinking++; // 줄이는 동안에는 제출을 막음(제출이 먼저 출발하면 이 사진이 기록에서 빠짐)
    try {
      for (const f of files) {
        try { ids.push(await API.putLocalPhoto(await compress(f))); }
        catch (e) { bad++; why = /[가-힣]/.test((e && e.message) || '') ? e.message : (isHeic(f) ? 'HEIC 사진을 읽지 못했습니다' : '사진 형식을 읽지 못했습니다'); }
      }
    } finally { shrinking--; }
    if (bad) toast(`사진 ${bad}장을 넣지 못했습니다(${why}). 다른 사진을 고르거나 다시 찍어 주세요.`);
    else toast(ids.length > 1 ? `사진 ${ids.length}장을 넣었습니다.` : '사진을 넣었습니다.');
    return ids;
  }
  const IMG_TYPES = ['Files', 'text/uri-list', 'text/html'];
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).some(t => IMG_TYPES.includes(t));
  // 끌어다 놓기·붙여넣기 내용에서 사진 파일을 꺼냄. 파일이 없으면 그림 주소를 받아 와 파일로 만듦.
  function grabTransfer(dt) { // 이벤트 안에서 바로 읽어야 하는 것만 먼저 꺼냄
    const files = Array.from(dt.files || []);
    if (!files.length) for (const it of Array.from(dt.items || [])) if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); }
    let html = '', uri = '';
    try { html = dt.getData('text/html') || ''; uri = dt.getData('text/uri-list') || ''; } catch (e) { /* 무시 */ }
    return { files, html, uri };
  }
  async function transferToFiles(g) {
    if (g.files.length) return g.files;
    const urls = [];
    const m = /<img[^>]+src=["']([^"']+)["']/i.exec(g.html); if (m) urls.push(m[1].replace(/&amp;/g, '&'));
    for (const u of g.uri.split(/\r?\n/)) if (u && !u.startsWith('#')) urls.push(u.trim());
    const out = [];
    for (const u of urls) {
      try { const b = await (await fetch(u)).blob(); if (/^image\//.test(b.type)) out.push(new File([b], 'photo', { type: b.type })); } catch (e) { /* 막힌 주소 */ }
      if (out.length) break;
    }
    return out;
  }
  async function addFromTransfer(g, onFiles) {
    const files = await transferToFiles(g);
    if (!files.length) return toast('사진을 읽지 못했습니다. 카톡 사진은 사진에서 오른쪽 클릭 → 복사한 뒤, 넣을 항목을 누르고 Ctrl+V로 붙여넣어 보세요.');
    onFiles(files);
  }
  // PC: 사진을 끌어다 놓을 자리(zone)를 정함. onDrop(files, 놓은 칸)
  function dropZone(root, selector, onDrop) {
    let cur = null;
    const mark = el => { if (cur && cur !== el) cur.classList.remove('drop-on'); cur = el; if (el) el.classList.add('drop-on'); };
    root.addEventListener('dragover', e => { if (!hasFiles(e)) return; const z = selector ? e.target.closest(selector) : root; if (!z) return mark(null); e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; mark(z); });
    root.addEventListener('dragleave', e => { if (cur && !cur.contains(e.relatedTarget)) mark(null); });
    root.addEventListener('drop', e => {
      if (!hasFiles(e)) return; const z = selector ? e.target.closest(selector) : root; mark(null);
      if (!z) return; e.preventDefault(); e.stopPropagation();
      addFromTransfer(grabTransfer(e.dataTransfer), files => onDrop(files, z));
    });
  }
  // 놓을 자리가 아닌 곳에 떨어뜨려도 브라우저가 사진을 열고 화면을 떠나지 않게
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', e => { if (hasFiles(e)) { e.preventDefault(); toast('사진은 항목 위에 놓아 주세요.'); } });
  // 복사한 사진 붙여넣기(Ctrl+V): 지금 열린 화면이 정한 곳으로 보냄
  let pasteTarget = null; // (files) => void
  document.addEventListener('paste', e => {
    if (!e.clipboardData) return;
    const g = grabTransfer(e.clipboardData);
    const looksImage = g.files.some(f => /^image\//.test(f.type)) || /<img/i.test(g.html);
    if (!looksImage) return; // 글자 붙여넣기는 그대로
    e.preventDefault();
    if (!pasteTarget) return toast('사진을 넣을 곳이 없는 화면입니다.');
    addFromTransfer(g, pasteTarget);
  });
  const isPc = window.matchMedia && matchMedia('(pointer: fine)').matches;

  // opt.camera: 카메라로 바로 찍기만(앨범 고르기 없음). 휴대폰 브라우저가 capture 를 무시해도 방금 찍은 사진(10분 안)만 받음
  function pickPhotos(opt) {
    const cam = !!(opt && opt.camera);
    return new Promise(res => {
      document.querySelectorAll('input.pick-input').forEach(x => x.remove()); // 지난번에 취소한 칸 정리
      const inp = document.createElement('input'); inp.className = 'pick-input';
      inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = !cam;
      if (cam) inp.setAttribute('capture', 'environment');
      inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
      document.body.appendChild(inp);
      inp.addEventListener('change', async () => {
        let files = Array.from(inp.files || []);
        inp.remove();
        if (cam) { const old = files.filter(f => f.lastModified && Date.now() - f.lastModified > 10 * 60e3); if (old.length) { toast('방금 찍은 사진만 올릴 수 있습니다. 카메라로 다시 찍어 주세요.'); files = files.filter(f => !old.includes(f)); } }
        res(await ingestFiles(files));
      }, { once: true });
      inp.click();
    });
  }
  async function fillPhotos(root) {
    for (const el of (root || document).querySelectorAll('img[data-ref]')) {
      if (el.getAttribute('src')) continue;
      el.src = await API.photoUrl(el.dataset.ref);
    }
  }
  function photoStrip(refs, removable) {
    if (!refs || !refs.length) return '';
    return '<div class="photos">' + refs.map(r =>
      `<span class="ph"><img data-ref="${esc(r)}" alt="점검 사진" data-act="zoom" loading="lazy">${removable ? `<button class="ph-x" data-act="delphoto" data-ref="${esc(r)}" aria-label="사진 빼기">×</button>` : ''}</span>`).join('') + '</div>';
  }
  function zoom(src) {
    const z = document.createElement('div'); z.className = 'zoom'; z.innerHTML = `<img src="${src}" alt="">`;
    z.onclick = () => z.remove(); document.body.appendChild(z);
  }
  // 한 번에 n개씩 동시에
  async function inParallel(list, n, fn) {
    const out = new Array(list.length); let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); } }));
    return out;
  }

  // ---------- 공통 틀 ----------
  function bar(title, back) {
    const s = API.session();
    const who = s ? (s.role === 'hq' ? CFG.HQ_NAME : storeName(s.storeId)) : '';
    return `<header class="bar">
      ${back ? `<button class="bar-back" data-go="${esc(back)}" aria-label="뒤로">${ICON.back}</button>` : '<img class="bar-mark" src="icons/mark-l.png" alt="">'}
      <div class="bar-t"><b>${esc(title)}</b>${who ? `<small>${esc(who)}</small>` : ''}</div>
      ${s ? '<button class="bar-out" data-act="logout">로그아웃</button>' : ''}
    </header>${API.DEMO ? '<p class="demo">시험 모드입니다. 기록이 이 휴대폰에만 저장됩니다.</p>' : ''}`;
  }

  // ---------- 로그인 ----------
  function viewLogin() {
    $app.innerHTML = `<main class="login">
        <img class="logo-h" src="icons/logo-h.png" alt="LEEJUNG GROUP · HANWOO DINING & SUPPLY">
        <h1>매장 점검</h1>
        <p class="lead">무드·육부·주방 점검을 휴대폰으로 기록합니다.</p>
        <label class="fld"><span>매장</span>
          <select id="lgStore">
            <option value="">매장을 고르세요</option>
            ${STORES.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
            <option value="HQ">${esc(CFG.HQ_NAME)}</option>
          </select></label>
        <label class="fld"><span>비밀번호</span>
          <input id="lgPw" type="password" inputmode="numeric" autocomplete="current-password"></label>
        <label class="remember"><input type="checkbox" id="lgRemember" ${localStorage.getItem('inspect.remember') === '0' ? '' : 'checked'}>
          <span>자동 로그인<small>앱을 닫았다 열어도 로그인이 유지됩니다. 여러 사람이 같이 쓰는 휴대폰이면 끄세요.</small></span></label>
        <button class="btn btn-main" id="lgBtn">들어가기</button>
        ${API.DEMO ? `<p class="hint">시험 모드 비밀번호는 매장 ${esc(CFG.DEMO_STORE_PW)}, 본사 ${esc(CFG.DEMO_HQ_PW)}입니다.</p>` : ''}
      </main>`;
    const last = localStorage.getItem('inspect.lastStore'); if (last) document.getElementById('lgStore').value = last;
    const doLogin = async () => {
      const st = document.getElementById('lgStore').value, pw = document.getElementById('lgPw').value;
      if (!st) return toast('매장을 골라 주세요.');
      const btn = document.getElementById('lgBtn'); btn.disabled = true; btn.textContent = '확인하는 중';
      const remember = document.getElementById('lgRemember').checked;
      localStorage.setItem('inspect.remember', remember ? '1' : '0');
      try { await API.login(st, pw, remember); localStorage.setItem('inspect.lastStore', st); go('#/'); }
      catch (e) { toast(e.message); btn.disabled = false; btn.textContent = '들어가기'; }
    };
    document.getElementById('lgBtn').onclick = doLogin;
    document.getElementById('lgPw').onkeydown = e => { if (e.key === 'Enter') doLogin(); };
  }

  // ---------- 첫 화면 ----------
  async function viewHome() {
    const seq = routeSeq; const s = API.session(); const hq = s.role === 'hq';
    const d = new Date();
    const curStore = () => hq ? (document.getElementById('hmStore') || {}).value : s.storeId;
    $app.innerHTML = bar(CFG.APP_NAME) + `<main class="page">
      <section class="hello">
        ${hq ? `<label class="fld fld-store"><span>점검할 매장</span>
          <select id="hmStore">${STORES.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>`
          : `<h1>${esc(storeName(s.storeId))}</h1>`}
        <p class="today">${d.getMonth() + 1}월 ${d.getDate()}일 ${DOW[d.getDay()]}요일</p>
      </section>
      <div class="starts" id="starts"></div>
      ${hq ? '<button class="btn btn-line" data-go="#/hq">전 매장 취합 보기</button>' : ''}
      <h2 class="h2">지난 점검</h2>
      <div id="recent" class="sheet rows"></div>
      <div class="account">
        <p>지금 로그인: ${esc(hq ? CFG.HQ_NAME : storeName(s.storeId))}${localStorage.getItem('inspect.session') ? '<small>자동 로그인 켜짐</small>' : '<small>앱을 닫으면 로그아웃됩니다</small>'}</p>
        <button class="btn btn-line" data-act="logout">로그아웃</button>
      </div>
    </main>`;
    const sel = document.getElementById('hmStore');
    const drawStarts = async () => {
      const sid = curStore(); const box = document.getElementById('starts'); if (!box) return;
      const parts = [];
      for (const t of ['mood', 'meat', 'kitchen']) {
        const dr = await API.loadDraft(sid + ':' + t);
        const sm = dr ? summarize(CL[t], dr.items) : null;
        parts.push(`<button class="start start-${t}" data-start="${t}">
          <span class="start-t">${hq ? esc(storeName(sid)) + ' ' : ''}${esc(CL[t].name)}</span>
          <span class="start-s">${sm && sm.done ? `${dr.date && dr.date !== today() ? esc(fmtDate(dr.date)) + '에 쓰던 점검 ' : ''}이어서 하기 <b>${sm.done}/${sm.count}</b>` : `${CL[t].items.length}개 항목`}</span>
        </button>`);
      }
      box.innerHTML = parts.join('');
      box.querySelectorAll('[data-start]').forEach(b => b.onclick = () => go('#/check/' + b.dataset.start + '/' + curStore()));
    };
    if (sel) { const l = localStorage.getItem('inspect.hqStore'); if (l) sel.value = l; sel.onchange = () => { localStorage.setItem('inspect.hqStore', sel.value); drawStarts(); }; }
    drawStarts();
    const draw = list => {
      const box = document.getElementById('recent'); if (!box || seq !== routeSeq) return;
      box.innerHTML = list && list.length ? list.slice(0, hq ? 40 : 20).map(rowCard).join('') : '<p class="empty">아직 제출한 점검이 없습니다. 위에서 점검을 시작하세요.</p>';
    };
    const cached = API.cachedList();
    if (cached) draw(cached); else document.getElementById('recent').innerHTML = '<p class="empty">불러오는 중</p>';
    try { draw(await API.list()); } catch (e) { if (!cached) { const box = document.getElementById('recent'); if (box) box.innerHTML = `<p class="err">${esc(e.message)}</p>`; } }
  }
  function gradeTile(total, cls, g0) { const g = (g0 || grade(total)).g; return `<span class="gt g${g} ${cls || ''}">${g}</span>`; }
  const gradeTileX = (x, cls) => gradeTile(x.total, cls, xGrade(x));
  function rowCard(x) {
    const open = openFixes(x);
    const flags = [!x.confirmedAt ? '<em class="flag flag-wait">점장 확인 전</em>' : '', open ? `<em class="flag flag-red">조치 ${open}건 남음${isLocked(x) ? ' · 기한 지남(D)' : ''}</em>` : ''].join('');
    return `<a class="row" href="#/r/${encodeURIComponent(x.id)}">
      ${gradeTileX(x)}
      <span class="row-m"><b>${esc(storeName(x.storeId))} ${esc(CL[x.type].name)}</b>
        <small><span>${fmtDate(x.date)}</span><span>${byName(x.by)}</span><span>${esc(x.inspector)}</span></small>
        ${flags ? `<span class="flags">${flags}</span>` : ''}</span>
      <span class="row-s">${num(x.total)}<small>점</small></span>
    </a>`;
  }

  // ---------- 점검 화면 ----------
  let D = null, saveTimer = null;
  let saveWarned = false;
  const saveFail = () => { if (!saveWarned) { saveWarned = true; toast('이 휴대폰에 점검 내용을 저장하지 못했습니다. 저장 공간을 비우거나 앱을 다시 열어 주세요.'); setTimeout(() => { saveWarned = false; }, 60000); } };
  function saveSoon() { clearTimeout(saveTimer); const d = D; saveTimer = setTimeout(() => { if (d && d === D) API.saveDraft(d.key, d).catch(saveFail); }, 300); }
  // 다른 앱으로 넘어가거나 화면을 끄면 기다리지 않고 바로 저장(휴대폰이 앱을 정리해도 마지막 입력이 남게)
  const flushDraft = () => { if (D && saveTimer) { clearTimeout(saveTimer); saveTimer = null; API.saveDraftNow(D.key, D); } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDraft(); });
  window.addEventListener('pagehide', flushDraft);
  const newId = (type, storeId) => type + '-' + today().replace(/-/g, '') + '-' + storeId + '-' + API.uid().slice(-4);
  // 사진은 찍자마자 뒤에서 올려 둔다(제출할 때 기다리지 않게)
  function uploadBg(ref, no) {
    const d = D; if (!d) return;
    API.uploadPhoto(ref, { inspectionId: d.id, storeId: d.storeId, no, kind: 'before' })
      .then(async g => {
        if (d.finished) return; // 지웠거나 이미 제출한 점검은 되살리지 않음
        d.up = d.up || {}; d.up[ref] = g;
        if (D && D.key === d.key && D.id === d.id) { D.up = D.up || {}; D.up[ref] = g; saveSoon(); return; }
        const cur = await API.loadDraft(d.key); // 다른 화면에 있으면 저장된 초안에 사진 주소만 넣음
        if (cur && cur.id === d.id) { cur.up = cur.up || {}; cur.up[ref] = g; await API.saveDraft(d.key, cur); }
      })
      .catch(() => { /* 제출할 때 다시 올림 */ });
  }
  // 사진을 줄이는 동안 화면이 바뀌었을 수 있으니, 다 줄인 뒤 같은 점검을 다시 찾아 붙임
  function attachPhotos(key0, id0, no, ids, cl) {
    if (!ids.length) return;
    if (!D || D.key !== key0 || D.id !== id0 || D.finished || sendingKeys.has(key0)) {
      ids.forEach(r => API.deleteLocalPhoto(r));
      return toast(`사진 ${ids.length}장이 들어가지 않았습니다(그사이 점검이 제출되거나 바뀜). 점검 수정에서 다시 넣어 주세요.`);
    }
    const s = st(no); s.photos = (s.photos || []).concat(ids); ids.forEach(r => uploadBg(r, Number(no)));
    const it = cl.items.find(x => String(x.no) === String(no));
    if (document.getElementById('it' + no)) { renderItem(cl, it); renderProgress(cl); }
    saveSoon();
  }

  const draftKey = (type, storeId, editId) => editId ? 'edit:' + editId : storeId + ':' + type;
  const checkPath = (type, storeId, editId) => '#/check/' + type + '/' + storeId + (editId ? '/' + encodeURIComponent(editId) : '');
  // 제출한 점검을 고치기: 저장된 답을 초안으로 되살려 같은 점검 화면에서 고친다
  async function startEdit(id) {
    const key = 'edit:' + id;
    const dr0 = await API.loadDraft(key); // 쓰던 수정 초안이 있으면 기다리지 않고 바로 엶(저장할 때 그사이 고친 사람이 있는지 저장소가 확인함)
    if (dr0) return go(checkPath(dr0.type, dr0.storeId, id));
    let x = await API.get(id, { timeout: 8000 }).catch(() => null); // 다른 사람이 올린 조치·수정을 놓치지 않게 저장소 최신본부터(느리면 8초까지만)
    if (!x) { x = API.cachedGet(id); if (x) toast('신호가 약해 이 휴대폰에 저장된 내용으로 엽니다. 최신이 아닐 수 있습니다.'); }
    if (!x) { toast('기록을 찾지 못했습니다.'); return go('#/'); }
    {
      const items = {}; const fixes = {};
      for (const [no, v] of Object.entries(x.items)) {
        items[no] = { done: true, light: v.light || 0, big: v.big || 0, level: v.level || null, note: v.note || '', photos: (v.photos || []).slice(), ...(v.edu ? { edu: true } : {}) };
        if (v.fix) fixes[no] = v.fix;
      }
      await API.saveDraft(key, { key, id: x.id, editOf: x.id, type: x.type, storeId: x.storeId, by: x.by, date: x.date, items, fixes,
        inspector: x.inspector, editedBy: localStorage.getItem('inspect.inspector') || '', notes: x.notes || '', dueDate: x.dueDate || '', origDue: x.dueDate || '',
        startedAt: x.startedAt, origTotal: x.total, up: {}, baseRev: x.editedAt || x.submittedAt });
    }
    go(checkPath(x.type, x.storeId, id));
  }

  async function viewCheck(type, storeId, editId) {
    const s = API.session();
    if (s.role === 'store' && storeId !== s.storeId) return go('#/');
    const cl = CL[type]; const key = draftKey(type, storeId, editId);
    D = await API.loadDraft(key);
    if (!D && editId) return startEdit(editId);
    if (!D) D = { key, type, storeId, by: s.role === 'hq' ? 'hq' : 'store', date: today(), items: {}, inspector: localStorage.getItem('inspect.inspector') || '', notes: '', dueDate: '', startedAt: new Date().toISOString() };
    if (!D.id) D.id = newId(type, storeId);
    D.up = D.up || {};
    // 예전에 올리다 만 사진 다시 올리기
    for (const [no, st] of Object.entries(D.items)) for (const p of (st.photos || [])) if (!D.up[p]) uploadBg(p, Number(no));
    const secs = sections(cl);
    const back = editId ? '#/r/' + encodeURIComponent(editId) : '#/';
    $app.innerHTML = bar(editId ? cl.name + ' 고치기' : cl.name, back) + `
      <div class="progress" id="prog"></div>
      <main class="page check">
        <p class="who-store">${esc(storeName(storeId))}</p>
        ${editId ? `<p class="edit-note">${fmtDateY(D.date)}에 제출한 점검을 고치는 중입니다. 다 고친 뒤 마무리에서 저장하세요.</p>` : ''}
        ${isPc ? '<p class="pc-hint">PC에서는 사진을 항목 위로 끌어다 놓거나, 카톡 등에서 사진을 복사한 뒤 넣을 항목을 누르고 Ctrl+V로 붙여넣으면 들어갑니다.</p>' : ''}
        <details class="rules"><summary>채점 방법</summary><ul>${cl.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ul></details>
        ${secs.map((sec, i) => `<section class="sec">
          <header class="sec-h"><h3>${esc(sec.name)}</h3><span id="sub${i}"></span></header>
          <div class="sheet">${sec.items.map(it => `<div class="it" id="it${it.no}"></div>`).join('')}</div>
        </section>`).join('')}
        <button class="btn btn-main" id="toFinish">마무리하기</button>
        <button class="btn btn-quiet" id="discard">${editId ? '고치기 그만두기(제출한 내용은 그대로)' : '이 점검 지우고 처음부터'}</button>
      </main>`;
    for (const it of cl.items) renderItem(cl, it);
    renderProgress(cl);
    document.getElementById('toFinish').onclick = async () => {
      clearTimeout(saveTimer); await API.saveDraft(D.key, D);
      const sm = summarize(cl, D.items);
      if (sm.done < sm.count) {
        const first = cl.items.find(it => itemScore(cl, it, D.items[it.no]) == null);
        toast(`아직 ${sm.count - sm.done}개 항목이 남았습니다.`);
        document.getElementById('it' + first.no).scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      go('#/finish/' + type + '/' + storeId + (editId ? '/' + encodeURIComponent(editId) : ''));
    };
    document.getElementById('discard').onclick = async () => {
      if (!confirm(editId ? '고친 내용을 버릴까요? 제출한 점검은 그대로 남습니다.' : '쓰던 점검을 지울까요? 되돌릴 수 없습니다.')) return;
      D.finished = true;
      for (const st of Object.values(D.items)) for (const p of (st.photos || [])) await API.deleteLocalPhoto(p);
      clearTimeout(saveTimer); await API.deleteDraft(key); D = null; go(back);
    };
    const main = $app.querySelector('main');
    main.addEventListener('click', e => onItemClick(e, cl));
    const addToItem = async (files, el) => {
      const no = el.id.slice(2); const it = cl.items.find(x => String(x.no) === no); if (!it || !D) return;
      const key0 = D.key, id0 = D.id;
      const ids = await ingestFiles(files); if (!ids.length) return;
      attachPhotos(key0, id0, no, ids, cl); const el2 = document.getElementById('it' + no); if (el2) setActive(el2);
    };
    dropZone(main, '.it', addToItem);
    // 붙여넣기는 마지막으로 누른 항목에 들어감
    let active = null;
    const setActive = el => { if (active && active !== el) active.classList.remove('is-active'); active = el; if (el) el.classList.add('is-active'); };
    main.addEventListener('pointerdown', e => { const it = e.target.closest('.it'); if (it) setActive(it); });
    main.addEventListener('focusin', e => { const it = e.target.closest('.it'); if (it) setActive(it); });
    pasteTarget = files => { if (!active || !document.body.contains(active)) return toast('사진을 넣을 항목을 먼저 누른 뒤 Ctrl+V로 붙여넣어 주세요.'); addToItem(files, active); };
    main.addEventListener('input', e => { const no = e.target.dataset.note; if (!no) return; st(no).note = e.target.value; saveSoon(); });
    // 교육조치(12-18 과장님): 체크한 지적은 조치 사진 없이 교육 내용만으로 조치 완료
    main.addEventListener('change', e => { const no = e.target.dataset.edu; if (!no) return; st(no).edu = e.target.checked; saveSoon(); });
  }
  function st(no) { return D.items[no] || (D.items[no] = { done: false, light: 0, big: 0, level: null, note: '', photos: [] }); }

  // 처음 제출은 점검일 다음 날, 수정은 처음 기한 그대로(처음에 감점이 없었으면 오늘 다음 날)
  const autoDue = d => d.editOf ? (d.origDue || addDays(today(), 1)) : addDays(d.date && d.date < today() ? d.date : today(), 1);
  function renderProgress(cl) {
    const sm = summarize(cl, D.items);
    const pct = Math.round(sm.done / sm.count * 100);
    document.getElementById('prog').innerHTML = `
      <span class="pg-n"><b>${sm.done}</b>/${sm.count}</span>
      <span class="pg-line"><i style="width:${pct}%"></i></span>
      <span class="pg-s"><b>${num(sm.total)}</b>점${sm.done === sm.count ? gradeTile(sm.total, 'gt-sm', sm.grade) : ''}</span>`;
    sections(cl).forEach((sec, i) => {
      const done = sec.items.filter(it => itemScore(cl, it, D.items[it.no]) != null).length;
      document.getElementById('sub' + i).textContent = done ? `${num(sm.subs[sec.name])}/${sec.max}점` : `${sec.max}점`;
    });
  }

  function renderItem(cl, it) {
    const s = D.items[it.no] || {};
    const sc = itemScore(cl, it, s);
    const el = document.getElementById('it' + it.no);
    el.className = 'it' + (sc == null ? '' : sc === it.max ? ' is-ok' : sc === 0 ? ' is-bad' : ' is-part');
    let ctrl;
    if (cl.scoring === 'deduct') {
      ctrl = `<div class="seg3" role="group" aria-label="${esc(it.title)} 채점">
          <button class="${s.done && !s.light && !s.big ? 'on-ok' : ''}" data-act="good" data-no="${it.no}">문제 없음</button>
          <button class="num ${s.light ? 'on-part' : ''}" data-act="light" data-no="${it.no}" aria-label="가벼운 문제 1점 빼기">−1${s.light ? `<small>${s.light}번</small>` : ''}</button>
          <button class="num ${s.big ? 'on-bad' : ''}" data-act="big" data-no="${it.no}" aria-label="큰 문제 3점 빼기">−3${s.big ? `<small>${s.big}번</small>` : ''}</button>
        </div>
        ${(s.light || s.big) ? `<button class="undo" data-act="undo" data-no="${it.no}">감점 하나 취소</button>` : ''}
        <dl class="ex"><dt>가벼운 문제</dt><dd>${esc(it.light)}</dd><dt>큰 문제</dt><dd>${esc(it.big)}</dd></dl>`;
    } else {
      ctrl = `<div class="seg3${it.crit ? ' seg3-2' : ''}" role="group" aria-label="${esc(it.title)} 채점">
          <button class="${s.level === 'full' ? 'on-ok' : ''}" data-act="lv" data-lv="full" data-no="${it.no}">잘 지켜짐<small>${it.max}점</small></button>
          ${it.crit ? '' : `<button class="${s.level === 'half' ? 'on-part' : ''}" data-act="lv" data-lv="half" data-no="${it.no}">일부만<small>${num(it.max / 2)}점</small></button>`}
          <button class="${s.level === 'zero' ? 'on-bad' : ''}" data-act="lv" data-lv="zero" data-no="${it.no}">안 지켜짐<small>${it.crit && cl.penalty ? `0점, 총점 −${cl.penalty}` : '0점'}</small></button>
        </div>
        ${it.crit && s.level === 'zero' ? `<p class="alert">중대사항 위반입니다. 이 항목 0점에 더해 총점에서 ${cl.penalty}점을 더 뺍니다. 오늘 바로 고치세요.</p>`
          : it.level === '상' && s.level === 'zero' ? '<p class="alert">중요도 상 항목이 0점입니다. 오늘 바로 고치고 재교육하세요.</p>' : ''}`;
    }
    const lv = it.level ? `<em class="lv lv-${it.level === '상' ? 'h' : it.level === '중' ? 'm' : 'l'}">${it.crit ? '중대사항' : '중요도 ' + esc(it.level)}</em>` : '';
    const n = (s.photos || []).length;
    el.innerHTML = `
      <div class="it-h"><span class="no">${it.no}</span><h4>${esc(it.title)}</h4><span class="pts">${sc == null ? '' : `<b>${num(sc)}</b>/`}${it.max}점</span></div>
      ${lv}<p class="q">${esc(it.question)}</p>
      ${ctrl}
      ${sc != null && sc < it.max ? `<label class="edu-chk"><input type="checkbox" data-edu="${it.no}"${s.edu ? ' checked' : ''}> 교육조치 <small>사진 없이 교육으로 조치 완료</small></label>` : ''}
      ${photoStrip(s.photos, true)}
      <div class="tools">
        <button class="cam" data-act="photo" data-no="${it.no}" aria-label="사진 찍기">${ICON.camera}${n ? `<span>${n}</span>` : ''}</button>
        <input class="note" data-note="${it.no}" maxlength="300" placeholder="비고" value="${esc(s.note || '')}">
      </div>`;
    fillPhotos(el);
  }

  async function onItemClick(e, cl) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'zoom') return zoom(b.src);
    const no = b.dataset.no || (b.closest('.it') && b.closest('.it').id.slice(2));
    if (!no) return;
    const it = cl.items.find(x => String(x.no) === String(no)); const s = st(no);
    if (act === 'good') {
      if ((s.light || 0) + (s.big || 0) && !confirm(`이 항목의 감점 ${(s.light || 0) + (s.big || 0)}건을 모두 지우고 '문제 없음'으로 할까요?`)) return;
      s.done = true; s.light = 0; s.big = 0; s.seq = [];
    }
    else if (act === 'light') { s.done = true; s.light = (s.light || 0) + 1; s.seq = (s.seq || []).concat('l'); }
    else if (act === 'big') { s.done = true; s.big = (s.big || 0) + 1; s.seq = (s.seq || []).concat('b'); }
    else if (act === 'undo') { // 방금 누른 감점부터 하나 취소
      const last = (s.seq || []).pop();
      if (last === 'l' && s.light) s.light--; else if (last === 'b' && s.big) s.big--; else if (s.big) s.big--; else if (s.light) s.light--;
    }
    else if (act === 'lv') { s.done = true; s.level = b.dataset.lv; }
    else if (act === 'photo') { const key0 = D.key, id0 = D.id; const ids = await pickPhotos(); return attachPhotos(key0, id0, no, ids, cl); }
    else if (act === 'delphoto') { if (!confirm('이 사진을 뺄까요?')) return; s.photos = s.photos.filter(p => p !== b.dataset.ref); await API.deleteLocalPhoto(b.dataset.ref); }
    if (cl.scoring === 'deduct' && (act === 'light' || act === 'big') && it.max - (s.light || 0) - 3 * (s.big || 0) < 0) toast('이미 0점입니다. 0점 아래로는 내려가지 않습니다.');
    renderItem(cl, it); renderProgress(cl); saveSoon();
  }

  // ---------- 마무리·제출 ----------
  async function viewFinish(type, storeId, editId) {
    const ss = API.session(); if (ss.role === 'store' && storeId !== ss.storeId) return go('#/');
    const cl = CL[type]; const key = draftKey(type, storeId, editId);
    D = await API.loadDraft(key); if (!D) return go(editId ? '#/r/' + encodeURIComponent(editId) : '#/');
    const sm = summarize(cl, D.items);
    const ded = cl.items.filter(it => { const sc = itemScore(cl, it, D.items[it.no]); return sc != null && sc < it.max; });
    const submitLabel = editId ? '고친 내용 저장' : `${storeName(storeId)} ${cl.name} 제출하기`; // 매장을 잘못 골랐는지 제출 직전에 보이게
    const dedList = ded.map(it => { const v = D.items[it.no] || {};
      const why = cl.scoring === 'deduct' ? [v.light ? `−1 ${v.light}번` : '', v.big ? `−3 ${v.big}번` : ''].filter(Boolean).join(', ') : (v.level === 'half' ? '일부만' : '안 지켜짐');
      return `<li><b>${it.no}</b> ${esc(it.title)} <small>${esc(why)} · ${num(itemScore(cl, it, v))}/${it.max}점${v.edu ? ' · 교육조치' : ''}</small></li>`; }).join('');
    $app.innerHTML = bar(editId ? '고친 내용 저장' : '마무리', checkPath(type, storeId, editId)) + `<main class="page">
      ${seal(sm.total, `${esc(storeName(storeId))} ${esc(cl.name)}`, editId && D.origTotal != null && D.origTotal !== sm.total ? `처음 ${num(D.origTotal)}점에서 바뀜` : (ded.length ? `감점 항목 ${ded.length}개` : '감점 없음'), sm.grade)}
      ${sm.penalty ? `<p class="alert"><b>KO</b> 중대사항 위반 ${sm.penalty / cl.penalty}건: 총점에서 ${sm.penalty}점을 더 뺐습니다. 오늘 바로 조치가 필요합니다.</p>`
        : sm.critical.length ? `<p class="alert">중요도 상 항목 ${sm.critical.length}개가 0점입니다. 오늘 바로 조치가 필요합니다.</p>` : ''}
      ${ded.length ? `<details class="rules ded-list" open><summary>감점 항목 ${ded.length}개</summary><ul>${dedList}</ul></details>` : ''}
      <div class="form">
        <label class="fld"><span>점검일</span><input id="fDate" type="date" value="${esc(D.date)}"></label>
        ${!editId && D.date && D.date !== today() ? `<p class="alert">오늘은 ${fmtDateY(today())}입니다. 점검일(${fmtDateY(D.date)})이 맞는지 확인하세요.</p>` : ''}
        <label class="fld"><span>점검자 이름</span><input id="fName" maxlength="30" value="${esc(D.inspector)}" autocomplete="name"></label>
        ${editId ? `<label class="fld"><span>고친 사람</span><input id="fEditor" maxlength="30" value="${esc(D.editedBy || '')}" autocomplete="name"></label>` : ''}
        <div class="fld"><span>점검 구분</span><div class="seg2">
          <button class="${D.by === 'hq' ? 'on' : ''}" data-by="hq">본사 점검</button>
          <button class="${D.by === 'store' ? 'on' : ''}" data-by="store">매장 자체 점검</button></div></div>
        <label class="fld"><span>특이사항</span><textarea id="fNotes" rows="4" maxlength="3000">${esc(D.notes)}</textarea></label>
        <div class="fld"><span>조치 기한</span><p class="due-auto" id="fDue">${ded.length ? `<b>${esc(fmtDateY(autoDue(D)))}</b> <small>${editId && D.origDue ? '처음 정한 기한 그대로' : '점검일 다음 날로 자동'} · 바꾸기는 운영지원팀만</small>` : '<small>감점이 없어 조치 기한이 없습니다.</small>'}</p></div>
      </div>
      <button class="btn btn-main" id="fSubmit">${esc(submitLabel)}</button>
      <p class="hint">${editId ? '저장하면 점장 확인을 다시 받아야 합니다. 이미 올린 조치 후 사진은 그 항목이 아직 감점이면 그대로 남습니다.' : '제출하면 점장님이 확인 버튼을 누르고, 감점 항목마다 조치 후 사진을 올립니다.'}</p>
    </main>`;
    if (ded.length) D.dueDate = autoDue(D); else D.dueDate = '';
    const sync = () => {
      D.date = document.getElementById('fDate').value; D.inspector = document.getElementById('fName').value.trim();
      D.notes = document.getElementById('fNotes').value; D.dueDate = ded.length ? autoDue(D) : '';
      const fd = document.getElementById('fDue').querySelector('b'); if (fd) fd.textContent = fmtDateY(D.dueDate);
      const ed = document.getElementById('fEditor'); if (ed) D.editedBy = ed.value.trim();
      saveSoon();
    };
    $app.querySelectorAll('input,textarea').forEach(x => x.oninput = sync);
    $app.querySelectorAll('[data-by]').forEach(b => b.onclick = () => {
      D.by = b.dataset.by; $app.querySelectorAll('[data-by]').forEach(x => x.classList.toggle('on', x === b)); saveSoon();
    });
    document.getElementById('fSubmit').onclick = async () => {
      sync();
      if (!D.inspector) return toast('점검자 이름을 적어 주세요.');
      if (!D.date) return toast('점검일을 골라 주세요.');
      if (editId && !D.editedBy) return toast('고친 사람 이름을 적어 주세요.');
      if (shrinking) return toast('사진을 넣는 중입니다. 다 들어간 뒤 다시 눌러 주세요.');
      const same = !editId && (API.cachedList() || []).find(y => y.storeId === storeId && y.type === type && y.date === D.date && y.id !== D.id);
      if (same && !confirm(`${fmtDateY(D.date)}에 이미 제출한 ${storeName(storeId)} ${cl.name}이(가) 있습니다(${num(same.total)}점).
그래도 새로 제출할까요?
(앞 점검을 고치려면 취소한 뒤 그 결과에서 '점검 수정'을 누르세요)`)) return;
      localStorage.setItem('inspect.inspector', editId ? D.editedBy : D.inspector);
      const btn = document.getElementById('fSubmit'); btn.disabled = true;
      const myKey = D.key; const here = () => location.hash.startsWith('#/finish/' + type + '/' + storeId) || location.hash.startsWith('#/check/' + type + '/' + storeId);
      sendingKeys.add(myKey); submitting++; let ok = false;
      try {
        const r = await submitDraft(cl, sm, btn); ok = true;
        const noImg = r.noImage ? ' 결과 그림은 올리지 못해 카톡에는 글만 나갑니다.' : '';
        if (here()) { toast((editId ? '고친 내용을 저장했습니다.' : '제출했습니다.') + noImg); go('#/r/' + encodeURIComponent(r.id)); }
        else toast(`${storeName(storeId)} ${cl.name}을(를) ${editId ? '고쳐 저장' : '제출'}했습니다.` + noImg);
      } catch (e) {
        sendingKeys.delete(myKey);
        if (e.code === 'STALE') { // 그사이 다른 사람이 고침: 내 초안은 지우지 않고 물어봄
          const latest = await API.get(editId, { timeout: 15000 }).catch(() => null);
          if (!latest) { // 최신 내용을 못 받았으면 묻지 않음(다시 열어도 옛 저장본으로 열려 또 거절됨)
            if (D && D.key === myKey) API.saveDraft(D.key, D);
            toast('그사이 다른 사람이 이 점검을 고쳤는데, 최신 내용을 받지 못했습니다. 신호가 좋은 곳에서 다시 저장을 눌러 주세요(고친 내용은 남아 있습니다).');
            btn.disabled = false; btn.textContent = submitLabel; return;
          }
          const last = latest && (latest.edits || [])[(latest.edits || []).length - 1];
          const who = last && last.by ? last.by + '님' : '다른 사람';
          if (confirm(`그사이 ${who}이 이 점검을 먼저 고쳤습니다${latest ? `(지금 저장된 점수 ${num(latest.total)}점)` : ''}.\n\n[확인] 최신 내용으로 다시 열기 — 내가 고친 내용은 버립니다\n[취소] 다른 방법 보기`)) {
            const dr = await API.loadDraft(myKey); if (dr) { dr.finished = true; await API.deleteDraft(myKey); } if (D && D.key === myKey) D = null;
            return startEdit(editId);
          }
          // 내 내용에서 만점인 항목에 올라온 조치 기록은 덮어쓰면 사라짐(아직 감점인 항목의 조치만 저장소가 살림)
          const lost = D && D.key === myKey ? cl.items.filter(it => { const v = (latest.items || {})[it.no]; return v && v.fix && itemScore(cl, it, D.items[it.no] || {}) >= it.max; }).map(it => it.no + '번') : [];
          const fixMsg = lost.length ? `${lost.join('·')} 항목에 올라온 조치 기록도 사라집니다(내 내용에서 만점이라서). 아직 감점인 항목의 조치 기록만 남습니다.` : '아직 감점인 항목에 올라온 조치 기록은 남습니다.';
          if (D && D.key === myKey && confirm(`내가 고친 내용(${num(sm.total)}점)으로 덮어쓸까요?\n${who}이 고친 점수·비고·사진은 사라집니다. ${fixMsg}\n\n[취소] 고친 내용은 이 휴대폰에 그대로 남습니다. 나중에 다시 저장을 누르면 이 물음이 다시 나옵니다.`)) {
            if (!btn.isConnected) { // 물음을 기다리는 동안 화면을 옮김: 저장 버튼이 없어 여기서는 못 냄
              API.saveDraft(D.key, D);
              toast('마무리 화면에서 다시 저장을 눌러 주세요. 그때 다시 물어봅니다(고친 내용은 남아 있습니다).'); return;
            }
            D.baseRev = latest.editedAt || latest.submittedAt; D.saveId = null; // 최신 판을 기준으로 새 저장
            await API.saveDraft(D.key, D).catch(() => {});
            btn.disabled = false; btn.textContent = submitLabel;
            // 이 처리의 마무리(제출 중 표시 지움)가 끝난 뒤 다시 누름: 다시 낸 저장 동안 제출 중 표시가 지워지지 않게
            setTimeout(() => { if (btn.isConnected) btn.click(); else toast('마무리 화면에서 다시 저장을 눌러 주세요(고친 내용은 남아 있습니다).'); }, 0);
            return;
          }
          if (D && D.key === myKey) API.saveDraft(D.key, D);
          toast('고친 내용은 이 휴대폰에 남아 있습니다. 다시 저장을 누르면 다시 물어봅니다.');
          btn.disabled = false; btn.textContent = submitLabel; return;
        }
        if (D && D.key === myKey) API.saveDraft(D.key, D); // 제출 중 올라간 사진 주소 등을 남겨 다시 올리지 않게
        toast(e.message); btn.disabled = false; btn.textContent = submitLabel;
      } finally { sendingKeys.delete(myKey); submitting--; afterSubmit(ok); }
    };
  }

  async function submitDraft(cl, sm, btn) {
    const d = D; const id = d.id;
    const refs = []; for (const it of cl.items) for (const p of (d.items[it.no].photos || [])) refs.push([p, it.no]);
    let n = 0; const left = refs.filter(([p]) => p.startsWith('l:') && !(d.up || {})[p]).length;
    btn.textContent = left ? `사진 올리는 중 0/${left}` : '저장하는 중';
    const insp = {
      id, type: d.type, storeId: d.storeId, storeName: storeName(d.storeId), by: d.by, date: d.date,
      inspector: d.inspector, notes: d.notes, dueDate: d.dueDate, items: {},
      total: sm.total, grade: sm.grade.g, subs: sm.subs, critical: sm.critical, ...(sm.penalty ? { penalty: sm.penalty } : {}),
      max: Object.fromEntries(cl.items.map(it => [it.no, it.max])),
      titles: Object.fromEntries(cl.items.map(it => [it.no, it.title])),
      startedAt: d.startedAt, submittedAt: new Date().toISOString(), confirmedAt: null, confirmedBy: null
    };
    if (d.editOf) { insp.editedBy = d.editedBy; d.saveId = d.saveId || API.uid(); insp.saveId = d.saveId; } // 다시 눌러도 한 번만 반영
    for (const it of cl.items) {
      const s = d.items[it.no];
      insp.items[it.no] = { score: itemScore(cl, it, s), light: s.light || 0, big: s.big || 0, level: s.level || null, note: s.note || '', photos: [] };
      if (s.edu && insp.items[it.no].score < it.max) insp.items[it.no].edu = true; // 교육조치: 조치 사진 없이 완료 가능
      // 고치기: 이미 올린 조치 기록은 그 항목이 아직 감점일 때만 남김
      const fx = d.fixes && d.fixes[it.no];
      if (fx && insp.items[it.no].score < it.max) insp.items[it.no].fix = fx;
    }
    // 사진(아직 안 올라간 것만)과 카톡용 결과 그림을 동시에 올림
    let sumRef = null;
    const summaryJob = (async () => {
      try { sumRef = await API.putLocalPhoto(await summaryImage(insp)); } catch (e) { return null; }
      for (let t = 0; t < 3; t++) {
        try { return await API.uploadPhoto(sumRef, { inspectionId: id, storeId: d.storeId, no: 0, kind: 'summary' }); }
        catch (e) { if (e.code === 'AUTH' || e.code === 'TIMEOUT') break; await new Promise(r => setTimeout(r, 1500 * (t + 1))); } // 잠깐 끊김만 다시(아주 느릴 땐 더 기다리게 하지 않음)
      }
      return null; // 그림 없이도 제출은 함(카톡에는 글만 나감)
    })();
    const ups = await inParallel(refs, 3, async ([p, no]) => {
      if (d.up && d.up[p]) return d.up[p];
      if (!p.startsWith('l:')) return p; // 이미 올라간 사진
      const g = await API.uploadPhoto(p, { inspectionId: id, storeId: d.storeId, no, kind: 'before' });
      d.up = d.up || {}; d.up[p] = g; n++; btn.textContent = `사진 올리는 중 ${n}/${left}`;
      return g;
    });
    refs.forEach(([p, no], i) => insp.items[no].photos.push(ups[i]));
    insp.summaryImage = await summaryJob;
    btn.textContent = '저장하는 중';
    try {
    if (d.editOf) { insp.baseRev = d.baseRev; await API.update(insp); }
    else {
      try { await API.submit(insp); }
      catch (e) {
        if (e.code !== 'DUP') throw e;
        // 같은 번호가 이미 저장돼 있는데 내용이 다름(응답이 끊긴 뒤 고쳐 다시 냄, 또는 남은 초안으로 새 점검을 씀)
        const old = await API.get(id).catch(() => null);
        if (!old) throw new Error('이미 제출된 점검인지 확인하지 못했습니다. 신호가 좋은 곳에서 다시 눌러 주세요.');
        const asEdit = async () => {
          insp.editedBy = insp.inspector; d.saveId = d.saveId || API.uid(); insp.saveId = d.saveId; insp.baseRev = old.editedAt || old.submittedAt;
          await API.update(insp);
        };
        if (old.date !== insp.date) { // 날짜가 다름: 방금 낸 점검의 날짜만 고친 것인지, 남은 초안으로 다른 날 점검을 쓴 것인지 물어봄
          const asNew = async () => { insp.id = d.id = newId(d.type, d.storeId); await API.submit(insp); };
          const editQ = `그 점검을 지금 내용(점검일 ${fmtDateY(insp.date)}, ${num(insp.total)}점)으로 고칠까요?\n${fmtDateY(old.date)} 점검 기록(${num(old.total)}점)은 지금 내용으로 바뀌어 없어집니다.`;
          const newQ = `${fmtDateY(insp.date)} 점검으로 따로 새로 낼까요?\n(${fmtDateY(old.date)} 점검은 그대로 남습니다)`;
          // 앞서 낸 지 오래됨(12시간 넘음) = 남은 초안으로 다른 날 점검을 썼을 가능성이 큼 → 따로 내기를 먼저 물음
          const oldAge = Date.now() - new Date(old.submittedAt || 0).getTime();
          if (!(oldAge < 12 * 3600 * 1000)) {
            if (confirm(`${fmtDateY(old.date)} 점검이 이미 제출돼 있습니다(${num(old.total)}점).\n${newQ}\n\n[취소] 다른 방법 보기`)) await asNew();
            else if (confirm(`그럼 ${editQ}`)) await asEdit();
            else throw new Error('제출하지 않았습니다. 앞서 제출한 점검이 그대로 있습니다.');
          } else {
            if (confirm(`${fmtDateY(old.date)} 점검으로 이미 제출돼 있습니다(${num(old.total)}점).\n${editQ}\n\n[취소] 다른 방법 보기`)) await asEdit();
            else if (confirm(`그럼 ${newQ}`)) await asNew();
            else throw new Error('제출하지 않았습니다. 앞서 제출한 점검이 그대로 있습니다.');
          }
        }
        else if (confirm(`이 점검은 이미 제출돼 있습니다(${num(old.total)}점).\n지금 고친 내용(${num(insp.total)}점)으로 바꿀까요?`)) await asEdit();
        else throw new Error('제출하지 않았습니다. 처음 제출한 내용이 그대로 있습니다.');
      }
    }
    } catch (e) { if (sumRef) API.deleteLocalPhoto(sumRef).catch(() => {}); throw e; } // 실패해도 결과 그림 임시본은 지움(다시 누르면 새로 만듦)
    d.finished = true;
    if (D && D.key === d.key) { clearTimeout(saveTimer); D = null; } // 그사이 다른 점검을 쓰고 있으면 그 초안은 그대로
    for (const [p] of refs) await API.deleteLocalPhoto(p);
    if (sumRef) API.deleteLocalPhoto(sumRef).catch(() => {});
    await API.deleteDraft(d.key);
    return { id: insp.id, noImage: !insp.summaryImage };
  }

  // 점수 도장: 큰 점수 + 금색 줄 + 등급 (로고의 금색 줄을 따옴)
  function seal(total, title, sub, g0) {
    const g = g0 || grade(total);
    return `<section class="seal">
      <p class="seal-t">${title}</p>
      <div class="seal-row"><span class="seal-n">${num(total)}<small>점</small></span>${gradeTile(total, 'gt-lg', g)}</div>
      <hr class="seal-rule">
      <p class="seal-s">${esc(g.label)}<span>${sub}</span></p>
    </section>`;
  }

  // ---------- 결과 화면 ----------
  async function viewResult(id) {
    const seq = routeSeq;
    let x = API.cachedGet(id);
    if (x) renderResult(x);
    else $app.innerHTML = bar('점검 결과', '#/') + '<main class="page"><p class="empty">불러오는 중</p></main>';
    if (API.DEMO && x) return;
    try {
      const fresh = await API.get(id);
      if (seq !== routeSeq) return;
      if (!fresh) { $app.querySelector('main').innerHTML = '<p class="err">기록을 찾을 수 없습니다. 지워졌을 수 있습니다.</p>'; return; }
      if (!x || JSON.stringify(fresh) !== JSON.stringify(x)) renderResult(fresh);
    } catch (e) { if (!x && seq === routeSeq) $app.querySelector('main').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  function renderResult(x) {
    const cl = CL[x.type]; const secs = sections(cl); const ded = deducted(cl, x); const s = API.session();
    const prev = (API.cachedList() || []).filter(y => y.storeId === x.storeId && y.type === x.type && y.id !== x.id && (y.submittedAt || '') < (x.submittedAt || ''))[0];
    const diff = prev ? x.total - prev.total : null;
    const fixedN = ded.filter(it => x.items[it.no].fix).length;
    $app.innerHTML = bar(cl.name + ' 결과', '#/') + `<main class="page">
      ${seal(x.total, `${esc(storeName(x.storeId))} ${esc(cl.name)}`, diff == null ? '첫 점검' : `지난번보다 ${diff >= 0 ? '+' : ''}${num(diff)}점`, xGrade(x))}
      ${isLocked(x) ? `<p class="alert">조치 기한(${fmtDateY(x.dueDate)})이 ${LOCK_DAYS}일 넘게 지나 조치를 올릴 수 없습니다. 이 점검은 최하위 등급(D)으로 봅니다.${s.role === 'hq' ? ' 기한을 늘려 주면 다시 올릴 수 있습니다.' : ' 기한 연장은 운영지원팀에 요청하세요.'}</p>`
        : openFixes(x) && openText(x) ? `<p class="alert">조치 ${esc(openText(x))}</p>` : ''}
      ${x.penalty ? `<p class="alert"><b>KO</b> 중대사항 위반: ${x.critical.map(n => esc(cl.items.find(i => i.no === n).title)).join(', ')}. 총점에서 ${num(x.penalty)}점을 더 뺐습니다. 오늘 바로 고치세요.</p>`
        : x.critical && x.critical.length ? `<p class="alert">중요도 상 0점: ${x.critical.map(n => esc(cl.items.find(i => i.no === n).title)).join(', ')}. 오늘 바로 고치고 재교육하세요.</p>` : ''}
      <dl class="facts">
        <dt>점검일</dt><dd>${fmtDateY(x.date)}</dd>
        <dt>구분</dt><dd>${byName(x.by)}</dd>
        <dt>점검자</dt><dd>${esc(x.inspector)}</dd>
        ${x.edits && x.edits.length ? `<dt>고친 기록</dt><dd>${x.edits.map(e => `${fmtTime(e.at)} ${esc(e.by || '')}<small>${num(e.before)}점에서 고침</small>`).join('<br>')}</dd>` : ''}
        <dt>점장 확인</dt><dd>${x.confirmedAt ? `<span class="ok">${ICON.check}${esc(x.confirmedBy)}</span> <small>${fmtTime(x.confirmedAt)}</small>` : '<button class="btn-sm" data-act="confirm">확인하기</button>'}</dd>
        ${ded.length ? `<dt>조치 기한</dt><dd>${fmtDateY(x.dueDate) || '없음'}${s.role === 'hq' ? ' <button class="btn-sm" data-act="due">기한 바꾸기</button>' : ''}${(x.dueLog || []).map(l => `<small class="due-log">${fmtTime(l.at)} ${esc(l.by || '본사')}: ${esc(fmtDate(l.from) || '없음')} → ${esc(fmtDate(l.to))}</small>`).join('')}</dd>` : ''}
      </dl>
      <button class="btn btn-line" data-act="edit" id="editBtn">점검 수정</button>
      <h2 class="h2">구분별 점수</h2>
      <div class="sheet bars">${secs.map(sec => { const v = (x.subs || {})[sec.name] || 0; return `
        <div class="bar-r"><span>${esc(sec.name)}</span><span class="bar-l"><i class="${v === sec.max ? 'full' : ''}" style="width:${v / sec.max * 100}%"></i></span><b>${num(v)}<small>/${sec.max}</small></b></div>`; }).join('')}
        ${x.penalty ? `<div class="bar-r bar-pen"><span>중대사항 추가 감점</span><span></span><b>−${num(x.penalty)}</b></div>` : ''}</div>
      <h2 class="h2">감점 항목 <small>${ded.length ? `조치 ${fixedN}/${ded.length}` : ''}</small></h2>
      ${ded.length ? `<div class="sheet">${ded.map(it => dedCard(cl, x, it)).join('')}</div>` : '<p class="empty">감점 항목이 없습니다.</p>'}
      ${x.notes ? `<h2 class="h2">특이사항</h2><p class="sheet notes">${esc(x.notes)}</p>` : ''}
      <details class="allitems"><summary>전체 ${cl.items.length}개 항목 보기</summary>
        <div class="sheet">${cl.items.map(it => { const v = x.items[it.no]; return `<div class="mini"><span class="no">${it.no}</span><span class="mini-t">${esc(it.title)}${v.note ? `<small>${esc(v.note)}</small>` : ''}</span><b>${num(v.score)}/${it.max}</b></div>`; }).join('')}</div>
      </details>
      <div class="actions">
        <button class="btn btn-line" data-act="excel">엑셀로 받기</button>
        ${x.summaryImage ? '<button class="btn btn-line" data-act="img">결과 그림 저장</button>' : ''}
      </div>
      ${s.role === 'hq' ? '<button class="btn btn-quiet" data-act="remove">이 점검 지우기</button>' : ''}
    </main>`;
    fillPhotos($app);
    API.loadDraft('edit:' + x.id).then(dr => { const b = document.getElementById('editBtn'); if (dr && b) b.textContent = '점검 수정 이어서 하기'; });
    $app.querySelector('main').onclick = async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const act = b.dataset.act;
      if (act === 'zoom') return zoom(b.src);
      if (act === 'confirm') {
        const name = prompt('점장님 이름을 적어 주세요.', localStorage.getItem('inspect.manager') || '');
        if (!name) return; localStorage.setItem('inspect.manager', name.trim());
        b.disabled = true; b.textContent = '저장하는 중';
        try { const nx = await API.confirm(x.id, name.trim()); renderResult(nx); toast(nx._already ? `이미 ${nx.confirmedBy}님이 확인했습니다.` : '점장 확인을 남겼습니다.'); } catch (er) { toast(er.message); b.disabled = false; b.textContent = '확인하기'; }
      }
      if (act === 'fix') return fixDialog(x, Number(b.dataset.no));
      if (act === 'fixedit') return fixEditDialog(x, Number(b.dataset.no));
      if (act === 'due') return dueDialog(x);
      if (act === 'edit') { b.disabled = true; b.textContent = '여는 중…'; return startEdit(x.id).finally(() => { if (document.body.contains(b)) { b.disabled = false; b.textContent = '점검 수정'; } }); }
      if (act === 'excel') { b.disabled = true; b.textContent = '엑셀 만드는 중'; try { await window.XLS.inspection(x); } catch (er) { toast('엑셀을 만들지 못했습니다. ' + er.message); } b.disabled = false; b.textContent = '엑셀로 받기'; }
      if (act === 'img') { b.disabled = true; const bl = await API.photoBlob(x.summaryImage); downloadBlob(bl, `${storeName(x.storeId)}_${cl.name}_${x.date}.png`); b.disabled = false; }
      if (act === 'remove') {
        if (!confirm('이 점검 기록을 지울까요? 시트에서 빠지고 사진은 드라이브 휴지통으로 갑니다.')) return;
        b.disabled = true;
        try { await API.remove(x.id); toast('점검 기록을 지웠습니다.'); go('#/'); } catch (er) { toast(er.message); b.disabled = false; }
      }
    };
  }
  function dedCard(cl, x, it) {
    const v = x.items[it.no]; const f = v.fix; const hq = API.session().role === 'hq';
    const log = (v.fixLog || []).map(l => `<small class="due-log">${fmtTime(l.at)} ${esc(l.by || '본사')}: ${l.cancel ? '조치를 되돌림(매장이 다시 올림)' : '조치를 고침'}</small>`).join('');
    const why = cl.scoring === 'deduct' ? [v.light ? `가벼운 문제 ${v.light}건` : '', v.big ? `큰 문제 ${v.big}건` : ''].filter(Boolean).join(', ') : (v.level === 'half' ? '일부만 지켜짐' : '안 지켜짐');
    return `<div class="ded ${f ? 'is-fixed' : ''}">
      <div class="it-h"><span class="no">${it.no}</span><h4>${esc(it.title)}</h4><span class="pts"><b>${num(v.score)}</b>/${it.max}점</span></div>
      <p class="why">${esc(why)}${v.note ? `. ${esc(v.note)}` : ''}</p>
      ${v.edu ? `<p class="edu-tag">교육조치 · ${x.type === 'kitchen' ? '교육 내용으로 완료(사진은 있으면 같이)' : '사진 없이 교육 내용으로 완료'}</p>` : ''}
      <div class="ba">
        <div><p class="ba-h">조치 전</p>${photoStrip(v.photos) || '<p class="none">사진 없음</p>'}</div>
        <div><p class="ba-h">${v.edu ? '교육 조치' : '조치 후'}</p>${f ? photoStrip(f.photos) + `<p class="fix-n">${f.kind === 'edu' ? '<b>교육</b> ' : ''}${esc(f.note || '')}</p><p class="none">${esc(f.by || '')}, ${fmtTime(f.at)}</p>${hq ? `<button class="btn-sm" data-act="fixedit" data-no="${it.no}">조치 수정</button>` : ''}${lateText(x, f) ? `<p class="late ${/지나/.test(lateText(x, f)) ? 'late-bad' : ''}">${esc(lateText(x, f))}</p>` : ''}`
          : isLocked(x) ? '<p class="late late-bad">기한이 지나 올릴 수 없음</p>' : `<button class="btn-sm" data-act="fix" data-no="${it.no}">${v.edu ? '교육 완료 올리기' : '조치 완료 올리기'}</button>${openText(x) ? `<p class="late late-bad">${esc(openText(x))}</p>` : ''}`}${log}</div>
      </div></div>`;
  }
  async function fixDialog(x, no) {
    const cl = CL[x.type]; const it = cl.items.find(i => i.no === no);
    const dlg = document.createElement('div'); dlg.className = 'sheet-pop';
    let photos = []; const fixAt = new Date().toISOString();
    if (x.items[no] && x.items[no].edu) return eduDialog(x, no, it, dlg, fixAt);
    dlg.innerHTML = `<div class="pop" role="dialog" aria-label="조치 완료 올리기"><h3>${esc(it.title)}</h3><p class="pop-s">조치한 뒤 모습을 그 자리에서 카메라로 찍어 올려 주세요. 앨범 사진은 올릴 수 없습니다.</p>
      <div id="fxPh"></div>
      <button class="btn btn-line" id="fxAdd" ${isPc ? 'disabled' : ''}>${ICON.camera} 조치 후 사진 찍기</button>
      ${isPc ? '<p class="pc-hint">조치 사진은 휴대폰 카메라로만 찍을 수 있습니다. 휴대폰에서 이 점검을 열어 올려 주세요.</p>' : ''}
      <label class="fld"><span>조치 내용</span><textarea id="fxNote" rows="3" maxlength="1000"></textarea></label>
      <label class="fld"><span>조치한 사람</span><input id="fxBy" maxlength="30" value="${esc(localStorage.getItem('inspect.manager') || '')}"></label>
      <div class="actions"><button class="btn btn-line" id="fxCancel">취소</button><button class="btn btn-main" id="fxSave">올리기</button></div></div>`;
    document.body.appendChild(dlg);
    const draw = () => { dlg.querySelector('#fxPh').innerHTML = photoStrip(photos); fillPhotos(dlg); };
    const addFix = ids => { photos = photos.concat(ids); draw(); ids.forEach(r => API.uploadPhoto(r, { inspectionId: x.id, storeId: x.storeId, no, kind: 'after' }).catch(() => {})); }; // 미리 올림
    dlg.querySelector('#fxAdd').onclick = async () => addFix(await pickPhotos({ camera: true }));
    // 조치 사진은 카메라로만(12-18 과장님 결정): 끌어다 놓기·붙여넣기는 받지 않음
    const prevPaste = pasteTarget; pasteTarget = () => toast('조치 사진은 카메라로 찍어야 올릴 수 있습니다.');
    const closeDlg = () => { pasteTarget = prevPaste; dlg.remove(); };
    dlg.querySelector('#fxCancel').onclick = async () => { for (const p of photos) await API.deleteLocalPhoto(p); closeDlg(); };
    dlg.querySelector('#fxSave').onclick = async e => {
      const by = dlg.querySelector('#fxBy').value.trim(); const note = dlg.querySelector('#fxNote').value.trim();
      if (!photos.length) return toast('조치 후 사진을 넣어 주세요.');
      if (!by) return toast('조치한 사람 이름을 적어 주세요.');
      e.target.disabled = true; e.target.textContent = '올리는 중';
      try {
        const up = await inParallel(photos, 3, p => API.uploadPhoto(p, { inspectionId: x.id, storeId: x.storeId, no, kind: 'after' }));
        for (const p of photos) await API.deleteLocalPhoto(p);
        localStorage.setItem('inspect.manager', by);
        const nx = await API.fix(x.id, no, { photos: up, note, by, at: fixAt });
        closeDlg(); toast(nx._already ? '이미 다른 조치 완료가 올라와 있어 그 기록을 보여 드립니다.' : '조치 완료를 올렸습니다.'); renderResult(nx);
      } catch (er) { toast(er.message); e.target.disabled = false; e.target.textContent = '올리기'; }
    };
  }
  // 교육조치 완료: 교육 내용·교육한 사람만 있으면 됨. 주방 점검은 사진도 찍어 같이 올릴 수 있음(없어도 됨, 카메라로만. 12-28 과장님)
  function eduDialog(x, no, it, dlg, fixAt) {
    const cam = x.type === 'kitchen'; let photos = [], closed = false;
    const meta = { inspectionId: x.id, storeId: x.storeId, no, kind: 'after' };
    dlg.innerHTML = `<div class="pop" role="dialog" aria-label="교육 완료 올리기"><h3>${esc(it.title)}</h3><p class="pop-s">교육조치 항목입니다. ${cam ? '누구에게 어떤 교육을 했는지 적어 올려 주세요. 사진은 찍어서 같이 올릴 수 있습니다(없어도 됩니다).' : '사진 없이 누구에게 어떤 교육을 했는지 적어 올려 주세요.'}</p>
      ${cam ? `<div id="fxPh"></div>
      <button class="btn btn-line" id="fxAdd" ${isPc ? 'disabled' : ''}>${ICON.camera} 사진 찍기</button>
      ${isPc ? '<p class="pc-hint">사진은 휴대폰 카메라로만 찍을 수 있습니다.</p>' : ''}` : ''}
      <label class="fld"><span>교육 내용</span><textarea id="fxNote" rows="3" maxlength="1000" placeholder="예: 주방 직원 4명에게 칼·도마 구분 사용 교육"></textarea></label>
      <label class="fld"><span>교육한 사람</span><input id="fxBy" maxlength="30" value="${esc(localStorage.getItem('inspect.manager') || '')}"></label>
      <div class="actions"><button class="btn btn-line" id="fxCancel">취소</button><button class="btn btn-main" id="fxSave">올리기</button></div></div>`;
    document.body.appendChild(dlg);
    if (cam) dlg.querySelector('#fxAdd').onclick = async () => {
      const ids = await pickPhotos({ camera: true });
      if (closed) { ids.forEach(r => API.deleteLocalPhoto(r)); return; } // 사진을 넣는 사이 창을 닫음
      photos = photos.concat(ids); dlg.querySelector('#fxPh').innerHTML = photoStrip(photos); fillPhotos(dlg);
      ids.forEach(r => API.uploadPhoto(r, meta).catch(() => {})); // 미리 올림
    };
    const prevPaste = pasteTarget; if (cam) pasteTarget = () => toast('조치 사진은 카메라로 찍어야 올릴 수 있습니다.');
    const closeDlg = () => { closed = true; pasteTarget = prevPaste; dlg.remove(); };
    dlg.querySelector('#fxCancel').onclick = async () => { for (const p of photos) await API.deleteLocalPhoto(p); closeDlg(); };
    dlg.querySelector('#fxSave').onclick = async e => {
      const by = dlg.querySelector('#fxBy').value.trim(); const note = dlg.querySelector('#fxNote').value.trim();
      if (cam && shrinking) return toast('사진을 넣는 중입니다. 잠시 뒤 다시 눌러 주세요.');
      if (!note) return toast('교육 내용을 적어 주세요.');
      if (!by) return toast('교육한 사람 이름을 적어 주세요.');
      e.target.disabled = true; e.target.textContent = '올리는 중';
      try {
        const up = await inParallel(photos, 3, p => API.uploadPhoto(p, meta));
        for (const p of photos) await API.deleteLocalPhoto(p);
        localStorage.setItem('inspect.manager', by);
        const nx = await API.fix(x.id, no, { kind: 'edu', photos: up, note, by, at: fixAt });
        closeDlg(); toast(nx._already ? '이미 다른 조치 완료가 올라와 있어 그 기록을 보여 드립니다.' : '교육 완료를 올렸습니다.'); renderResult(nx);
      } catch (er) { toast(er.message); e.target.disabled = false; e.target.textContent = '올리기'; }
    };
  }
  // 본사만: 올라온 조치 고치기(12-18 과장님). 내용·조치한 사람 고치기, 잘못 올라온 사진 빼기, 조치 되돌리기(매장이 다시 올림)
  function fixEditDialog(x, no) {
    const it = CL[x.type].items.find(i => i.no === no); const f = x.items[no].fix; if (!f) return;
    const edu = f.kind === 'edu'; let keep = (f.photos || []).slice(); const reqId = API.uid();
    const dlg = document.createElement('div'); dlg.className = 'sheet-pop';
    dlg.innerHTML = `<div class="pop" role="dialog" aria-label="조치 수정"><h3>${esc(it.title)}</h3><p class="pop-s">매장이 올린 ${edu ? '교육 조치' : '조치'}를 고칩니다. 고친 기록은 이 항목 아래에 남습니다.</p>
      ${edu ? (keep.length ? '<p class="pop-s">잘못 올라온 사진은 ×로 뺄 수 있습니다.</p><div id="fePh"></div>' : '') : '<p class="pop-s">잘못 올라온 사진은 ×로 뺄 수 있습니다. 사진을 새로 받아야 하면 아래 「조치 되돌리기」를 눌러 매장이 다시 올리게 하세요.</p><div id="fePh"></div>'}
      <label class="fld"><span>${edu ? '교육 내용' : '조치 내용'}</span><textarea id="feNote" rows="3" maxlength="1000">${esc(f.note || '')}</textarea></label>
      <label class="fld"><span>${edu ? '교육한 사람' : '조치한 사람'}</span><input id="feBy" maxlength="30" value="${esc(f.by || '')}"></label>
      <label class="fld"><span>고친 사람</span><input id="feEd" maxlength="30" value="${esc(localStorage.getItem('inspect.inspector') || '')}"></label>
      <div class="actions"><button class="btn btn-line" id="feCancel">닫기</button><button class="btn btn-main" id="feSave">저장</button></div>
      <button class="btn btn-quiet" id="feUndo">조치 되돌리기</button></div>`;
    document.body.appendChild(dlg);
    const draw = () => { const el = dlg.querySelector('#fePh'); if (!el) return; el.innerHTML = photoStrip(keep, true) || '<p class="none">남은 사진 없음</p>'; fillPhotos(dlg); };
    draw();
    dlg.onclick = ev => {
      const t = ev.target.closest('[data-act]'); if (!t) return;
      if (t.dataset.act === 'delphoto') { ev.stopPropagation(); keep = keep.filter(r => r !== t.dataset.ref); draw(); }
      else if (t.dataset.act === 'zoom') zoom(t.src);
    };
    const editor = () => { const n = dlg.querySelector('#feEd').value.trim(); if (!n) toast('고친 사람 이름을 적어 주세요.'); else localStorage.setItem('inspect.inspector', n); return n; };
    const send = async (btn, edit, label, done) => {
      btn.disabled = true; const old = btn.textContent; btn.textContent = label;
      try { const nx = await API.editFix(x.id, no, Object.assign({ reqId, base: f.editedAt || f.at }, edit)); dlg.remove(); toast(nx._same ? '바뀐 내용이 없습니다.' : done); renderResult(nx); }
      catch (er) { toast(er.message); btn.disabled = false; btn.textContent = old; }
    };
    dlg.querySelector('#feCancel').onclick = () => dlg.remove();
    dlg.querySelector('#feSave').onclick = e => {
      const note = dlg.querySelector('#feNote').value.trim(), by = dlg.querySelector('#feBy').value.trim();
      if (edu && !note) return toast('교육 내용을 비울 수 없습니다.');
      if (!by) return toast((edu ? '교육한' : '조치한') + ' 사람 이름을 적어 주세요.');
      if (!edu && !keep.length) return toast('사진을 모두 뺄 수는 없습니다. 사진이 잘못됐으면 「조치 되돌리기」를 눌러 주세요.');
      const ed = editor(); if (!ed) return;
      send(e.target, { note, by, photos: keep, editor: ed }, '저장하는 중', '조치를 고쳤습니다.');
    };
    dlg.querySelector('#feUndo').onclick = e => {
      const ed = editor(); if (!ed) return;
      const lockMsg = isLocked(x) ? `\n지금은 조치 기한(${fmtDateY(x.dueDate)})이 ${LOCK_DAYS}일 넘게 지나 매장이 다시 올릴 수 없습니다. 되돌린 뒤 기한을 늘려 주세요.` : '';
      if (!confirm(`이 조치를 되돌릴까요?\n올라온 ${edu ? '교육 내용' : '사진·내용'}이 조치 완료에서 빠지고, 매장이 다시 올려야 합니다.${lockMsg}`)) return;
      send(e.target, { cancel: true, editor: ed }, '되돌리는 중', '조치를 되돌렸습니다. 매장이 다시 올려야 합니다.');
    };
  }
  async function dueDialog(x) {
    const dlg = document.createElement('div'); dlg.className = 'sheet-pop';
    dlg.innerHTML = `<div class="pop" role="dialog" aria-label="조치 기한 바꾸기"><h3>조치 기한 바꾸기</h3><p class="pop-s">조치가 오래 걸리는 경우에만 늘려 주세요. 기한이 ${LOCK_DAYS}일 넘게 지나면 매장에서 조치를 올릴 수 없고 최하위 등급(D)이 됩니다.</p>
      <label class="fld"><span>새 기한</span><input id="dDate" type="date" value="${esc(x.dueDate || addDays(today(), 1))}"></label>
      <label class="fld"><span>바꾼 사람</span><input id="dBy" maxlength="30" value="${esc(localStorage.getItem('inspect.inspector') || '')}"></label>
      <div class="actions"><button class="btn btn-line" id="dCancel">취소</button><button class="btn btn-main" id="dSave">저장</button></div></div>`;
    document.body.appendChild(dlg);
    dlg.querySelector('#dCancel').onclick = () => dlg.remove();
    dlg.querySelector('#dSave').onclick = async e => {
      const due = dlg.querySelector('#dDate').value, by = dlg.querySelector('#dBy').value.trim();
      if (!due) return toast('새 기한을 골라 주세요.'); if (!by) return toast('바꾼 사람 이름을 적어 주세요.');
      e.target.disabled = true; e.target.textContent = '저장하는 중';
      try { const nx = await API.setDue(x.id, due, by); dlg.remove(); toast(`조치 기한을 ${fmtDateY(due)}로 바꿨습니다.`); renderResult(nx); }
      catch (er) { toast(er.message); e.target.disabled = false; e.target.textContent = '저장'; }
    };
  }
  function downloadBlob(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- 결과 그림(카톡용) ----------
  async function summaryImage(x) {
    const cl = CL[x.type]; const g = xGrade(x); const secs = sections(cl); const ded = deducted(cl, x);
    const W = 900, rowH = 46; const H = 360 + (secs.length + (x.penalty ? 1 : 0)) * rowH + 70 + Math.min(ded.length, 10) * 40 + 70;
    const c = document.createElement('canvas'); c.width = W; c.height = H; const t = c.getContext('2d');
    const F = '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif';
    const GC = { A: '#2D6A4F', B: '#2F5E86', C: '#B6731A', D: '#9E3324', KO: '#1B1F1D' };
    t.fillStyle = '#FFFFFF'; t.fillRect(0, 0, W, H);
    t.fillStyle = '#08261C'; t.fillRect(0, 0, W, 132);
    t.fillStyle = '#C9A24A'; t.font = `600 24px ${F}`; t.fillText('LEEJUNG GROUP  ' + cl.name, 48, 54);
    t.fillStyle = '#FFFFFF'; t.font = `bold 40px ${F}`; t.fillText(storeName(x.storeId), 48, 104);
    t.fillStyle = '#1B1F1D'; t.font = `bold 96px ${F}`; t.fillText(num(x.total), 48, 262);
    const nw = t.measureText(num(x.total)).width;
    t.font = `bold 34px ${F}`; t.fillText('점', 56 + nw, 262);
    t.fillStyle = GC[g.g]; t.fillRect(W - 48 - 96, 178, 96, 96);
    t.fillStyle = '#FFFFFF'; t.font = `bold ${g.g.length > 1 ? 46 : 58}px ${F}`; t.textAlign = 'center'; t.fillText(g.g, W - 48 - 48, 247); t.textAlign = 'left';
    t.fillStyle = '#C9A24A'; t.fillRect(48, 292, W - 96, 3);
    t.fillStyle = '#6E6A63'; t.font = `24px ${F}`;
    t.fillText(`${g.label}   ${fmtDateY(x.date)}   ${byName(x.by)}   점검자 ${x.inspector}`, 48, 334);
    let y = 372;
    for (const sec of secs) {
      const v = (x.subs || {})[sec.name] || 0;
      t.fillStyle = '#1B1F1D'; t.font = `22px ${F}`; t.fillText(sec.name, 48, y + 22);
      t.fillStyle = '#E4E8E4'; t.fillRect(270, y + 9, 460, 14);
      t.fillStyle = v === sec.max ? '#2D6A4F' : '#08261C'; t.fillRect(270, y + 9, 460 * v / sec.max, 14);
      t.fillStyle = '#1B1F1D'; t.font = `bold 22px ${F}`; t.textAlign = 'right'; t.fillText(`${num(v)} / ${sec.max}`, W - 48, y + 24); t.textAlign = 'left';
      y += rowH;
    }
    if (x.penalty) {
      t.fillStyle = '#9E3324'; t.font = `22px ${F}`; t.fillText('중대사항 추가 감점', 48, y + 22);
      t.font = `bold 22px ${F}`; t.textAlign = 'right'; t.fillText(`−${num(x.penalty)}`, W - 48, y + 24); t.textAlign = 'left';
      y += rowH;
    }
    y += 34; t.fillStyle = '#08261C'; t.font = `bold 24px ${F}`; t.fillText(ded.length ? `감점 항목 ${ded.length}개` : '감점 항목 없음', 48, y); y += 10;
    for (const it of ded.slice(0, 10)) {
      const v = x.items[it.no]; y += 40;
      const crit = x.critical && x.critical.includes(it.no);
      t.fillStyle = crit ? '#9E3324' : '#1B1F1D'; t.font = `22px ${F}`;
      let label = `${it.no}. ${it.title}`; if (label.length > 26) label = label.slice(0, 25) + '…';
      t.fillText(label + (crit ? (it.crit ? '  (중대사항)' : '  (중요도 상 0점)') : ''), 48, y);
      t.fillStyle = '#1B1F1D'; t.font = `bold 22px ${F}`; t.textAlign = 'right'; t.fillText(`${num(v.score)} / ${it.max}`, W - 48, y); t.textAlign = 'left';
    }
    if (ded.length > 10) { y += 40; t.fillStyle = '#6E6A63'; t.font = `20px ${F}`; t.fillText(`외 ${ded.length - 10}개`, 48, y); }
    if (x.dueDate) { t.fillStyle = '#6E6A63'; t.font = `22px ${F}`; t.fillText(`조치 기한 ${fmtDateY(x.dueDate)}`, 48, H - 34); }
    return new Promise(res => c.toBlob(res, 'image/png'));
  }

  // ---------- 본사 취합 ----------
  async function viewHq() {
    const seq = routeSeq; const s = API.session(); if (s.role !== 'hq') return go('#/');
    const cached = API.cachedList();
    if (cached) renderHq(cached); else $app.innerHTML = bar('전 매장 취합', '#/') + '<main class="page"><p class="empty">불러오는 중</p></main>';
    try { const fresh = await API.list(); if (seq === routeSeq && (!cached || JSON.stringify(fresh) !== JSON.stringify(cached))) renderHq(fresh); }
    catch (e) { if (!cached && seq === routeSeq) $app.querySelector('main').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  function renderHq(list) {
    const months = [...new Set(list.map(x => x.date.slice(0, 7)))].sort().reverse();
    const cur = today().slice(0, 7); if (!months.includes(cur)) months.unshift(cur);
    const m = sessionStorage.getItem('inspect.hqMonth') || months[0];
    const inMonth = list.filter(x => x.date.slice(0, 7) === m);
    const latest = (sid, type) => inMonth.filter(x => x.storeId === sid && x.type === type).sort((a, b) => b.date.localeCompare(a.date) || (b.submittedAt || '').localeCompare(a.submittedAt || ''))[0];
    const cell = x => x ? `<a href="#/r/${encodeURIComponent(x.id)}" class="cellx">${gradeTileX(x, 'gt-sm')}<b>${num(x.total)}</b><small>${fmtDate(x.date)} ${esc(x.inspector || '')}</small></a>` : '<span class="dash">없음</span>';
    // 매장 순위(12-18): 그달 마지막 점검 점수들의 평균이 높은 순. 조치 기한이 5일 넘게 지난 점검이 있는 매장은 맨 아래(최하위), 점검이 없는 매장은 그 뒤
    const TYPES = ['meat', 'kitchen', 'mood']; // 본사 화면 순서: 육부·주방·홀(무드)(12-18 과장님)
    const ranked = STORES.map(st => {
      const xs = TYPES.map(t => latest(st.id, t)).filter(Boolean);
      return { st, avg: xs.length ? xs.reduce((a, b) => a + b.total, 0) / xs.length : null, lock: inMonth.some(x => x.storeId === st.id && isLocked(x)) };
    }).sort((a, b) => (a.avg == null) - (b.avg == null) || a.lock - b.lock || (b.avg || 0) - (a.avg || 0));
    ranked.forEach((r, i) => { const p = ranked[i - 1]; r.rank = r.avg == null ? null : p && p.avg === r.avg && p.lock === r.lock ? p.rank : i + 1; });
    const freq = {};
    for (const x of inMonth) for (const it of deducted(CL[x.type], x)) { const k = x.type + ':' + it.no; freq[k] = (freq[k] || 0) + 1; }
    const top = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => { const [t, no] = k.split(':'); return { t, it: CL[t].items.find(i => String(i.no) === no), n }; });
    const todo = [];
    for (const x of list) { const o = openFixes(x); if (o) todo.push({ x, o, late: !!(x.dueDate && x.dueDate < today()) }); }
    todo.sort((a, b) => (b.late - a.late) || (a.x.dueDate || '').localeCompare(b.x.dueDate || ''));
    const avg = t => { const v = STORES.map(st => latest(st.id, t)).filter(Boolean); return (v.length ? num(v.reduce((a, b) => a + b.total, 0) / v.length) : '없음') + `<small class="avg-n">${v.length}/${STORES.length}곳</small>`; };
    const [yy, mm] = m.split('-');
    $app.innerHTML = bar('전 매장 취합', '#/') + `<main class="page">
      <label class="fld"><span>월</span><select id="hqM">${months.map(x => { const [a, b] = x.split('-'); return `<option value="${x}" ${x === m ? 'selected' : ''}>${a}년 ${Number(b)}월</option>`; }).join('')}</select></label>
      <div class="sheet kpis kpis-3">
        <div><small>육부 평균</small><b>${avg('meat')}</b></div><div><small>주방 평균</small><b>${avg('kitchen')}</b></div><div><small>홀 평균</small><b>${avg('mood')}</b></div>
      </div>
      <div class="sheet kpis kpis-2">
        <div><small>이달 점검</small><b>${inMonth.length}건</b></div><div><small>남은 조치</small><b>${todo.reduce((a, b) => a + b.o, 0)}건</b></div>
      </div>
      <h2 class="h2">매장별 순위 <small>그달 마지막 점검의 평균, 높은 순</small></h2>
      <div class="sheet"><table class="grid"><thead><tr><th>매장</th><th>육부</th><th>주방</th><th>홀</th></tr></thead><tbody>
        ${ranked.map(({ st, avg, lock, rank }) => `<tr class="${lock ? 'rk-lock' : ''}"><th scope="row"><span class="rk">${rank || '-'}</span><span class="rk-n">${esc(st.name)}<small>${avg == null ? '점검 없음' : `평균 ${num(Math.round(avg * 10) / 10)}점`}${lock ? ' · 기한 지남(D)' : ''}</small></span></th>${TYPES.map(t => `<td>${cell(latest(st.id, t))}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>
      <h2 class="h2">자주 감점된 항목</h2>
      ${top.length ? `<div class="sheet">${top.map(r => `<div class="mini"><span class="mini-t">${esc(r.it.title)}<small>${esc(CL[r.t].name)}</small></span><b>${r.n}곳</b></div>`).join('')}</div>` : '<p class="empty">이달 감점 기록이 없습니다.</p>'}
      <h2 class="h2">조치가 남은 점검</h2>
      ${todo.length ? `<div class="sheet rows">${todo.map(r => `<a class="row" href="#/r/${encodeURIComponent(r.x.id)}">${gradeTileX(r.x)}
        <span class="row-m"><b>${esc(storeName(r.x.storeId))} ${esc(CL[r.x.type].name)}</b><small><span>${fmtDate(r.x.date)} 점검</span><span>기한 ${fmtDate(r.x.dueDate) || '없음'}</span>${openText(r.x) ? `<span>${esc(openText(r.x))}</span>` : ''}</small></span>
        <span class="flags"><em class="flag ${r.late ? 'flag-red' : 'flag-wait'}">${isLocked(r.x) ? '막힘' : r.late ? '기한 지남' : '조치'} ${r.o}건</em></span></a>`).join('')}</div>` : '<p class="empty">남은 조치가 없습니다.</p>'}
      <button class="btn btn-main" id="hqX">${yy}년 ${Number(mm)}월 취합 엑셀 받기</button>
    </main>`;
    document.getElementById('hqM').onchange = e => { sessionStorage.setItem('inspect.hqMonth', e.target.value); renderHq(list); };
    document.getElementById('hqX').onclick = async e => {
      const b = e.target; b.disabled = true; const t = b.textContent; b.textContent = '엑셀 만드는 중';
      try { await window.XLS.monthly(m, inMonth, list); } catch (er) { toast('엑셀을 만들지 못했습니다. ' + er.message); }
      b.disabled = false; b.textContent = t;
    };
  }

  // ---------- 길 찾기 ----------
  async function route() {
    routeSeq++; pasteTarget = null;
    window.scrollTo(0, 0);
    const s = API.session();
    const h = location.hash.replace(/^#\/?/, '').split('/');
    if (!s) return viewLogin();
    if (h[0] === 'check') return viewCheck(h[1], h[2], h[3] ? decodeURIComponent(h[3]) : null);
    if (h[0] === 'finish') return viewFinish(h[1], h[2], h[3] ? decodeURIComponent(h[3]) : null);
    if (h[0] === 'edit') return startEdit(decodeURIComponent(h[1]));
    if (h[0] === 'r') return viewResult(decodeURIComponent(h[1]));
    if (h[0] === 'hq') return viewHq();
    return viewHome();
  }
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); go(g.dataset.go); return; }
    if (e.target.closest('[data-act="logout"]') && confirm('로그아웃할까요? 다음에 들어올 때 비밀번호를 다시 넣어야 합니다. 쓰던 점검은 이 휴대폰에 남아 있습니다.')) { API.logout(); toast('로그아웃했습니다.'); go('#/'); }
  });
  window.addEventListener('hashchange', route);
  window.APP = { CL, itemScore, grade, sections, deducted, storeName, num, downloadBlob, fmtDate, xGrade, isLocked };
  route();

  let swPending = false;
  const busyNow = () => submitting > 0 || /^#\/(check|finish)\//.test(location.hash) || !!document.querySelector('.sheet-pop') || !!document.querySelector('#fSubmit:disabled');
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return; // 처음 설치 때는 그대로
      if (busyNow()) { swPending = true; return toast('새 버전이 있습니다. 이 점검을 마치면 저절로 바뀝니다.'); }
      reloaded = true; location.reload();
    });
    const later = () => { // 점검·마무리 화면을 벗어나거나 진행 중이던 제출이 끝나면 그때 새 판으로
      if (swPending && !reloaded && !busyNow()) { flushDraft(); reloaded = true; setTimeout(() => location.reload(), 600); }
    };
    window.addEventListener('hashchange', later);
    afterSubmit = ok => { if (ok) setTimeout(later, 3000); }; // 성공 안내(2.8초)를 본 뒤에. 실패면 안내를 지우지 않게 다음 화면 이동 때
    navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  }
})();
