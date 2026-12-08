// Denúncias (posts, cadastros, lives, usuários) e fila de moderação.
// 3 denúncias de pessoas diferentes escondem o conteúdo até a equipe decidir.
import express from 'express';
import { store } from './store.js';
import { requireAuth, isAdmin } from './auth.js';
import { sendMail } from './mail.js';

const HIDE_AT = Number(process.env.REPORTS_TO_HIDE || 3);
const REASONS = ['maus-tratos', 'venda de animal', 'golpe ou fraude', 'conteúdo impróprio', 'ofensa ou assédio', 'informação falsa', 'outro'];
const db = () => { const d = store.get(); d.reports ??= []; return d; };
const now = () => new Date().toISOString();

function target(type, id) {
  const d = db();
  if (type === 'post') { const p = d.stories.find(s => s.id === id); return p && { ownerId: p.userId, preview: p.text || '', url: p.mediaId ? `/api/media/${p.mediaId}` : '', obj: p }; }
  if (type === 'listing') { const l = d.listings.find(x => x.id === id); return l && { ownerId: l.userId, preview: `${l.type}: ${l.data.title || l.data.name || l.data.petName || ''} — ${l.data.desc || ''}`.slice(0, 300), obj: l }; }
  if (type === 'user') { const u = store.user(id); return u && { ownerId: id, preview: u.name, obj: u }; }
  if (type === 'live') return { ownerId: null, preview: 'live ' + id, obj: null };
  return null;
}
function hide(type, t, on) {
  if (!t?.obj) return;
  if (type === 'post') t.obj.hidden = on;
  if (type === 'listing') t.obj.active = !on;
  if (type === 'user') t.obj.suspended = on;
}

export function moderationRouter() {
  const r = express.Router(); const json = express.json();
  r.get('/reports/reasons', (_req, res) => res.json({ reasons: REASONS }));

  r.post('/reports', requireAuth, json, (req, res) => {
    const type = String(req.body?.type || ''); const id = String(req.body?.id || '');
    const reason = REASONS.includes(req.body?.reason) ? req.body.reason : 'outro';
    const t = target(type, id); if (!t) return res.status(404).json({ error: 'Conteúdo não encontrado.' });
    if (t.ownerId === req.user.id) return res.status(400).json({ error: 'Você não pode denunciar o próprio conteúdo.' });
    const d = db();
    if (d.reports.some(x => x.type === type && x.targetId === id && x.by === req.user.id && x.status === 'aberta')) return res.json({ ok: true, already: true });
    d.reports.unshift({ id: 'rep_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), type, targetId: id, ownerId: t.ownerId, by: req.user.id, reason, text: String(req.body?.text || '').slice(0, 500), status: 'aberta', at: now() });
    const n = new Set(d.reports.filter(x => x.type === type && x.targetId === id && x.status === 'aberta').map(x => x.by)).size;
    if (n >= HIDE_AT || reason === 'maus-tratos') hide(type, t, true); // maus-tratos esconde já na 1ª denúncia
    store.save();
    for (const a of String(process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || '').split(',').map(x => x.trim()).filter(Boolean)) sendMail(a, `APPET · denúncia (${reason})`, `Tipo: ${type}\n${t.preview}\nAbra o app → menu 🐾 → Moderação.`).catch(() => {});
    res.json({ ok: true });
  });

  const admin = (req, res, next) => isAdmin(req.user) ? next() : res.sendStatus(403);
  r.get('/admin/reports', requireAuth, admin, (req, res) => {
    const groups = {};
    for (const x of db().reports) { const k = x.type + ':' + x.targetId; (groups[k] ??= { type: x.type, targetId: x.targetId, reports: [] }).reports.push(x); }
    res.json({ items: Object.values(groups).map(g => { const t = target(g.type, g.targetId); return { ...g, open: g.reports.some(x => x.status === 'aberta'), preview: t?.preview || '(removido)', url: t?.url || '', hidden: !!(t?.obj?.hidden || t?.obj?.active === false || t?.obj?.suspended), owner: t?.ownerId ? store.user(t.ownerId)?.name : null }; }) });
  });
  // remover: apaga o conteúdo · manter: reexibe e arquiva as denúncias · suspender: bloqueia o autor
  r.post('/admin/reports/resolve', requireAuth, admin, json, (req, res) => {
    const { type, targetId, action } = req.body || {}; const t = target(type, targetId); const d = db();
    if (action === 'remover' && t?.obj) {
      if (type === 'post') { if (t.obj.mediaId) store.dropMedia(t.obj.mediaId); d.stories = d.stories.filter(s => s.id !== targetId); }
      if (type === 'listing') d.listings = d.listings.filter(l => l.id !== targetId);
    } else if (action === 'suspender' && t?.ownerId) { const u = store.user(t.ownerId); if (u) { u.suspended = true; for (const [k, s] of Object.entries(d.sessions)) if (s.userId === u.id) delete d.sessions[k]; } }
    else if (action === 'manter') hide(type, t, false);
    for (const x of d.reports) if (x.type === type && x.targetId === targetId && x.status === 'aberta') Object.assign(x, { status: 'resolvida', action, resolvedAt: now() });
    store.save(); res.json({ ok: true });
  });
  return r;
}
