import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { db, FieldValue } from './firebase.js';

const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(cors({ origin: process.env.FRONTEND_ORIGIN }));

const h = (s) => crypto.createHash('sha256').update(s).digest('hex');
const codeHash = (c) => h(String(c).trim().toUpperCase());
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch((e) => { console.error(e); res.status(500).json({ error: 'Server error' }); });

// --- tiny login rate limit: 10 failed tries / 15 min / IP
const fails = new Map();
const limited = (ip) => { const f = fails.get(ip); return f && Date.now() - f.t < 9e5 && f.n >= 10; };
const fail = (ip) => { const f = fails.get(ip); fails.set(ip, f && Date.now() - f.t < 9e5 ? { n: f.n + 1, t: f.t } : { n: 1, t: Date.now() }); };

// --- admin auth (header x-admin-key)
const isAdmin = (req, res, next) => {
  const a = Buffer.from(h(req.get('x-admin-key') || '')), b = Buffer.from(h(process.env.ADMIN_KEY || '\0'));
  return crypto.timingSafeEqual(a, b) ? next() : res.status(401).json({ error: 'Bad admin key' });
};

// --- student auth (Authorization: Bearer <studentId>.<secret>)
const auth = wrap(async (req, res, next) => {
  const [sid, sec] = (req.get('authorization') || '').replace('Bearer ', '').split('.');
  if (!sid || !sec) return res.status(401).json({ error: 'Not logged in' });
  const d = await db.collection('students').doc(sid).get();
  if (!d.exists || d.data().tokenHash !== h(sec)) return res.status(401).json({ error: 'Not logged in' });
  req.sid = sid; req.student = d.data(); next();
});
const authed = (fn) => [auth, wrap(fn)];

app.get('/', (_, res) => res.json({ ok: true }));

// ---------- admin ----------
app.post('/admin/accounts', isAdmin, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim(), grade = Number(req.body.grade);
  if (!name || !(grade >= 3 && grade <= 12)) return res.status(400).json({ error: 'name and grade 3-12 required' });
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = [...crypto.randomBytes(8)].map((b) => A[b % A.length]).join('');
  await db.collection('codes').doc(codeHash(code)).set({ name, grade, used: false, createdAt: Date.now() });
  res.json({ code, name, grade }); // shown once, only the hash is stored
}));
app.get('/admin/accounts', isAdmin, wrap(async (_, res) => {
  const s = await db.collection('codes').orderBy('createdAt', 'desc').limit(500).get();
  res.json(s.docs.map((d) => ({ id: d.id, ...d.data() })));
}));
app.delete('/admin/accounts/:id', isAdmin, wrap(async (req, res) => {
  const ref = db.collection('codes').doc(req.params.id), d = await ref.get();
  if (d.exists && d.data().studentId) await db.collection('students').doc(d.data().studentId).delete(); // logs that device out
  await ref.delete(); res.json({ ok: true });
}));
app.post('/admin/questions', isAdmin, wrap(async (req, res) => { // body: [{id,grade,subject,text,opts,ans,source}]
  const qs = Array.isArray(req.body) ? req.body : [];
  const b = db.batch();
  qs.slice(0, 400).forEach(({ id, ...q }) => {
    if (id && q.grade && q.text && Array.isArray(q.opts) && Number.isInteger(q.ans)) b.set(db.collection('questions').doc(String(id)), q);
  });
  await b.commit(); res.json({ ok: true });
}));

// ---------- student ----------
app.post('/login', wrap(async (req, res) => {
  if (limited(req.ip)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
  const ref = db.collection('codes').doc(codeHash(req.body.code || ''));
  const sref = db.collection('students').doc(), secret = crypto.randomBytes(32).toString('hex');
  const out = await db.runTransaction(async (t) => { // one-time use is atomic
    const d = await t.get(ref);
    if (!d.exists) return { err: 'Wrong password' };
    if (d.data().used) return { err: 'This password was already used' };
    const { name, grade } = d.data();
    t.set(sref, { name, grade, tokenHash: h(secret), createdAt: Date.now() });
    t.update(ref, { used: true, usedAt: Date.now(), studentId: sref.id });
    return { student: { name, grade } };
  });
  if (out.err) { fail(req.ip); return res.status(401).json({ error: out.err }); }
  res.json({ token: `${sref.id}.${secret}`, student: out.student });
}));

app.get('/me', ...authed(async (req, res) => res.json({ name: req.student.name, grade: req.student.grade })));

app.get('/meta', ...authed(async (_, res) => { // question counts per grade and subject
  const s = await db.collection('questions').select('grade', 'subject').get(), c = {};
  s.docs.forEach((d) => { const { grade, subject } = d.data(); c[grade] = c[grade] || {}; c[grade][subject] = (c[grade][subject] || 0) + 1; });
  res.json(c);
}));

// GET /questions?grade=9&subject=Physics&count=10&mode=pred|rand  (answers are NOT sent)
app.get('/questions', ...authed(async (req, res) => {
  const grade = Number(req.query.grade), count = Math.min(Number(req.query.count) || 10, 100);
  let q = db.collection('questions').where('grade', '==', grade);
  if (req.query.subject) q = q.where('subject', '==', String(req.query.subject));
  const [qs, seen] = await Promise.all([q.get(), db.collection('students').doc(req.sid).collection('seen').get()]);
  const sm = Object.fromEntries(seen.docs.map((d) => [d.id, d.data()]));
  const pred = req.query.mode === 'pred';
  const w = (id) => Math.random() + (pred ? (!sm[id] ? 1 : (sm[id].w || 0) > (sm[id].r || 0) ? 1.5 : 0) : 0);
  const list = qs.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => w(b.id) - w(a.id)).slice(0, count)
    .map(({ ans, ...rest }) => rest);
  res.json(list);
}));

// POST /attempts {grade, sec, answers:{qid:index}}  -> graded on the server
app.post('/attempts', ...authed(async (req, res) => {
  const answers = req.body.answers || {}, ids = Object.keys(answers).slice(0, 100);
  const total = Math.min(Number(req.body.total) || ids.length, 100);
  const docs = ids.length ? await db.getAll(...ids.map((i) => db.collection('questions').doc(i))) : [];
  let score = 0; const review = [], batch = db.batch(), sref = db.collection('students').doc(req.sid);
  docs.forEach((d) => {
    if (!d.exists) return;
    const q = d.data(), picked = answers[d.id], ok = picked === q.ans; if (ok) score++;
    review.push({ id: d.id, text: q.text, opts: q.opts, ans: q.ans, picked, source: q.source || '' });
    batch.set(sref.collection('seen').doc(d.id), { r: FieldValue.increment(ok ? 1 : 0), w: FieldValue.increment(ok ? 0 : 1) }, { merge: true });
  });
  batch.set(sref.collection('attempts').doc(), { t: Date.now(), g: Number(req.body.grade) || 0, n: total, r: score, sec: Number(req.body.sec) || 0 });
  await batch.commit(); res.json({ score, total, review });
}));

app.get('/stats', ...authed(async (req, res) => {
  const s = await db.collection('students').doc(req.sid).collection('attempts').orderBy('t', 'desc').limit(50).get();
  res.json(s.docs.map((d) => d.data()));
}));

app.listen(process.env.PORT || 3000, () => console.log('API up'));
