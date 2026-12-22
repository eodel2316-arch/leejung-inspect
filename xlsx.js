// 엑셀 내보내기: 점검 1건 = 원본 양식에 채우기, 월 취합 = 새 통합문서
(function () {
  const EXCELJS = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  let loading = null;
  function load() {
    if (window.ExcelJS) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = EXCELJS; s.onload = res;
      s.onerror = () => { loading = null; rej(new Error('엑셀 도구를 못 불러왔습니다(인터넷 확인)')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  const A = () => window.APP;
  const korDate = d => { const [y, m, dd] = d.split('-'); return `${y}년 ${Number(m)}월 ${Number(dd)}일`; };

  async function save(wb, name) {
    wb.calcProperties = Object.assign({}, wb.calcProperties, { fullCalcOnLoad: true });
    const buf = await wb.xlsx.writeBuffer();
    A().downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
  }

  // 점검 1건 → 원본 점검표 양식 그대로 채운 파일
  async function inspection(x) {
    await load();
    const cl = A().CL[x.type];
    const buf = await (await fetch('templates/' + x.type + '.xlsx')).arrayBuffer();
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
    const ws = wb.worksheets[0];
    const store = A().storeName(x.storeId);
    ws.getCell('H1').value = '점검일 : ' + korDate(x.date);
    ws.getCell('B3').value = store;
    const who = (x.by === 'hq' ? '본사 ' : '') + x.inspector;
    const mgr = x.confirmedBy || '';
    if (x.type === 'mood') {
      ws.getCell('D3').value = `점검자 : ${who}     점장 : ${mgr}`;
      for (const it of cl.items) {
        const v = x.items[it.no];
        ws.getCell('H' + it.row).value = v.score;
        ws.getCell('J' + it.row).value = noteText(cl, v);
      }
      ws.getCell('A33').value = x.notes || '';
      ws.getCell('A35').value = x.dueDate ? '조치 기한 : ' + korDate(x.dueDate) : '';
    } else {
      // 육부·주방은 같은 칸 배치(G 득점·I 비고), 특이사항 줄만 다름(육부 39, 주방 52)
      const L = x.type === 'kitchen' ? { who: '주방장', note: 52 } : { who: '육부장', note: 39 };
      ws.getCell('E3').value = `${L.who}(점검자) : ${who}     점장 : ${mgr}`;
      for (const it of cl.items) {
        const v = x.items[it.no];
        ws.getCell('G' + it.row).value = v.score;
        ws.getCell('I' + it.row).value = noteText(cl, v);
      }
      // 조치 기한을 앞에 둠(특이사항이 아주 길어 칸 높이 한도에 걸려도 기한은 인쇄되게)
      const N = 'A' + L.note;
      ws.getCell(N).value = (x.dueDate ? '조치 기한 : ' + korDate(x.dueDate) + '\n' : '') + '특이사항 : ' + (x.notes || '');
      ws.getCell(N).alignment = { wrapText: true, vertical: 'top' };
      try { ws.mergeCells(`A${L.note}:I${L.note}`); } catch (e) { /* 이미 합쳐짐 */ }
      // 칸 높이: 엔터로 나눈 줄마다 (글자 수 ÷ 60, 올림) 줄씩 더함
      const lines = String(ws.getCell(N).value).split(/\r?\n/).reduce((a, l) => a + Math.max(1, Math.ceil(l.length / 60)), 0);
      ws.getRow(L.note).height = Math.min(200, 18 * Math.max(2, lines));
      ws.pageSetup.printArea = 'A1:I' + L.note; // 인쇄할 때 특이사항·조치 기한이 빠지지 않게
    }
    fillResults(ws, x.type, cl);
    await save(wb, `${store}_${cl.name}_${x.date}.xlsx`);
  }
  // 양식의 합계·소계·등급 수식은 그대로 두고 결과도 함께 적음(휴대폰 미리보기·다시 계산 안 하는 프로그램에서도 점수가 보이게)
  function fillResults(ws, type, cl) {
    const num = a => { const v = ws.getCell(a).value; return typeof v === 'number' ? v : (v && typeof v.result === 'number' ? v.result : null); };
    const sum = (col, a, b) => { let t = 0, n = 0; for (let r = a; r <= b; r++) { const v = num(col + r); if (v != null) { t += v; n++; } } return { t: Math.round(t * 10) / 10, n }; };
    const gr = t => t >= 90 ? 'A (우수)' : t >= 80 ? 'B (양호)' : t >= 70 ? 'C (보통)' : 'D (개선 필요)';
    ws.eachRow(row => row.eachCell(c => {
      const f = c.formula || (c.value && c.value.formula); if (!f || c.value && c.value.sharedFormula) return;
      const m = /^IF\(COUNT\(([A-Z])(\d+):[A-Z](\d+)\)=0,"",SUM\([A-Z]\d+:[A-Z]\d+\)\)$/.exec(f) || /^SUM\(([A-Z])(\d+):[A-Z](\d+)\)$/.exec(f);
      if (m) { const s = sum(m[1], +m[2], +m[3]); c.value = { formula: f, result: s.n ? s.t : '' }; }
    }));
    if (type === 'mood') {
      const t = sum('H', 6, 29);
      ws.getCell('H30').value = { formula: 'IF(COUNT(H6:H29)=0,"",SUM(H6:H29))', result: t.t };
      ws.getCell('G3').value = { formula: 'H30', result: t.t };
      const f = ws.getCell('I3').formula; if (f) ws.getCell('I3').value = { formula: f, result: gr(t.t) };
    } else if (type === 'kitchen') {
      // 합계 38줄, 중대사항 추가 감점 39줄, 최종 점수 40줄
      const last = 5 + cl.items.length, T = last + 1, P = last + 2, FIN = last + 3;
      const crit = cl.items.filter(it => it.crit).map(it => it.row);
      const t = sum('G', 6, last); const c0 = crit.filter(r => num('G' + r) === 0).length; const pen = -(cl.penalty || 0) * c0;
      const fin = Math.max(0, Math.round((t.t + pen) * 10) / 10);
      const keep = (a, result) => { const f = ws.getCell(a).formula; if (f) ws.getCell(a).value = { formula: f, result }; };
      keep('G' + T, t.t); keep('G' + P, pen); keep('G' + FIN, fin); keep('H' + FIN, fin + '점');
      ws.getCell('G3').value = { formula: 'H' + FIN, result: fin + '점' };
      if (c0) ws.getCell('I3').value = 'KO (중대사항 위반)'; else keep('I3', gr(fin));
    } else {
      const t = sum('G', 6, 27);
      ws.getCell('G28').value = { formula: 'SUM(G6:G27)', result: t.t };
      const f28 = ws.getCell('H28').formula; if (f28) ws.getCell('H28').value = { formula: f28, result: t.t + '점' };
      ws.getCell('G3').value = { formula: 'H28', result: t.t + '점' };
      const f = ws.getCell('I3').formula; if (f) ws.getCell('I3').value = { formula: f, result: gr(t.t) };
    }
  }
  function noteText(cl, v) {
    const p = [];
    if (cl.scoring === 'deduct') { if (v.light) p.push(`가벼운 문제 ${v.light}`); if (v.big) p.push(`큰 문제 ${v.big}`); }
    if (v.note) p.push(v.note);
    if (v.edu && !v.fix) p.push('교육조치');
    if (v.fix) p.push((v.fix.kind === 'edu' ? '교육 완료: ' : '조치 완료: ') + (v.fix.note || '') + ' (' + (v.fix.at || '').slice(0, 10) + ')');
    return p.join(' / ');
  }

  // 월 취합 → 매장별·점검목록·항목별 시트
  async function monthly(month, inMonth, all) {
    await load();
    const { CL, sections, deducted, storeName, xGrade } = A(); const gOf = x => xGrade(x).g; // 기한 5일 넘긴 점검은 D
    const wb = new ExcelJS.Workbook();
    const head = (ws, cols) => {
      ws.columns = cols;
      const r = ws.getRow(1); r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4D3A' } };
      r.alignment = { vertical: 'middle', horizontal: 'center' }; ws.views = [{ state: 'frozen', ySplit: 1 }];
    };
    const latest = (sid, t) => inMonth.filter(x => x.storeId === sid && x.type === t).sort((a, b) => b.date.localeCompare(a.date))[0];

    const s1 = wb.addWorksheet('매장별');
    head(s1, [{ header: '매장', key: 's', width: 20 },
      { header: '무드 점수', key: 'm', width: 10 }, { header: '무드 등급', key: 'mg', width: 10 }, { header: '무드 점검일', key: 'md', width: 12 }, { header: '무드 구분', key: 'mb', width: 10 },
      { header: '육부 점수', key: 'p', width: 10 }, { header: '육부 등급', key: 'pg', width: 10 }, { header: '육부 점검일', key: 'pd', width: 12 }, { header: '육부 구분', key: 'pb', width: 10 },
      { header: '주방 점수', key: 'k', width: 10 }, { header: '주방 등급', key: 'kg', width: 10 }, { header: '주방 점검일', key: 'kd', width: 12 }, { header: '주방 구분', key: 'kb', width: 10 }]);
    for (const st of window.APP_CONFIG.STORES) {
      const m = latest(st.id, 'mood'), p = latest(st.id, 'meat'), k = latest(st.id, 'kitchen');
      s1.addRow({ s: st.name,
        m: m ? m.total : '', mg: m ? gOf(m) : '', md: m ? m.date : '', mb: m ? (m.by === 'hq' ? '본사' : '매장') : '',
        p: p ? p.total : '', pg: p ? gOf(p) : '', pd: p ? p.date : '', pb: p ? (p.by === 'hq' ? '본사' : '매장') : '',
        k: k ? k.total : '', kg: k ? gOf(k) : '', kd: k ? k.date : '', kb: k ? (k.by === 'hq' ? '본사' : '매장') : '' });
    }

    const s2 = wb.addWorksheet('점검목록');
    const secCols = t => sections(CL[t]).map(s => s.name);
    head(s2, [{ header: '점검일', key: 'd', width: 12 }, { header: '매장', key: 's', width: 20 }, { header: '종류', key: 't', width: 10 },
      { header: '구분', key: 'b', width: 8 }, { header: '점검자', key: 'i', width: 10 }, { header: '총점', key: 'tot', width: 8 }, { header: '등급', key: 'g', width: 6 },
      { header: '점장 확인', key: 'c', width: 18 }, { header: '감점 항목', key: 'n', width: 10 }, { header: '조치 완료', key: 'f', width: 10 },
      { header: '조치 기한', key: 'due', width: 12 }, { header: '구분별 소계', key: 'sub', width: 60 }, { header: '특이사항', key: 'no', width: 40 }]);
    for (const x of inMonth.slice().sort((a, b) => a.date.localeCompare(b.date))) {
      const ded = deducted(CL[x.type], x);
      s2.addRow({ d: x.date, s: storeName(x.storeId), t: CL[x.type].name, b: x.by === 'hq' ? '본사' : '매장', i: x.inspector,
        tot: x.total, g: gOf(x), c: x.confirmedAt ? `${x.confirmedBy} ${x.confirmedAt.slice(0, 10)}` : '확인 전',
        n: ded.length, f: ded.filter(it => x.items[it.no].fix).length, due: x.dueDate || '',
        sub: secCols(x.type).map(k => `${k} ${(x.subs || {})[k]}`).join(' / ') + (x.penalty ? ` / 중대사항 추가 감점 −${x.penalty}` : ''), no: x.notes || '' });
    }

    const s3 = wb.addWorksheet('항목별');
    head(s3, [{ header: '점검일', key: 'd', width: 12 }, { header: '매장', key: 's', width: 20 }, { header: '종류', key: 't', width: 10 },
      { header: '구분', key: 'sec', width: 16 }, { header: '번호', key: 'no', width: 6 }, { header: '항목', key: 'it', width: 26 },
      { header: '배점', key: 'max', width: 6 }, { header: '득점', key: 'sc', width: 6 }, { header: '비고', key: 'note', width: 30 },
      { header: '조치 내용', key: 'fx', width: 30 }, { header: '조치일', key: 'fd', width: 12 }]);
    for (const x of inMonth) for (const it of CL[x.type].items) {
      const v = x.items[it.no];
      const row = s3.addRow({ d: x.date, s: storeName(x.storeId), t: CL[x.type].name, sec: it.section, no: it.no, it: it.title,
        max: it.max, sc: v.score, note: v.note || '', fx: v.fix ? (v.fix.kind === 'edu' ? '[교육] ' : '') + (v.fix.note || '') : (v.edu ? '(교육조치)' : ''), fd: v.fix ? (v.fix.at || '').slice(0, 10) : '' });
      if (v.score < it.max) row.getCell('sc').font = { bold: true, color: { argb: 'FFC8372D' } };
    }
    await save(wb, `매장점검_취합_${month}.xlsx`);
  }

  window.XLS = { inspection, monthly };
})();
