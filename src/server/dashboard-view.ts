export function renderLoginPage(errorMessage?: string): string {
  return `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>UCHAR EXPRESS AI — Admin Kirish</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0f172a; color: #f8fafc; padding: 16px; }
    .card { width: 100%; max-width: 380px; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 28px; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
    h1 { margin: 0 0 6px; font-size: 20px; }
    p { margin: 0 0 20px; color: #94a3b8; font-size: 14px; }
    label { display: block; font-size: 13px; margin-bottom: 6px; color: #cbd5e1; }
    input { width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 15px; margin-bottom: 16px; }
    button { width: 100%; padding: 12px; border: 0; border-radius: 10px; background: #2563eb; color: #fff; font-weight: 600; font-size: 15px; cursor: pointer; }
    button:hover { background: #1d4ed8; }
    .err { background: #7f1d1d; color: #fecaca; padding: 10px 12px; border-radius: 8px; font-size: 13px; margin-bottom: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>📦 UCHAR EXPRESS AI</h1>
    <p>Faqat Administrator uchun boshqaruv paneli</p>
    ${errorMessage ? `<div class="err">${errorMessage}</div>` : ''}
    <form method="POST" action="/api/login">
      <label for="password">Admin paroli</label>
      <input id="password" name="password" type="password" placeholder="Parolni kiriting" required />
      <button type="submit">Kirish</button>
    </form>
  </div>
</body>
</html>`;
}

