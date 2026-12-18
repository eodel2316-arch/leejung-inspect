// 저장소 연결: 구글 앱스 스크립트(API_URL 있음) 또는 시험 모드(이 브라우저의 IndexedDB)
// 구글 저장소는 한 번 부를 때 2~3초가 걸려서, 목록·기록은 휴대폰에 저장본을 두고 먼저 보여 준 뒤 뒤에서 새로 받는다.
(function () {
  const CFG = window.APP_CONFIG;
  const DEMO = !CFG.API_URL;

  // ---- IndexedDB 작은 도우미 ----
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('leejung-inspect', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('photos');
        d.createObjectStore('inspections');
        d.createObjectStore('kv');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function idb(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = tx.onabort = () => rej(tx.error || new Error('휴대폰 저장 공간에 쓰지 못했습니다'));
    });
  }
  const idbGet = (s, k) => idb(s, 'readonly', o => o.get(k));
  const idbPut = (s, k, v) => idb(s, 'readwrite', o => o.put(v, k));
  const idbDel = (s, k) => idb(s, 'readwrite', o => o.delete(k));
  const idbAll = (s) => idb(s, 'readonly', o => o.getAll());

  // 사진은 그림 파일(Blob) 그대로 넣으면 아이폰(사파리)에서 저장이 실패한다 → 숫자 데이터(ArrayBuffer)로 바꿔 저장.
  // 그래도 저장이 안 되는 휴대폰은 앱을 켜 둔 동안만 메모리에 둔다(바로 구글로 올라가므로 제출에는 지장 없음).
  const memPhotos = new Map();
  async function putPhoto(id, blob) {
    const rec = { t: blob.type || 'image/jpeg', b: await new Response(blob).arrayBuffer() };
    try { await idbPut('photos', id, rec); } catch (e) { memPhotos.set(id, blob); }
  }
  async function getPhoto(id) {
    if (memPhotos.has(id)) return memPhotos.get(id);
    let v = null; try { v = await idbGet('photos', id); } catch (e) { v = null; }
    if (!v) return null;
    return v instanceof Blob ? v : new Blob([v.b], { type: v.t });
  }
  async function delPhoto(id) { memPhotos.delete(id); try { await idbDel('photos', id); } catch (e) { /* 무시 */ } }

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const blobToDataUrl = b => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });

  // ---- 세션 ----
  // 자동 로그인: 휴대폰(localStorage)에 남겨 앱을 닫았다 열어도 그대로(180일).
  // 자동 로그인 끔: 이번에만(sessionStorage) — 앱·탭을 닫으면 로그아웃.
  function session() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem('inspect.session') || sessionStorage.getItem('inspect.session') || 'null'); } catch (e) { s = null; }
    if (s && s.exp && s.exp < Date.now()) { setSession(null); return null; } // 기간 끝남
    return s;
  }
  function setSession(s, remember) {
    localStorage.removeItem('inspect.session'); sessionStorage.removeItem('inspect.session');
    if (s) (remember === false ? sessionStorage : localStorage).setItem('inspect.session', JSON.stringify(s));
    else localStorage.removeItem('inspect.list');
    if (s && localStorage.getItem('inspect.listOwner') !== s.role + ':' + (s.storeId || '')) localStorage.removeItem('inspect.list'); // 다른 계정으로 로그인
  }

  // ---- 휴대폰 저장본(목록) ----
  // 목록 저장본에는 주인(본사/매장)을 같이 적어, 같은 휴대폰에서 다른 계정으로 들어오면 앞 사람 목록을 안 보여 줌
  const owner = () => { const s = session(); return s ? s.role + ':' + (s.storeId || '') : ''; };
  function cachedList() {
    if (!owner() || localStorage.getItem('inspect.listOwner') !== owner()) return null;
    try { return JSON.parse(localStorage.getItem('inspect.list') || 'null'); } catch (e) { return null; }
  }
  function putCache(list) {
    try { localStorage.setItem('inspect.list', JSON.stringify(list)); localStorage.setItem('inspect.listOwner', owner()); } catch (e) { /* 꽉 차면 저장 안 함 */ }
  }
  function upsertCache(x) {
    if (!x) return;
    const l = cachedList() || [];
    const i = l.findIndex(y => y.id === x.id);
    if (i >= 0) l[i] = x; else l.unshift(x);
    putCache(l);
  }

  // ---- 앱스 스크립트 호출 ----
  async function call(action, data, opt) {
    const s = session();
    const body = JSON.stringify(Object.assign({ action, token: s && s.token }, data || {}));
    let r;
    // 신호가 약해 응답이 안 오면 버튼이 '저장하는 중'에 멈춰 있지 않게 일정 시간 뒤 끊고 안내(다시 눌러도 두 번 저장되지 않음)
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const limit = (opt && opt.timeout) || (CFG.API_TIMEOUT_MS || 90000) * (action === 'uploadPhoto' ? 2 : 1);
    const timer = ctl && setTimeout(() => ctl.abort(), limit);
    try {
      r = await fetch(CFG.API_URL, { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: ctl ? ctl.signal : undefined });
    } catch (e) {
      if (e && e.name === 'AbortError') { const er = new Error('응답이 너무 늦습니다. 신호가 좋은 곳에서 다시 눌러 주세요.'); er.code = 'TIMEOUT'; throw er; }
      throw new Error('인터넷에 연결되지 않았습니다. 연결을 확인하고 다시 눌러 주세요.');
    } finally { if (timer) clearTimeout(timer); }
    let j;
    try { j = await r.json(); }
    catch (e) { throw new Error('저장소가 잠시 응답하지 않습니다. 1~2분 뒤 다시 눌러 주세요.'); } // 구글 쪽 일시 오류(글 대신 오류 화면이 옴)
    if (!j.ok) {
      if (j.code === 'AUTH') { setSession(null); setTimeout(() => location.reload(), 1500); }
      const msg = /[가-힣]/.test(j.error || '') ? j.error : '저장소에서 오류가 났습니다. 잠시 뒤 다시 눌러 주세요.';
      const er = new Error(msg); er.code = j.code; throw er;
    }
    return j;
  }

  // 같은 사진을 두 번 올리지 않도록 진행 중인 업로드를 기억
  const uploading = new Map();

  const API = {
    DEMO, uid, session,
    logout() { setSession(null); },

    async login(storeId, pw, remember) {
      if (DEMO) {
        const isHq = storeId === 'HQ';
        const ok = isHq ? pw === CFG.DEMO_HQ_PW : pw === CFG.DEMO_STORE_PW;
        if (!ok) throw new Error('비밀번호가 맞지 않습니다.');
        const s = { role: isHq ? 'hq' : 'store', storeId: isHq ? null : storeId, token: 'demo', exp: Date.now() + (remember ? 180 : 1) * 864e5 };
        setSession(s, remember); return s;
      }
      const j = await call('login', { storeId, pw, remember: !!remember });
      const s = { role: j.role, storeId: j.storeId, token: j.token, exp: Date.now() + (j.days || 1) * 864e5 - 60e3 };
      setSession(s, remember);
      API.list().catch(() => {}); // 목록을 미리 받아 둠
      return s;
    },

    // 초안(휴대폰 안)
    // 초안은 IndexedDB 에 저장. 화면을 떠나는 순간에는 IndexedDB 쓰기가 끝나기 전에 끊길 수 있어 localStorage 에도 바로 적어 둠
    async saveDraft(key, d) {
      d.savedAt = Date.now(); await idbPut('kv', 'draft:' + key, d);
      try { const f = JSON.parse(localStorage.getItem('inspect.flush:' + key) || 'null'); if (f && f.savedAt <= d.savedAt) localStorage.removeItem('inspect.flush:' + key); } catch (e) {}
    },
    saveDraftNow(key, d) {
      d.savedAt = Date.now();
      try { localStorage.setItem('inspect.flush:' + key, JSON.stringify(d)); } catch (e) { /* 자리가 없으면 IndexedDB 만 */ }
      idbPut('kv', 'draft:' + key, d).catch(() => {});
    },
    async loadDraft(key) {
      const a = await idbGet('kv', 'draft:' + key).catch(() => null);
      let f = null; try { f = JSON.parse(localStorage.getItem('inspect.flush:' + key) || 'null'); } catch (e) {}
      return f && (!a || (f.savedAt || 0) > (a.savedAt || 0)) ? f : a;
    },
    async deleteDraft(key) { localStorage.removeItem('inspect.flush:' + key); await idbDel('kv', 'draft:' + key); },
    async putLocalPhoto(blob) { const id = 'l:' + uid(); await putPhoto(id, blob); return id; },
    async deleteLocalPhoto(id) { if (id && id.startsWith('l:')) await delPhoto(id); },

    async photoUrl(ref) {
      if (!ref) return '';
      if (ref.startsWith('g:')) return 'https://drive.google.com/thumbnail?id=' + ref.slice(2) + '&sz=w1200';
      const b = await getPhoto(ref);
      return b ? URL.createObjectURL(b) : '';
    },
    async photoBlob(ref) {
      if (!ref) return null;
      if (ref.startsWith('g:')) { const j = await call('getPhoto', { fileId: ref.slice(2) }); return (await fetch(j.dataUrl)).blob(); }
      return getPhoto(ref);
    },

    // 휴대폰 사진(l:)을 저장소로 올리고 저장소 참조를 돌려줌. 같은 사진을 동시에 두 번 부르면 한 번만 올림.
    uploadPhoto(ref, meta) {
      if (!ref || !ref.startsWith('l:')) return Promise.resolve(ref);
      if (uploading.has(ref)) return uploading.get(ref);
      const p = (async () => {
        const b = await getPhoto(ref); if (!b) throw new Error('사진을 찾지 못했습니다. 다시 넣어 주세요.');
        if (DEMO) { const id = 'p:' + uid(); await putPhoto(id, b); return id; }
        const j = await call('uploadPhoto', Object.assign({ dataUrl: await blobToDataUrl(b) }, meta || {}));
        return 'g:' + j.fileId;
      })();
      uploading.set(ref, p);
      p.catch(() => uploading.delete(ref));
      return p;
    },

    async submit(insp) {
      if (DEMO) await idbPut('inspections', insp.id, insp);
      else insp = (await call('submit', { inspection: insp })).inspection;
      upsertCache(insp);
      return insp;
    },

    // 제출한 점검 고치기(같은 id로 덮어씀, 점장 확인은 다시 받음)
    async update(insp) {
      if (DEMO) {
        const old = await idbGet('inspections', insp.id);
        insp.submittedAt = old.submittedAt; insp.editedAt = new Date().toISOString();
        insp.edits = (old.edits || []).concat([{ at: insp.editedAt, by: insp.editedBy || insp.inspector, before: old.total }]);
        await idbPut('inspections', insp.id, insp);
      } else insp = (await call('update', { inspection: insp })).inspection;
      upsertCache(insp);
      return insp;
    },

    cachedList,
    // 저장소에서 새로 받음(받은 것은 저장본으로)
    async list() {
      let all;
      if (DEMO) {
        const s = session();
        all = await idbAll('inspections');
        if (s && s.role === 'store') all = all.filter(x => x.storeId === s.storeId);
      } else all = (await call('list', {})).inspections;
      all.sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
      putCache(all);
      return all;
    },
    cachedGet: id => (cachedList() || []).find(x => x.id === id) || null,
    async get(id, opt) { // opt.timeout: 이 요청만 기다리는 시간(밀리초)
      const x = DEMO ? await idbGet('inspections', id) : (await call('get', { id }, opt)).inspection;
      upsertCache(x);
      return x;
    },

    async confirm(id, name) {
      let x;
      if (DEMO) {
        x = await idbGet('inspections', id);
        x.confirmedAt = new Date().toISOString(); x.confirmedBy = name;
        await idbPut('inspections', id, x);
      } else { const j = await call('confirm', { id, name }); x = j.inspection; if (j.already) x = Object.assign({}, x, { _already: true }); }
      upsertCache(x); return x;
    },

    async fix(id, no, fix) {
      let x;
      if (DEMO) {
        x = await idbGet('inspections', id);
        x.items[no].fix = fix;
        await idbPut('inspections', id, x);
      } else { const j = await call('fix', { id, no, fix }); x = j.inspection; if (j.already) x = Object.assign({}, x, { _already: true }); }
      upsertCache(x); return x;
    },

    async editFix(id, no, edit) { // 본사만: 올라온 조치 고치기·되돌리기
      let x;
      if (DEMO) {
        x = await idbGet('inspections', id); const v = x.items[no]; const f = v.fix;
        const log = { id: edit.reqId, at: new Date().toISOString(), by: edit.editor, before: { note: f.note || '', by: f.by || '', photos: (f.photos || []).length } };
        if (edit.cancel) { log.cancel = true; delete v.fix; }
        else Object.assign(f, { note: edit.note, by: edit.by, photos: (f.photos || []).filter(p => edit.photos.includes(p)), editedAt: log.at, editedBy: edit.editor });
        v.fixLog = (v.fixLog || []).concat([log]); await idbPut('inspections', id, x);
      } else { const j = await call('editFix', { id, no, edit }); x = j.inspection; if (j.same) x = Object.assign({}, x, { _same: true }); }
      upsertCache(x); return x;
    },

    async setDue(id, due, by) { // 본사만: 조치 기한 바꾸기
      let x;
      if (DEMO) { x = await idbGet('inspections', id); x.dueLog = (x.dueLog || []).concat([{ at: new Date().toISOString(), from: x.dueDate || '', to: due, by }]); x.dueDate = due; await idbPut('inspections', id, x); }
      else x = (await call('setDue', { id, due, by })).inspection;
      upsertCache(x); return x;
    },

    async remove(id) {
      if (DEMO) await idbDel('inspections', id); else await call('delete', { id });
      putCache((cachedList() || []).filter(x => x.id !== id));
    }
  };

  window.API = API;
})();
