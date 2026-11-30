const API = window.API_URL, $ = (s) => document.querySelector(s), app = $('#app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let tok = localStorage.getItem('qb_tok'), me = JSON.parse(localStorage.getItem('qb_me') || 'null'), meta = {}, grade = null, run = null, timer = null;

async function api(path, body, method) {
  const r = await fetch(API + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && tok) { localStorage.removeItem('qb_tok'); localStorage.removeItem('qb_me'); tok = me = null; login('Your account was removed. Ask your teacher for a new one.'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
const head = () => `<div class="bar"><h1>📚 Question Bank</h1><div class="row"><span class="mu">${esc(me.name)}</span><button onclick="home()">Home</button><button onclick="stats()">My stats</button><button onclick="logout()">Log out</button></div></div>`;

window.logout = () => { if (confirm('Log out? The one-time password cannot be used again, so you could not log back in.')) { localStorage.clear(); tok = me = null; login(); } };

function login(msg = '') {
  app.innerHTML = `<h1>📚 Question Bank</h1><div class="card"><h2>Log in</h2><p class="mu">Enter the one-time password from your teacher. This device stays logged in afterwards.</p><div class="row"><input id="pw" placeholder="Password" autocomplete="off"><button class="p" id="go">Log in</button></div><p id="msg" class="mu">${esc(msg)}</p></div>`;
  $('#go').onclick = async () => {
    $('#msg').textContent = 'Checking…';
    try { const r = await api('/login', { code: $('#pw').value }); tok = r.token; me = r.student; localStorage.setItem('qb_tok', tok); localStorage.setItem('qb_me', JSON.stringify(me)); grade = me.grade; home(); }
    catch (e) { $('#msg').textContent = e.message; }
  };
}

async function home() {
  clearInterval(timer);
  try { meta = await api('/meta'); } catch (e) { /* offline: keep old meta */ }
  const n = (g) => Object.values(meta[g] || {}).reduce((a, b) => a + b, 0);
  app.innerHTML = head() + `<h2>Choose a grade</h2><div class="grid">${[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => `<button class="${grade == g ? 'sel' : ''}" onclick="grade=${g};home()">Grade ${g}<br><span class="mu">${n(g)} Q</span></button>`).join('')}</div>` + (grade ? setup() : '<p class="mu">Pick a grade to start.</p>');
}
function setup() {
  const subs = Object.keys(meta[grade] || {}), total = Object.values(meta[grade] || {}).reduce((a, b) => a + b, 0);
  if (!total) return `<div class="card">No questions for grade ${grade} yet.</div>`;
  return `<div class="card"><h2>Grade ${grade} practice</h2><div class="row"><label>Mode <select id="mode"><option value="pred">Prediction set (weak and unseen first)</option><option value="rand">Random</option></select></label><label>Subject <select id="sub"><option value="">All</option>${subs.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label></div><div class="row" style="margin-top:8px"><label>Questions <input id="cnt" type="number" min="1" max="${total}" value="${Math.min(10, total)}" style="width:80px"></label><label>Minutes <input id="min" type="number" min="1" value="10" style="width:80px"></label><button class="p" onclick="start()">Start</button></div></div>`;
}
window.start = async () => {
  const qs = await api(`/questions?grade=${grade}&subject=${encodeURIComponent($('#sub').value)}&count=${+$('#cnt').value || 10}&mode=${$('#mode').value}`);
  run = { qs, ans: {}, i: 0, end: Date.now() + (+$('#min').value || 10) * 60000, t0: Date.now() }; quiz();
};
function quiz() {
  clearInterval(timer); const q = run.qs[run.i], a = run.ans[q.id];
  app.innerHTML = head() + `<div class="card"><div class="bar"><span class="mu">Question ${run.i + 1}/${run.qs.length} · ${esc(q.subject)}</span><span class="tm" id="tm"></span></div><p>${esc(q.text)}</p>${q.opts.map((t, k) => `<button class="opt ${a === k ? 'sel' : ''}" onclick="pick(${k})">${'কখগঘ'[k]}) ${esc(t)}</button>`).join('')}<div class="row" style="margin-top:8px"><button onclick="nav(-1)" ${run.i ? '' : 'disabled'}>Prev</button><button onclick="nav(1)" ${run.i < run.qs.length - 1 ? '' : 'disabled'}>Next</button><button class="p" onclick="finish()">Submit</button></div></div>`;
  const tick = () => { const r = Math.max(0, run.end - Date.now()), e = $('#tm'); if (e) e.textContent = Math.floor(r / 60000) + ':' + String(Math.floor(r / 1000) % 60).padStart(2, '0'); if (!r) { clearInterval(timer); finish(); } };
  tick(); timer = setInterval(tick, 500);
}
window.pick = (k) => { run.ans[run.qs[run.i].id] = k; quiz(); };
window.nav = (d) => { run.i += d; quiz(); };
window.finish = async () => {
  clearInterval(timer);
  const sec = Math.round((Date.now() - run.t0) / 1000), ids = run.qs.map((q) => q.id), answers = {};
  ids.forEach((i) => answers[i] = run.ans[i] ?? -1); // -1 = unanswered (counts wrong)
  const r = await api('/attempts', { grade, sec, total: ids.length, answers });
  app.innerHTML = head() + `<div class="card"><div class="big">${r.score}/${r.total}</div><p class="mu">Time used: ${sec} s</p></div>` + r.review.map((q) => `<div class="card"><p>${esc(q.text)}</p>${q.opts.map((t, k) => `<div class="opt ${k === q.ans ? 'ok' : k === q.picked ? 'no' : ''}">${'কখগঘ'[k]}) ${esc(t)}${k === q.ans ? ' ✓' : k === q.picked ? ' ✗' : ''}</div>`).join('')}<p class="mu">${q.picked === -1 ? 'Not answered. ' : ''}Source: ${esc(q.source)}</p></div>`).join('') + '<button class="p" onclick="home()">Back</button>';
};
async function stats() {
  const A = await api('/stats'), tot = A.reduce((s, a) => s + a.n, 0), ok = A.reduce((s, a) => s + a.r, 0);
  app.innerHTML = head() + `<h2>My stats</h2><div class="card"><div class="big">${tot ? Math.round(ok / tot * 100) : 0}%</div><p class="mu">${A.length} tests · ${tot} questions · ${ok} correct</p></div><div class="card sc"><table><tr><th>Date</th><th>Grade</th><th>Score</th><th>Time</th></tr>${A.map((a) => `<tr><td>${new Date(a.t).toLocaleDateString()}</td><td>${a.g}</td><td>${a.r}/${a.n}</td><td>${a.sec}s</td></tr>`).join('') || '<tr><td colspan=4>No tests yet.</td></tr>'}</table></div>`;
}
window.stats = stats; window.home = home;
tok && me ? (grade = me.grade, home()) : login();
