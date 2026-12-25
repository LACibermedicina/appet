// Entrar com a conta m3d (login central conta.m3d.pro, OpenID Connect com PKCE).
// Fica ativo só com M3D_CONTA_URL, M3D_CLIENT_ID e M3D_CLIENT_SECRET no .env (ou em /etc/m3d/comum.env, menos o segredo).
// O id_token chega direto do login central por HTTPS, na troca autenticada com o segredo do app, então basta conferir
// emissor, público, validade e nonce (OpenID Connect Core 3.1.3.7). Quem chega pela primeira vez ganha uma conta no appet.
import crypto from 'node:crypto';
import express from 'express';
import { store } from './store.js';
import { setSession, hashPassword } from './auth.js';

const COOKIE = 'appet_m3d';
const b64 = b => Buffer.from(b).toString('base64url');
const conf = (env = process.env) => {
  const url = String(env.M3D_CONTA_URL || '').replace(/\/$/, '');
  return { url, id: env.M3D_CLIENT_ID, secret: env.M3D_CLIENT_SECRET, ok: !!(url && env.M3D_CLIENT_ID && env.M3D_CLIENT_SECRET) };
};
const chave = () => crypto.createHash('sha256').update('appet-m3d:' + (process.env.M3D_CLIENT_SECRET || '')).digest();
const assinar = obj => { const p = b64(JSON.stringify(obj)); return p + '.' + b64(crypto.createHmac('sha256', chave()).update(p).digest()); };
const conferir = v => {
  const [p, s] = String(v || '').split('.');
  if (!p || !s) return null;
  const esperado = b64(crypto.createHmac('sha256', chave()).update(p).digest());
  if (s.length !== esperado.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(esperado))) return null;
  const o = JSON.parse(Buffer.from(p, 'base64url').toString());
  return o.exp > Date.now() ? o : null;
};
const lerCookie = req => (String(req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '=')) || '').slice(COOKIE.length + 1);
const base = req => String(process.env.M3D_RETORNO_BASE || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const retornoUrl = req => base(req) + '/api/auth/m3d/retorno';
const sair = (res, erro) => res.redirect('/' + (erro ? '#m3d_erro=' + encodeURIComponent(erro) : ''));

/** Confere o id_token (já recebido do login central por HTTPS) e devolve as informações da pessoa. */
export function lerIdToken(idToken, { url, id }, nonce, agora = Date.now()) {
  const partes = String(idToken || '').split('.');
  if (partes.length !== 3) throw new Error('id_token_invalido');
  const p = JSON.parse(Buffer.from(partes[1], 'base64url').toString());
  if (p.iss !== url) throw new Error('emissor_invalido');
  if (!(p.aud === id || (Array.isArray(p.aud) && p.aud.includes(id)))) throw new Error('publico_invalido');
  if (!(p.exp * 1000 > agora)) throw new Error('id_token_expirado');
  if (p.nonce !== nonce) throw new Error('nonce_invalido');
  return p;
}

/** Acha ou cria o usuário do appet para quem veio do login central. */
export function usuarioDe(p) {
  const login = String(p.preferred_username || '').trim().toLowerCase();
  if (!login) throw new Error('sem_login');
  // contas sem e-mail (como o root) ganham um endereço interno que nunca recebe mensagens
  const email = String(p.email || (login.includes('@') ? login : `${login}@conta.m3d.pro`)).toLowerCase();
  let u = store.userByM3d(p.sub) || store.userByEmail(email);
  if (!u) {
    u = store.addUser({ id: `usr_${crypto.randomBytes(9).toString('base64url')}`, email, name: String(p.name || login).slice(0, 60),
      // senha aleatória que ninguém conhece: entra pela conta m3d (ou define uma pelo "Esqueci minha senha")
      ...hashPassword(crypto.randomBytes(24).toString('hex')), createdAt: new Date().toISOString(), terms: null, emailVerified: !!p.email_verified });
    const bonus = Math.max(0, Math.round(Number(process.env.WELCOME_CREDITS || 0)));
    if (bonus) store.addCredits(u.id, bonus, 'Bônus de boas-vindas');
  }
  u.m3dSub = p.sub; u.m3dPapel = p.m3d_papel || null;
  if (p.email_verified && u.email === email) u.emailVerified = true;
  store.addUser(u);
  return u;
}

export function contaM3dRouter() {
  const r = express.Router();
  r.get('/auth/m3d', (_req, res) => res.json({ ativo: conf().ok }));
  r.get('/auth/m3d/entrar', (req, res) => {
    const c = conf();
    if (!c.ok) return sair(res, 'nao_configurado');
    const state = b64(crypto.randomBytes(18)), nonce = b64(crypto.randomBytes(18)), v = b64(crypto.randomBytes(32));
    const q = new URLSearchParams({ client_id: c.id, response_type: 'code', scope: 'openid email profile', redirect_uri: retornoUrl(req), state, nonce,
      code_challenge: b64(crypto.createHash('sha256').update(v).digest()), code_challenge_method: 'S256' });
    res.setHeader('Set-Cookie', `${COOKIE}=${assinar({ state, nonce, v, exp: Date.now() + 600e3 })}; HttpOnly; Path=/api/auth/m3d; SameSite=Lax; Max-Age=600${req.secure ? '; Secure' : ''}`);
    res.redirect(`${c.url}/auth?${q}`);
  });
  r.get('/auth/m3d/retorno', async (req, res) => {
    const c = conf();
    try {
      if (!c.ok) throw new Error('nao_configurado');
      if (req.query.error) throw new Error(/sem acesso/.test(String(req.query.error_description || '')) ? 'sem_acesso' : 'cancelado');
      const st = conferir(lerCookie(req));
      if (!st) throw new Error('sessao_expirada');
      if (!req.query.code || req.query.state !== st.state) throw new Error('estado_invalido');
      const t = await fetch(`${c.url}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: String(req.query.code), redirect_uri: retornoUrl(req), client_id: c.id, client_secret: c.secret, code_verifier: st.v }) });
      const tok = await t.json().catch(() => ({}));
      if (!t.ok || !tok.id_token) throw new Error('troca_de_codigo_falhou');
      const u = usuarioDe(lerIdToken(tok.id_token, c, st.nonce));
      if (u.suspended) throw new Error('suspensa');
      setSession(req, res, u.id);
      console.log(`login m3d: ${u.email}`);
      res.redirect('/');
    } catch (e) {
      console.error('login m3d falhou:', e.message);
      res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/api/auth/m3d; SameSite=Lax; Max-Age=0`);
      sair(res, e.message);
    }
  });
  return r;
}
