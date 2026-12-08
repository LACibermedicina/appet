// Recuperação de senha e confirmação de e-mail.
import crypto from 'node:crypto';
import express from 'express';
import { store } from './store.js';
import { hashPassword, sha, requireAuth } from './auth.js';
import { sendMail, mailReady } from './mail.js';

const env = process.env;
const base = req => env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
const tok = () => crypto.randomBytes(24).toString('base64url');
const hits = new Map(); // limite simples por IP
const tooMany = (req, max = 5) => { const k = req.ip; const now = Date.now(); const a = (hits.get(k) || []).filter(t => now - t < 15 * 60e3); a.push(now); hits.set(k, a); return a.length > max; };

export async function sendVerification(req, u) {
  if (!mailReady() || u.emailVerified) return false;
  const t = tok(); u.verify = { hash: sha(t), exp: Date.now() + 3 * 86400e3 }; store.save();
  return sendMail(u.email, 'Confirme seu e-mail no APPET', `Olá, ${u.name || 'tutor(a)'}!\n\nConfirme seu e-mail abrindo o link abaixo:\n${base(req)}/?verificar=${t}\n\nSe não foi você, ignore esta mensagem.`);
}

export function accountRouter() {
  const r = express.Router();
  const json = express.json();

  // sempre responde igual, para não revelar se o e-mail existe
  r.post('/auth/forgot', json, async (req, res) => {
    if (tooMany(req)) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    if (!mailReady()) return res.status(503).json({ error: 'Recuperação por e-mail ainda não está disponível. Fale com o suporte.' });
    const u = store.userByEmail(String(req.body?.email || '').trim().toLowerCase());
    if (u) {
      const t = tok(); u.reset = { hash: sha(t), exp: Date.now() + 3600e3 }; store.save();
      await sendMail(u.email, 'Redefinir sua senha do APPET', `Recebemos um pedido para redefinir sua senha.\n\nAbra o link (vale por 1 hora):\n${base(req)}/?redefinir=${t}\n\nSe não foi você, ignore: sua senha continua a mesma.`).catch(e => console.warn('e-mail:', e.message));
    }
    res.json({ ok: true });
  });

  r.post('/auth/reset', json, (req, res) => {
    if (tooMany(req, 10)) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    const h = sha(String(req.body?.token || '')); const pw = String(req.body?.password || '');
    if (pw.length < 8) return res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres.' });
    const u = Object.values(store.get().users).find(x => x.reset?.hash === h && x.reset.exp > Date.now());
    if (!u) return res.status(400).json({ error: 'Link inválido ou expirado. Peça um novo.' });
    Object.assign(u, hashPassword(pw)); delete u.reset; u.emailVerified = true;
    const d = store.get(); for (const [k, s] of Object.entries(d.sessions)) if (s.userId === u.id) delete d.sessions[k]; // encerra outras sessões
    store.save(); res.json({ ok: true });
  });

  r.post('/auth/verify', json, (req, res) => {
    const h = sha(String(req.body?.token || ''));
    const u = Object.values(store.get().users).find(x => x.verify?.hash === h && x.verify.exp > Date.now());
    if (!u) return res.status(400).json({ error: 'Link inválido ou expirado.' });
    u.emailVerified = true; delete u.verify; store.save(); res.json({ ok: true });
  });

  r.post('/auth/verify/resend', requireAuth, async (req, res) => {
    if (tooMany(req, 3)) return res.status(429).json({ error: 'Aguarde alguns minutos.' });
    const ok = await sendVerification(req, store.user(req.user.id)).catch(() => false);
    res.json({ sent: !!ok });
  });
  return r;
}
