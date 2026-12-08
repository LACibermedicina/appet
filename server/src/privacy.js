// LGPD: termos aceitos, portabilidade (baixar meus dados), exclusão de conta e carteira no servidor.
import express from 'express';
import { store } from './store.js';
import { requireAuth, checkPasswordOf } from './auth.js';

export const TERMS_VERSION = '2026-12-07';
const db = () => store.get();

export function privacyRouter() {
  const r = express.Router();
  const json = express.json();

  /* ---- carteira: o saldo vale o que está no servidor ---- */
  r.get('/me/wallet', requireAuth, (req, res) => {
    const w = store.wallet(req.user.id);
    const ledger = db().ledger.filter(l => l.userId === req.user.id).slice(-50).reverse().map(({ n, reason, at }) => ({ n, reason, at }));
    res.json({ credits: w.credits, ledger });
  });
  r.post('/me/wallet/spend', requireAuth, json, (req, res) => {
    const n = Math.round(Number(req.body?.n));
    if (!(n >= 1 && n <= 5000)) return res.status(400).json({ error: 'Valor inválido.' });
    try { const w = store.spend(req.user.id, n, String(req.body?.reason || 'Uso de créditos').slice(0, 120)); res.json({ credits: w.credits }); }
    catch (e) { res.status(e.status || 500).json({ error: e.message, credits: store.wallet(req.user.id).credits }); }
  });

  /* ---- termos ---- */
  r.post('/me/terms', requireAuth, json, (req, res) => {
    if (req.body?.accept !== true) return res.status(400).json({ error: 'É preciso aceitar os termos.' });
    const u = store.user(req.user.id);
    u.terms = { version: TERMS_VERSION, at: new Date().toISOString() }; store.save();
    res.json({ terms: u.terms });
  });

  /* ---- portabilidade (art. 18, V, LGPD) ---- */
  r.get('/me/export', requireAuth, (req, res) => {
    const id = req.user.id, d = db();
    const { salt, hash, ...user } = store.user(id);
    const out = {
      geradoEm: new Date().toISOString(),
      aviso: 'Cópia dos seus dados pessoais guardados pelo APPET (LGPD, art. 18). Senhas não são exportadas.',
      conta: user,
      perfil: d.profiles[id] || null,
      publicacoes: d.stories.filter(s => s.userId === id),
      reacoesQueVoceFez: d.stories.filter(s => s.reactions?.[id]).map(s => ({ post: s.id, reacao: s.reactions[id] })),
      circulos: d.circles[id] || null,
      cadastros: d.listings.filter(l => l.userId === id),
      servicosContratados: (d.services || []).filter(s => s.userId === id),
      pedidosRecebidos: (d.services || []).filter(s => s.providerId === id),
      pedidosDePagamento: Object.values(d.orders).filter(o => o.userId === id),
      carteira: store.wallet(id),
      movimentosDeCreditos: d.ledger.filter(l => l.userId === id),
      midias: Object.values(d.media).filter(m => m.ownerId === id).map(m => ({ id: m.id, tipo: m.type, url: `/api/media/${m.id}` })),
    };
    res.setHeader('Content-Disposition', `attachment; filename="appet-meus-dados-${new Date().toISOString().slice(0, 10)}.json"`);
    res.type('application/json').send(JSON.stringify(out, null, 2));
  });

  /* ---- exclusão (art. 18, VI, LGPD) ----
     Apaga conta, perfil, publicações, fotos, cadastros, círculos, reações e sessões.
     Registros de pagamento são mantidos anonimizados pelo prazo legal (obrigações fiscais e de defesa em processos). */
  r.delete('/me', requireAuth, json, (req, res) => {
    const id = req.user.id, d = db(), u = store.user(id);
    if (!checkPasswordOf(u, String(req.body?.password || ''))) return res.status(401).json({ error: 'Senha incorreta.' });
    for (const m of Object.values(d.media)) if (m.ownerId === id) store.dropMedia(m.id);
    d.stories = d.stories.filter(s => s.userId !== id);
    for (const s of d.stories) if (s.reactions?.[id]) delete s.reactions[id];
    for (const l of d.listings) if (l.userId !== id) {
      if (l.members) l.members = l.members.filter(m => m.userId !== id);
      if (l.likes) l.likes = l.likes.filter(x => !d.listings.some(z => z.id === x && z.userId === id));
    }
    d.listings = d.listings.filter(l => l.userId !== id);
    delete d.circles[id];
    for (const c of Object.values(d.circles)) {
      c.close = (c.close || []).filter(x => x !== id);
      for (const g of c.groups || []) g.members = (g.members || []).filter(x => x !== id);
    }
    delete d.profiles[id];
    for (const [k, s] of Object.entries(d.sessions)) if (s.userId === id) delete d.sessions[k];
    const anon = 'excluido-' + id.slice(-6);
    for (const o of Object.values(d.orders)) if (o.userId === id) { o.userId = anon; delete o.email; }
    for (const s of d.services || []) { if (s.userId === id) { s.userId = anon; s.note = ''; } if (s.providerId === id) s.providerId = anon; }
    for (const l of d.ledger) if (l.userId === id) l.userId = anon;
    delete d.wallets[id];
    d.reports = (d.reports || []).filter(x => x.by !== id);
    for (const x of d.disputes || []) { if (x.buyerId === id) x.buyerId = anon; if (x.sellerId === id) x.sellerId = anon; }
    d.awards = (d.awards || []).filter(a => a.userId !== id);
    delete d.users[id];
    store.save();
    res.setHeader('Set-Cookie', 'appet_sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  });

  return r;
}
