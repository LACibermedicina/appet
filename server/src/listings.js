// Cadastros reais feitos pelos usuários: profissionais, anfitriões (PetSurf), itens do Brechó,
// eventos e perfis do PetMatch. Enquanto um tipo não tiver nenhum cadastro real, o app mostra
// exemplos marcados como "exemplo". Também guarda os serviços contratados por cada usuário.
import crypto from 'node:crypto';
import express from 'express';
import { store } from './store.js';
import { requireAuth } from './auth.js';
import { userCard } from './circles.js';
import { saveImage } from './auth.js';

const TYPES = {
  pro:   ['kind', 'name', 'desc', 'price', 'area', 'phone'],                 // vet, adestrador, banho, passeador
  host:  ['name', 'desc', 'mode', 'price', 'area', 'tags'],                  // PetSurf
  item:  ['title', 'desc', 'cat', 'cond', 'price', 'area'],                  // Brechó
  event: ['name', 'desc', 'date', 'time', 'place', 'price', 'kind'],         // Eventos
  match: ['petName', 'petEmoji', 'breed', 'age', 'sex', 'energy', 'neutered', 'vaccinated', 'bio', 'modes'], // PetMatch
  adopt: ['petName', 'species', 'breed', 'age', 'sex', 'size', 'desc', 'area', 'vaccinated', 'neutered', 'status'], // doação / adoção
  angel: ['petName', 'petEmoji', 'desc', 'cycleDays', 'start', 'area', 'maxGuardians', 'rules'],                  // tutor anjo (guarda compartilhada)
  sitter: ['name', 'desc', 'services', 'price', 'area', 'lat', 'lng', 'radius'],                                    // petsitters
};
const ONE_PER_USER_SITTER = 'sitter';
// localização do petsitter: guardada só com ~1 km de precisão e nunca devolvida, só a distância
const round = v => Math.round(Number(v) * 100) / 100;
const distKm = (a, b, c, d) => { const R = 6371, r = x => x * Math.PI / 180; const dl = r(c - a), dg = r(d - b);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const ONE_PER_USER = new Set(['match', ONE_PER_USER_SITTER]);
const newId = p => `${p}_${crypto.randomBytes(8).toString('base64url')}`;
const db = () => store.get();
const clean = (type, data = {}) => {
  const out = {};
  for (const k of TYPES[type]) {
    const v = data[k];
    if (v === undefined || v === null) continue;
    if (k === 'lat' || k === 'lng') { const n = Number(v); if (v !== '' && Number.isFinite(n) && Math.abs(n) <= 180) out[k] = round(n); continue; }
    if (k === 'cycleDays' || k === 'maxGuardians' || k === 'radius') { const n = Math.round(Number(v)); if (Number.isFinite(n)) out[k] = Math.min(Math.max(n, 1), k === 'cycleDays' ? 90 : 50); continue; }
    if (typeof v === 'boolean' || typeof v === 'number') out[k] = v;
    else if (Array.isArray(v)) out[k] = v.slice(0, 10).map(x => String(x).slice(0, 40));
    else out[k] = String(v).slice(0, k === 'desc' || k === 'bio' ? 400 : 80);
  }
  return out;
};
const listingOut = (l, viewerId, near) => {
  const o = { id: l.id, type: l.type, data: l.data, photo: l.mediaId ? `/api/media/${l.mediaId}` : '',
    owner: userCard(l.userId), mine: l.userId === viewerId, createdAt: l.createdAt };
  if (l.type === 'sitter') {
    const { lat, lng, ...rest } = l.data; o.data = rest; o.hasLocation = lat != null && lng != null;
    if (near && o.hasLocation) o.distKm = Math.round(distKm(near.lat, near.lng, lat, lng) * 10) / 10;
  }
  if (l.type === 'angel') {
    const ms = l.members || [];
    o.guardians = ms.filter(m => m.status === 'ativo').map(m => ({ ...userCard(m.userId), since: m.at }));
    o.myStatus = l.userId === viewerId ? 'dono' : ms.find(m => m.userId === viewerId)?.status || null;
    if (l.userId === viewerId) o.pending = ms.filter(m => m.status === 'pendente').map(m => ({ ...userCard(m.userId), msg: m.msg || '' }));
  }
  return o;
};

export function listingsRouter() {
  const r = express.Router();
  const json = express.json({ limit: '6mb' });
  db().listings ??= []; db().services ??= [];

  // leitura pública (visitantes também veem os cadastros reais)
  r.get('/listings', (req, res) => {
    const type = String(req.query.type || '');
    if (!TYPES[type]) return res.status(400).json({ error: 'Tipo inválido.' });
    let list = db().listings.filter(l => l.type === type && l.active !== false);
    const q = String(req.query.q || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    if (q) list = list.filter(l => JSON.stringify(l.data).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q));
    const lat = Number(req.query.lat), lng = Number(req.query.lng);
    const near = Number.isFinite(lat) && Number.isFinite(lng) && req.query.lat !== undefined ? { lat, lng } : null;
    let out = list.slice(0, 300).map(l => listingOut(l, req.user?.id, near));
    if (near) out = out.sort((a, b) => (a.distKm ?? 1e9) - (b.distKm ?? 1e9));
    res.json({ listings: out.slice(0, 200) });
  });

  r.get('/me/listings', requireAuth, (req, res) =>
    res.json({ listings: db().listings.filter(l => l.userId === req.user.id).map(l => listingOut(l, req.user.id)) }));

  r.post('/me/listings', requireAuth, json, (req, res) => {
    const type = String(req.body.type || '');
    if (!TYPES[type]) return res.status(400).json({ error: 'Tipo inválido.' });
    const data = clean(type, req.body.data);
    if (!Object.values(data).some(v => v !== '' && v !== false)) return res.status(400).json({ error: 'Preencha os dados.' });
    let mediaId = null;
    try { if (req.body.image) { const m = saveImage(req.user.id, req.body.image); m.public = true; store.save(); mediaId = m.id; } }
    catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
    if (ONE_PER_USER.has(type)) {
      const old = db().listings.find(l => l.userId === req.user.id && l.type === type);
      if (old) { Object.assign(old, { data, active: true, ...(mediaId ? { mediaId } : {}) }); store.save(); return res.json({ listing: listingOut(old, req.user.id) }); }
    }
    if (db().listings.filter(l => l.userId === req.user.id).length >= 50) return res.status(400).json({ error: 'Limite de 50 cadastros.' });
    const l = { id: newId('lst'), type, userId: req.user.id, data, mediaId, active: true, createdAt: new Date().toISOString() };
    db().listings.unshift(l); store.save();
    res.json({ listing: listingOut(l, req.user.id) });
  });

  r.patch('/me/listings/:id', requireAuth, json, (req, res) => {
    const l = db().listings.find(x => x.id === req.params.id && x.userId === req.user.id);
    if (!l) return res.sendStatus(404);
    if (req.body.data) l.data = clean(l.type, { ...l.data, ...req.body.data });
    if (typeof req.body.active === 'boolean') l.active = req.body.active;
    store.save(); res.json({ listing: listingOut(l, req.user.id) });
  });

  r.delete('/me/listings/:id', requireAuth, (req, res) => {
    const l = db().listings.find(x => x.id === req.params.id && x.userId === req.user.id);
    if (!l) return res.sendStatus(404);
    if (l.mediaId) store.dropMedia(l.mediaId);
    db().listings = db().listings.filter(x => x !== l); store.save();
    res.json({ ok: true });
  });

  /* ---- placar da Academia: XP real dos tutores (só nome, pet e XP) ---- */
  r.get('/board', (req, res) => {
    const rows = Object.entries(db().profiles || {}).map(([uid, p]) => ({ uid, xp: +(p?.state?.xp) || 0 }))
      .filter(x => x.xp > 0 && store.user(x.uid)).sort((a, b) => b.xp - a.xp).slice(0, 10)
      .map(x => ({ ...userCard(x.uid), xp: x.xp, me: req.user?.id === x.uid }));
    res.json({ board: rows });
  });

  /* ---- PetMatch real: dar pata; se for recíproco, é match ---- */
  r.post('/listings/:id/like', requireAuth, (req, res) => {
    const target = db().listings.find(l => l.id === req.params.id && l.type === 'match');
    if (!target || target.userId === req.user.id) return res.sendStatus(404);
    const mine = db().listings.find(l => l.userId === req.user.id && l.type === 'match');
    if (!mine) return res.status(400).json({ error: 'Coloque seu pet no PetMatch primeiro.' });
    mine.likes = [...new Set([...(mine.likes || []), target.id])];
    const match = (target.likes || []).includes(mine.id);
    store.save(); res.json({ match, with: match ? listingOut(target, req.user.id) : null });
  });
  r.get('/me/matches', requireAuth, (req, res) => {
    const mine = db().listings.find(l => l.userId === req.user.id && l.type === 'match');
    if (!mine) return res.json({ matches: [] });
    const out = db().listings.filter(l => l.type === 'match' && (mine.likes || []).includes(l.id) && (l.likes || []).includes(mine.id));
    res.json({ matches: out.map(l => listingOut(l, req.user.id)) });
  });

  /* ---- Tutor Anjo: guarda compartilhada em ciclos ---- */
  const angelOf = id => db().listings.find(l => l.id === id && l.type === 'angel');
  r.post('/listings/:id/join', requireAuth, json, (req, res) => {
    const l = angelOf(req.params.id);
    if (!l || l.userId === req.user.id) return res.sendStatus(404);
    l.members ??= [];
    if (l.members.some(m => m.userId === req.user.id)) return res.status(409).json({ error: 'Você já pediu para participar.' });
    const active = l.members.filter(m => m.status === 'ativo').length;
    if (active + 1 >= (l.data.maxGuardians || 4)) return res.status(400).json({ error: 'Esta guarda já está completa.' });
    l.members.push({ userId: req.user.id, status: 'pendente', msg: String(req.body?.msg || '').slice(0, 300), at: new Date().toISOString() });
    store.save(); res.json({ listing: listingOut(l, req.user.id) });
  });
  r.delete('/listings/:id/join', requireAuth, (req, res) => {
    const l = angelOf(req.params.id); if (!l) return res.sendStatus(404);
    l.members = (l.members || []).filter(m => m.userId !== req.user.id); store.save(); res.json({ ok: true });
  });
  r.patch('/me/listings/:id/members/:uid', requireAuth, json, (req, res) => {
    const l = db().listings.find(x => x.id === req.params.id && x.userId === req.user.id && x.type === 'angel');
    const m = l?.members?.find(x => x.userId === req.params.uid);
    if (!m) return res.sendStatus(404);
    if (req.body.approve) m.status = 'ativo'; else l.members = l.members.filter(x => x !== m);
    store.save(); res.json({ listing: listingOut(l, req.user.id) });
  });

  /* ---- serviços contratados (agendamentos, estadias, pedidos, consultas, adoções, petsitter) ---- */
  const KINDS = ['booking', 'stay', 'order', 'consult', 'event', 'adoption', 'sitter'];
  const NEEDS_OK = new Set(['adoption']);
  r.get('/me/services', requireAuth, (req, res) => {
    const mine = db().services.filter(s => s.userId === req.user.id);
    // pedidos recebidos por quem é profissional/anfitrião/vendedor
    const received = db().services.filter(s => s.providerId === req.user.id).map(s => ({ ...s, client: userCard(s.userId) }));
    res.json({ services: mine, received });
  });
  r.post('/me/services', requireAuth, json, (req, res) => {
    const kind = KINDS.includes(req.body.kind) ? req.body.kind : null;
    if (!kind) return res.status(400).json({ error: 'Tipo de serviço inválido.' });
    const listing = req.body.listingId ? db().listings.find(l => l.id === req.body.listingId) : null;
    const s = {
      id: newId('svc'), userId: req.user.id, kind,
      title: String(req.body.title || '').slice(0, 120), with: String(req.body.with || listing?.data?.name || listing?.data?.title || '').slice(0, 80),
      when: String(req.body.when || '').slice(0, 60), price: Number(req.body.price) || 0, emoji: String(req.body.emoji || '').slice(0, 8),
      listingId: listing?.id || null, providerId: listing && listing.userId !== req.user.id ? listing.userId : null,
      note: String(req.body.note || '').slice(0, 400),
      status: NEEDS_OK.has(kind) && listing && listing.userId !== req.user.id ? 'pendente' : 'confirmado', createdAt: new Date().toISOString(),
    };
    db().services.unshift(s); store.save();
    res.json({ service: s });
  });
  // quem recebeu o pedido (doador, petsitter…) aprova ou recusa
  r.patch('/me/received/:id', requireAuth, json, (req, res) => {
    const s = db().services.find(x => x.id === req.params.id && x.providerId === req.user.id);
    if (!s) return res.sendStatus(404);
    const st = ['aprovado', 'recusado', 'confirmado', 'concluido'].includes(req.body.status) ? req.body.status : null;
    if (!st) return res.status(400).json({ error: 'Status inválido.' });
    s.status = st;
    if (s.kind === 'adoption' && st === 'aprovado') { const l = db().listings.find(x => x.id === s.listingId); if (l) l.data.status = 'adotado'; }
    store.save(); res.json({ service: { ...s, client: userCard(s.userId) } });
  });
  r.delete('/me/services/:id', requireAuth, (req, res) => {
    const s = db().services.find(x => x.id === req.params.id && x.userId === req.user.id);
    if (!s) return res.sendStatus(404);
    s.status = 'cancelado'; store.save(); res.json({ service: s });
  });
  return r;
}