export function renderDashboardPage(branchName: string): string {
  return `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>UCHAR EXPRESS AI — Admin Panel</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: #0f172a; color: #f1f5f9; }
    header { background: #1e293b; border-bottom: 1px solid #334155; padding: 14px 20px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
    header h1 { margin: 0; font-size: 18px; }
    .actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .btn { padding: 8px 14px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #f8fafc; cursor: pointer; font-size: 13px; font-weight: 500; text-decoration: none; }
    .btn-primary { background: #2563eb; border-color: #2563eb; }
    .btn-green { background: #16a34a; border-color: #16a34a; }
    .btn-red { background: #dc2626; border-color: #dc2626; }
    .container { max-width: 1200px; margin: 0 auto; padding: 20px; }
    .tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 20px; }
    .tab { padding: 9px 16px; border-radius: 10px; background: #1e293b; border: 1px solid #334155; color: #cbd5e1; cursor: pointer; font-size: 14px; }
    .tab.active { background: #2563eb; color: #fff; border-color: #2563eb; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-bottom: 20px; }
    .stat { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 16px; }
    .stat .label { font-size: 12px; color: #94a3b8; margin-bottom: 6px; }
    .stat .val { font-size: 20px; font-weight: 700; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 16px; margin-bottom: 18px; overflow-x: auto; }
    h2 { margin: 0 0 12px; font-size: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #334155; }
    th { color: #94a3b8; font-weight: 600; }
    .badge { padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; display: inline-block; }
    .b-green { background: #14532d; color: #86efac; }
    .b-yellow { background: #713f12; color: #fde047; }
    .b-red { background: #7f1d1d; color: #fecaca; }
    .b-blue { background: #1e3a8a; color: #93c5fd; }
    .form-row { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    .form-row input { padding: 10px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 14px; }
    .hidden { display: none; }
    .modal { position: fixed; inset: 0; background: rgba(0,0,0,0.75); display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 50; }
    .modal.hidden { display: none; }
    .modal img { max-width: 100%; max-height: 80vh; border-radius: 12px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>📦 UCHAR EXPRESS AI — ${branchName}</h1>
    </div>
    <div class="actions">
      <input id="dateSelect" type="date" class="btn" onchange="onDateChange()" />
      <select id="periodSelect" class="btn" onchange="loadAll()">
        <option value="DAILY">Tanlangan kun</option>
        <option value="WEEKLY">Haftalik (7 kun)</option>
        <option value="MONTHLY">Oylik</option>
      </select>
      <a id="xlsxLink" href="/api/admin/export-xlsx" class="btn btn-green">📊 Oylik Excel</a>
      <a id="csvLink" href="/api/admin/export?period=DAILY" class="btn btn-primary">📥 CSV Yuklash</a>
      <button class="btn" onclick="loadAll()">🔄 Yangilash</button>
      <form method="POST" action="/api/logout" style="margin:0"><button class="btn btn-red" type="submit">Chiqish</button></form>
    </div>
  </header>

  <div class="container">
    <div class="tabs">
      <button class="tab active" onclick="showTab('overview', this)">📊 Umumiy & Kassalar</button>
      <button class="tab" onclick="showTab('zakas', this)">📦 Zakaslar</button>
      <button class="tab" onclick="showTab('expenses', this)">🧾 Xarajatlar</button>
      <button class="tab" onclick="showTab('closings', this)">🕒 Kun yakunlari</button>
      <button class="tab" onclick="showTab('employees', this)">👥 Xodimlar</button>
      <button class="tab" onclick="showTab('ai', this); loadAi()">🤖 AI Yordamchi</button>
    </div>

    <div id="tab-overview"></div>
    <div id="tab-zakas" class="hidden"></div>
    <div id="tab-expenses" class="hidden"></div>
    <div id="tab-closings" class="hidden"></div>
    <div id="tab-employees" class="hidden"></div>
    <div id="tab-ai" class="hidden">
      <div class="card">
        <h2>💬 Director AI (Savol bering)</h2>
        <form class="form-row" onsubmit="askAi(event)">
          <input id="aiQuestion" style="flex:1;min-width:240px" placeholder="Masalan: Bugun qancha pul tushdi? Qaysi kassada kamomad bor?" required />
          <button class="btn btn-primary" type="submit">So‘rash</button>
        </form>
        <div id="aiAnswer" style="white-space:pre-wrap;line-height:1.5;color:#e2e8f0"></div>
      </div>
      <div class="card">
        <h2>📊 Finance AI & 🚨 Alert AI</h2>
        <button class="btn" onclick="loadAi()" style="margin-bottom:12px">🔄 Tahlilni yangilash</button>
        <div id="aiSummary" style="white-space:pre-wrap;line-height:1.6"></div>
      </div>
    </div>
  </div>

  <div id="photoModal" class="modal hidden" onclick="this.classList.add('hidden')">
    <img id="photoImg" src="" alt="Zakas rasmi" />
  </div>

  <div id="editZakasModal" class="modal hidden">
    <div class="card" style="width:100%;max-width:420px" onclick="event.stopPropagation()">
      <h2>✏️ Zakas to‘lovini tuzatish (<span id="editZakasCodeLabel"></span>)</h2>
      <form onsubmit="submitEditZakas(event)" style="display:flex;flex-direction:column;gap:10px">
        <input type="hidden" id="editZakasCode" />
        <label style="font-size:12px;color:#94a3b8">Yangi summa (so‘m)</label>
        <input id="editZakasAmt" type="number" min="0" required />
        <label style="font-size:12px;color:#94a3b8">To‘lov usuli</label>
        <select id="editZakasMethod" class="btn">
          <option value="CASH">💵 Naqd (CASH)</option>
          <option value="CLICK">💳 Click (CLICK)</option>
          <option value="NONE">✅ To‘lovsiz (NONE)</option>
        </select>
        <label style="font-size:12px;color:#94a3b8">Sabab / Izoh</label>
        <input id="editZakasReason" placeholder="Masalan: Adashib to'langan bosilgan" required />
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
          <button type="button" class="btn" onclick="document.getElementById('editZakasModal').classList.add('hidden')">Bekor</button>
          <button type="submit" class="btn btn-green">💾 Saqlash</button>
        </div>
      </form>
    </div>
  </div>

  <script>
    const fmt = (n) => Number(n || 0).toLocaleString('uz-UZ') + " so'm";
    let currentTab = 'overview';
    const dateEl = document.getElementById('dateSelect');
    dateEl.value = new Date().toISOString().slice(0, 10);

    function onDateChange() {
      document.getElementById('periodSelect').value = 'DAILY';
      loadAll();
    }

    function showTab(name, el) {
      currentTab = name;
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      if (el) el.classList.add('active');
      ['overview','zakas','expenses','closings','employees','ai'].forEach(id => {
        document.getElementById('tab-' + id).classList.toggle('hidden', id !== name);
      });
    }

    async function checkDiscrepancyAi() {
      const box = document.getElementById('closingAiBox');
      box.classList.remove('hidden');
      box.textContent = '🤖 AI kamomad sababini tekshirmoqda...';
      const res = await fetch('/api/admin/ai/discrepancy');
      const d = await res.json();
      box.textContent = res.ok ? d.analysis : (d.error || 'Xatolik');
    }

    async function loadAi() {
      const box = document.getElementById('aiSummary');
      box.textContent = 'Tahlil qilinmoqda...';
      const res = await fetch('/api/admin/ai/summary');
      const d = await res.json();
      if (!res.ok) { box.textContent = d.error || 'Xatolik'; return; }
      const alertsText = (d.alerts || []).length
        ? d.alerts.map(a => \`• [\${a.severity}] \${a.message}\`).join('\\n')
        : '✅ Ogohlantirishlar yo‘q.';
      box.textContent = d.finance.summaryText + '\\n\\n🚨 Ogohlantirishlar:\\n' + alertsText;
    }

    async function askAi(e) {
      e.preventDefault();
      const q = document.getElementById('aiQuestion').value.trim();
      const ans = document.getElementById('aiAnswer');
      ans.textContent = 'AI javob tayyorlamoqda...';
      const res = await fetch('/api/admin/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q })
      });
      const d = await res.json();
      ans.textContent = res.ok ? d.answer : (d.error || 'Xatolik');
    }

    function openPhoto(fileId) {
      document.getElementById('photoImg').src = '/api/admin/photo/' + encodeURIComponent(fileId);
      document.getElementById('photoModal').classList.remove('hidden');
    }

    function openEditZakas(code, amount, method) {
      document.getElementById('editZakasCode').value = code;
      document.getElementById('editZakasCodeLabel').textContent = '#' + code;
      document.getElementById('editZakasAmt').value = Number(amount || 0);
      document.getElementById('editZakasMethod').value = method || 'CASH';
      document.getElementById('editZakasReason').value = '';
      document.getElementById('editZakasModal').classList.remove('hidden');
    }

    async function submitEditZakas(e) {
      e.preventDefault();
      const code = document.getElementById('editZakasCode').value;
      const amount = document.getElementById('editZakasAmt').value;
      const method = document.getElementById('editZakasMethod').value;
      const reason = document.getElementById('editZakasReason').value.trim();
      const ok = await apiPost('/api/admin/zakas/' + encodeURIComponent(code) + '/correct', {
        amount,
        method,
        reason
      });
      if (ok) {
        document.getElementById('editZakasModal').classList.add('hidden');
      }
    }

    async function apiPost(url, body) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
      const data = await res.json();
      if (!res.ok) { alert(data.error || 'Xatolik'); return false; }
      await loadAll();
      return true;
    }

    async function addEmployee(e) {
      e.preventDefault();
      const telegramId = document.getElementById('empTgId').value.trim();
      const fullName = document.getElementById('empName').value.trim();
      const phone = document.getElementById('empPhone').value.trim();
      const role = document.getElementById('empRole').value;
      if (await apiPost('/api/admin/employees', { telegramId, fullName, phone, role })) {
        document.getElementById('empTgId').value = '';
        document.getElementById('empName').value = '';
        document.getElementById('empPhone').value = '';
      }
    }

    async function loadAll() {
      const period = document.getElementById('periodSelect').value;
      const dateVal = document.getElementById('dateSelect').value;
      const query = 'period=' + encodeURIComponent(period) + '&date=' + encodeURIComponent(dateVal);
      document.getElementById('csvLink').href = '/api/admin/export?' + query;
      document.getElementById('xlsxLink').href = '/api/admin/export-xlsx?date=' + encodeURIComponent(dateVal);
      const res = await fetch('/api/admin/overview?' + query);
      if (res.status === 401) { location.reload(); return; }
      const d = await res.json();

      // 1. Overview
      const r = d.report;
      const totalCashInRegisters = (r.cashAccounts || []).reduce((s, a) => s + Number(a.expectedBalance || 0), 0);
      document.getElementById('tab-overview').innerHTML = \`
        <div class="card" style="background:linear-gradient(135deg,#052e16 0%,#0f172a 100%);border:2px solid #22c55e;margin-bottom:16px;padding:22px 24px">
          <div style="font-size:14px;color:#86efac;font-weight:700;letter-spacing:.4px">💰 KASSADA HOZIR BOR PUL (NAQD)</div>
          <div style="font-size:40px;font-weight:800;color:#4ade80;margin:6px 0 4px;line-height:1.1">\${fmt(totalCashInRegisters)}</div>
          <div style="font-size:13px;color:#cbd5e1">Naqd tushum: <b>\${fmt(r.revenue.cashGross)}</b> &nbsp;|&nbsp; Xarajatlar: <b style="color:#fca5a5">−\${fmt(r.expenses.branchCashTotal)}</b> &nbsp;|&nbsp; 💳 Click (hisobda): <b style="color:#93c5fd">\${fmt(r.click.netClickRevenue)}</b></div>
        </div>
        <div class="grid">
          <div class="stat"><div class="label">💵 Naqd tushum (jami)</div><div class="val">\${fmt(r.revenue.cashGross)}</div></div>
          <div class="stat"><div class="label">🧾 Xarajatlar (kassadan)</div><div class="val" style="color:#f87171">\${fmt(r.expenses.branchCashTotal)}</div></div>
          <div class="stat"><div class="label">💳 Click sof tushumi</div><div class="val">\${fmt(r.click.netClickRevenue)}</div></div>
          <div class="stat"><div class="label">⚖️ Kamomad / Ortiqcha</div><div class="val">\${fmt(r.closings.shortageTotal)} / \${fmt(r.closings.surplusTotal)}</div></div>
        </div>
        <div class="card">
          <h2>💳 Click to‘lovlari va Cheklar</h2>
          <table>
            <tr><th>Sana</th><th>Summa</th><th>Holat</th><th>Izoh</th><th>Click cheki</th></tr>
            \${(d.clickTxs || []).map(c => \`<tr><td>\${(c.occurredAt || '').slice(0,10)}</td><td><b>\${fmt(c.amount)}</b></td><td>\${c.status}</td><td>\${c.note || '—'}</td><td>\${c.receiptFileId ? \`<button class="btn" onclick="openPhoto('\${c.receiptFileId}')">🖼 Click cheki</button>\` : '<span class="badge b-yellow">Yuklanmagan</span>'}</td></tr>\`).join('')}
          </table>
        </div>
        <div class="card">
          <h2>📈 Oxirgi 14 kunlik grafik (Naqd / Click / Xarajat)</h2>
          <div style="display:flex;gap:14px;font-size:12px;margin-bottom:10px;color:#94a3b8">
            <span><span style="display:inline-block;width:10px;height:10px;background:#22c55e;border-radius:2px"></span> Naqd</span>
            <span><span style="display:inline-block;width:10px;height:10px;background:#3b82f6;border-radius:2px"></span> Click</span>
            <span><span style="display:inline-block;width:10px;height:10px;background:#ef4444;border-radius:2px"></span> Xarajat</span>
          </div>
          <div id="chartBox" style="display:flex;align-items:flex-end;gap:8px;height:160px;padding-top:10px;overflow-x:auto"></div>
        </div>
        <div class="card">
          <h2>💵 Kassalar holati</h2>
          <table>
            <tr><th>Kassa nomi</th><th>Turi</th><th>Kutilayotgan qoldiq</th></tr>
            \${r.cashAccounts.map(a => \`<tr><td>\${a.name}</td><td>\${a.type}</td><td><b>\${fmt(a.expectedBalance)}</b></td></tr>\`).join('')}
          </table>
        </div>
        <div class="card">
          <h2>👥 Xodimlar kesimida</h2>
          <table>
            <tr><th>Xodim</th><th>Naqd tushum</th><th>Click tushum</th><th>Xarajat</th><th>Shaxsiy qarz</th><th>Kassa qoldig‘i</th></tr>
            \${r.employeeBreakdown.map(e => \`<tr><td>\${e.employeeName}</td><td>\${fmt(e.cashCollected)}</td><td>\${fmt(e.clickCollected)}</td><td>\${fmt(e.expenseTotal)}</td><td>\${fmt(e.personalDebtTotal)}</td><td><b>\${fmt(e.cashBalance)}</b></td></tr>\`).join('')}
          </table>
        </div>\`;

      // Render 14-day chart
      const chartData = d.dailyChart || [];
      const maxVal = Math.max(1, ...chartData.flatMap(x => [x.cash, x.click, x.expenses]));
      document.getElementById('chartBox').innerHTML = chartData.map(x => {
        const hCash = Math.round((x.cash / maxVal) * 120);
        const hClick = Math.round((x.click / maxVal) * 120);
        const hExp = Math.round((x.expenses / maxVal) * 120);
        const label = x.date.slice(5);
        return \`
          <div style="flex:1;min-width:38px;display:flex;flex-direction:column;align-items:center;gap:4px" title="\${x.date}: Naqd \${fmt(x.cash)} | Click \${fmt(x.click)} | Xarajat \${fmt(x.expenses)}">
            <div style="display:flex;align-items:flex-end;gap:2px;height:125px">
              <div style="width:9px;height:\${hCash}px;background:#22c55e;border-radius:3px 3px 0 0"></div>
              <div style="width:9px;height:\${hClick}px;background:#3b82f6;border-radius:3px 3px 0 0"></div>
              <div style="width:9px;height:\${hExp}px;background:#ef4444;border-radius:3px 3px 0 0"></div>
            </div>
            <div style="font-size:10px;color:#94a3b8">\${label}</div>
          </div>\`;
      }).join('');

      // 2. Zakaslar
      const z = d.zakasReport;
      const selfPickupsCount = (z.records || []).filter(r => r.status !== 'CANCELLED' && r.notes && r.notes.includes('O‘zi olib ketdi')).length;
      document.getElementById('tab-zakas').innerHTML = \`
        <div class="grid">
          <div class="stat"><div class="label">📦 Bugungi zakaslar</div><div class="val">\${z.totalCount} ta</div></div>
          <div class="stat"><div class="label">💵 Naqd (zakaslar)</div><div class="val">\${fmt(z.cashTotal)}</div></div>
          <div class="stat"><div class="label">💳 Click (zakaslar)</div><div class="val">\${fmt(z.clickTotal)}</div></div>
          <div class="stat"><div class="label">🏃 O‘zi olib ketdi</div><div class="val">\${selfPickupsCount} ta</div></div>
          <div class="stat"><div class="label">⚠️ Takroriy ID urinishlari</div><div class="val">\${z.duplicateAttempts.length} ta</div></div>
        </div>
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
            <h2 style="margin:0">📦 Zakaslar ro‘yxati (Tanlangan kun)</h2>
            <a class="btn btn-green" href="/api/admin/export-phones">📞 Telefonlar (.csv)</a>
          </div>
          <table>
            <tr><th>Zakas ID</th><th>Qabul qiluvchi / Tel</th><th>Xodim</th><th>Summa</th><th>Usul</th><th>Izoh</th><th>Rasm</th><th>Amal</th></tr>
            \${z.records.map(rec => \`<tr><td><b>\${rec.parcelCode}</b></td><td>\${rec.recipientPhone ? \`<b>\${rec.recipientPhone}</b>\${rec.recipientName ? ' ('+rec.recipientName+')' : ''}\` : (rec.recipientName || '—')}</td><td>\${rec.employeeName || ''}</td><td>\${fmt(rec.amountReceived)}</td><td>\${rec.paymentMethod}</td><td>\${rec.notes && rec.notes.includes('O‘zi olib ketdi') ? '<span class="badge b-green">' + rec.notes + '</span>' : rec.notes && rec.notes.includes('Yetkazib berish') ? '<span class="badge b-yellow">' + rec.notes + '</span>' : rec.notes && rec.notes.includes('To‘langan') ? '<span class="badge b-green">' + rec.notes + '</span>' : (rec.notes || '—')}</td><td><button class="btn" onclick="openPhoto('\${rec.photoFileId}')">🖼 Ko‘rish</button></td><td>\${rec.status === 'CANCELLED' ? '<span class="badge b-red">Bekor qilingan</span>' : \`<button class="btn btn-primary" onclick="openEditZakas('\${rec.parcelCode}', '\${rec.amountReceived}', '\${rec.paymentMethod}')">✏️ Tuzatish</button> \${Number(rec.amountReceived) >= 25000 && !(rec.notes && rec.notes.includes('O‘zi olib ketdi')) ? \`<button class="btn" onclick="if(confirm('Yetkazib berish (-25 000) o‘chirilib, O‘zi olib ketdi deb belgilansinmi?'))apiPost('/api/admin/zakas/' + encodeURIComponent('\${rec.parcelCode}') + '/remove-delivery')">🏃 -25k</button> \` : ''}<button class="btn btn-red" onclick="if(confirm('Zakas bekor qilinsinmi?'))apiPost('/api/admin/zakas/' + encodeURIComponent('\${rec.parcelCode}') + '/cancel')">↩️ Bekor qilish</button>\`}</td></tr>\`).join('')}
          </table>
        </div>
        <div class="card">
          <h2>💳 Click to‘lovlari va Cheklar</h2>
          <table>
            <tr><th>Sana</th><th>Summa</th><th>Holat</th><th>Izoh</th><th>Click cheki</th></tr>
            \${(d.clickTxs || []).map(c => \`<tr><td>\${(c.occurredAt || '').slice(0,10)}</td><td><b>\${fmt(c.amount)}</b></td><td>\${c.status}</td><td>\${c.note || '—'}</td><td>\${c.receiptFileId ? \`<button class="btn" onclick="openPhoto('\${c.receiptFileId}')">🖼 Click cheki</button>\` : '<span class="badge b-yellow">Yuklanmagan</span>'}</td></tr>\`).join('')}
          </table>
        </div>\`;

      // 3. Xarajatlar
      document.getElementById('tab-expenses').innerHTML = \`
        <div class="card">
          <h2>🧾 Xarajatlar va Shaxsiy qarzdorlik</h2>
          <table>
            <tr><th>Sana</th><th>Turi</th><th>Manba</th><th>Summa</th><th>Holat</th><th>Chek rasmi</th><th>Amal</th></tr>
            \${d.expenses.map(ex => \`
              <tr>
                <td>\${ex.expenseDate.slice(0,10)}</td>
                <td>\${ex.category} \${ex.note ? '('+ex.note+')' : ''}</td>
                <td>\${ex.source}</td>
                <td><b>\${fmt(ex.amount)}</b></td>
                <td><span class="badge \${ex.approvalStatus==='APPROVED'||ex.approvalStatus==='REIMBURSED'?'b-green':ex.approvalStatus==='REJECTED'?'b-red':'b-yellow'}">\${ex.approvalStatus==='REJECTED'?'Bekor qilingan':ex.approvalStatus}</span></td>
                <td>\${ex.attachments && ex.attachments.length > 0 ? \`<button class="btn" onclick="openPhoto('\${ex.attachments[0].fileId}')">🖼 Chek</button>\` : '—'}</td>
                <td>
                  \${ex.approvalStatus==='PENDING' ? \`<button class="btn btn-green" onclick="apiPost('/api/admin/expenses/\${ex.id}/approve')">Tasdiqlash</button>\` : ''}
                  \${ex.isPersonalDebt ? \`<button class="btn btn-primary" onclick="apiPost('/api/admin/expenses/\${ex.id}/reimburse')">Qoplash</button>\` : ''}
                  \${ex.approvalStatus!=='REJECTED' && ex.approvalStatus!=='REIMBURSED' ? \`<button class="btn btn-red" onclick="if(confirm('Xarajat bekor qilinsinmi?'))apiPost('/api/admin/expenses/\${ex.id}/cancel')">🗑 Bekor qilish</button>\` : ''}
                </td>
              </tr>\`).join('')}
          </table>
        </div>
        <div class="card">
          <h2>📋 Qarzlar / Bo‘lib to‘lash</h2>
          <table>
            <tr><th>Nomi</th><th>Jami</th><th>Berildi</th><th>Qoldi</th><th>Holat</th><th>Rasm</th></tr>
            \${(d.debts || []).map(db => \`
              <tr>
                <td><b>\${db.title}</b></td>
                <td>\${fmt(db.totalAmount)}</td>
                <td>\${fmt(db.paidAmount)}</td>
                <td><b>\${fmt(Number(db.totalAmount) - Number(db.paidAmount))}</b></td>
                <td><span class="badge \${db.status==='PAID'?'b-green':db.status==='PARTIAL'?'b-yellow':'b-red'}">\${db.status}</span></td>
                <td>\${db.photoFileId ? \`<button class="btn" onclick="openPhoto('\${db.photoFileId}')">🖼 Rasm</button>\` : '—'}</td>
              </tr>\`).join('')}
          </table>
        </div>\`;

      // 4. Kun yakunlari
      document.getElementById('tab-closings').innerHTML = \`
        <div class="card">
          <h2>🕒 Kunlik kassa yopilishlari</h2>
          <table>
            <tr><th>Sana</th><th>Kutilayotgan</th><th>Amaldagi</th><th>Kamomad</th><th>Ortiqcha</th><th>Izoh</th><th>Holat</th><th>Amal</th></tr>
            \${d.closings.map(c => \`
              <tr>
                <td>\${c.closingDate.slice(0,10)}</td>
                <td>\${fmt(c.expectedBalance)}</td>
                <td><b>\${fmt(c.actualBalance)}</b></td>
                <td>\${fmt(c.shortageAmount)}</td>
                <td>\${fmt(c.surplusAmount)}</td>
                <td>\${c.employeeNote || '—'}</td>
                <td><span class="badge \${c.status==='APPROVED'?'b-green':c.status==='REJECTED'?'b-red':'b-yellow'}">\${c.status}</span></td>
                <td>
                  \${c.status==='SUBMITTED' ? \`
                    <button class="btn btn-green" onclick="apiPost('/api/admin/closings/\${c.id}/review',{decision:'APPROVED'})">✅ Qabul qildim</button>
                    <button class="btn btn-red" onclick="apiPost('/api/admin/closings/\${c.id}/review',{decision:'REJECTED'})">❌ Rad etish</button>
                  \` : ''}
                  \${(Number(c.shortageAmount) > 0 || Number(c.surplusAmount) > 0) ? \`<button class="btn btn-primary" onclick="checkDiscrepancyAi()">🤖 AI Tekshiruv</button>\` : ''}
                </td>
              </tr>\`).join('')}
          </table>
          <pre id="closingAiBox" class="hidden" style="white-space:pre-wrap;background:#0b1220;padding:12px;border-radius:8px;margin-top:12px"></pre>
        </div>\`;

      // 5. Xodimlar
      document.getElementById('tab-employees').innerHTML = \`
        <div class="card">
          <h2>➕ Yangi xodim yoki Admin (Boshliq) qo‘shish</h2>
          <form class="form-row" onsubmit="addEmployee(event)">
            <input id="empTgId" placeholder="Telegram ID (masalan: 8000183783)" required />
            <input id="empName" placeholder="F.I.Sh (masalan: Nurbek Aka)" required />
            <input id="empPhone" placeholder="Telefon (ixtiyoriy)" />
            <select id="empRole" class="btn">
              <option value="EMPLOYEE">👤 Xodim</option>
              <option value="ADMIN">👑 Admin (Boshliq)</option>
            </select>
            <button class="btn btn-primary" type="submit">Qo‘shish</button>
          </form>
        </div>
        <div class="card">
          <h2>👥 Xodimlar va Adminlar ro‘yxati</h2>
          <table>
            <tr><th>Ism</th><th>Telegram ID</th><th>Rol</th><th>Holat</th><th>Amal</th></tr>
            \${d.employees.map(u => \`
              <tr>
                <td><b>\${u.fullName}</b></td>
                <td><code>\${u.telegramId}</code></td>
                <td>\${u.role === 'ADMIN' ? '👑 Admin' : '👤 Xodim'}</td>
                <td><span class="badge \${u.isActive?'b-green':'b-red'}">\${u.isActive?'Faol':'O‘chirilgan'}</span></td>
                <td>
                  <button class="btn" onclick="apiPost('/api/admin/employees/\${u.id}/role',{role:'\${u.role==='ADMIN'?'EMPLOYEE':'ADMIN'}'})">\${u.role==='ADMIN'?'👤 Xodim qilish':'👑 Admin qilish'}</button>
                  <button class="btn" onclick="apiPost('/api/admin/employees/\${u.id}/toggle',{isActive:\${!u.isActive}})">\${u.isActive?'O‘chirish':'Yoqish'}</button>
                </td>
              </tr>\`).join('')}
          </table>
        </div>\`;
    }

    loadAll();
  </script>
</body>
</html>`;
}
