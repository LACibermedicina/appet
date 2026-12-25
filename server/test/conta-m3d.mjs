// Teste do "Continuar com a conta m3d": um login central falso responde como o conta.m3d.pro.
// Uso: node test/conta-m3d.mjs   (sobe o appet numa porta temporária, com um data.json próprio)
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4900 + Math.floor(Math.random() * 300), BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? '✔' : '✘'} ${m}`); if (!c) falhas++; };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');

// login central falso: /auth devolve um código; /token confere PKCE e segredo e entrega o id_token da "pessoa" da vez
let pessoa = {}, negar = false; const pend = {};
const central = http.createServer(async (rq, rs) => {
  const u = new URL(rq.url, 'http://x');
  if (u.pathname === '/auth') {
    const volta = new URL(u.searchParams.get('redirect_uri'));
    if (negar) { volta.search = new URLSearchParams({ error: 'access_denied', error_description: 'sem acesso a este app', state: u.searchParams.get('state') }); }
    else { const c = crypto.randomBytes(8).toString('hex'); pend[c] = { nonce: u.searchParams.get('nonce'), ch: u.searchParams.get('code_challenge') }; volta.search = new URLSearchParams({ code: c, state: u.searchParams.get('state') }); }
    rs.writeHead(302, { location: volta.toString() }); return rs.end();
  }
  if (u.pathname === '/token') {
    let b = ''; for await (const x of rq) b += x; const f = new URLSearchParams(b), p = pend[f.get('code')]; delete pend[f.get('code')];
    const pkce = p && crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') === p.ch;
    if (!p || !pkce || f.get('client_secret') !== 'segredo') { rs.writeHead(400); return rs.end('{"error":"invalid_grant"}'); }
    const id = `${b64({ alg: 'RS256' })}.${b64({ iss: CENTRAL, aud: 'appet', exp: Math.floor(Date.now() / 1000) + 300, nonce: p.nonce, ...pessoa })}.assinatura`;
    rs.setHeader('content-type', 'application/json'); return rs.end(JSON.stringify({ id_token: id }));
  }
  rs.writeHead(404); rs.end();
}).listen(0);
await new Promise(r => central.once('listening', r));
const CENTRAL = `http://127.0.0.1:${central.address().port}`;

const DADOS = path.join(ROOT, 'data.json'), copia = fs.existsSync(DADOS) ? fs.readFileSync(DADOS) : null;
fs.rmSync(DADOS, { force: true });
const srv = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', AI_ORDER: 'none', M3D_CONTA_URL: CENTRAL, M3D_CLIENT_ID: 'appet', M3D_CLIENT_SECRET: 'segredo' } });

async function entrar(quem) {
  pessoa = quem; let jar = {};
  const ir = async url => { const r = await fetch(url, { redirect: 'manual', headers: { cookie: Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ') } });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'), i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); } return r; };
  let r = await ir(BASE + '/api/auth/m3d/entrar'); const l1 = r.headers.get('location');
  r = await ir(l1); r = await ir(r.headers.get('location'));
  const me = await (await fetch(BASE + '/api/auth/me', { headers: { cookie: Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ') } })).json();
  return { foi: l1, volta: r.headers.get('location'), user: me.user, jar };
}

try {
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/auth/me'); break; } catch { await sleep(100); } }
  ok((await (await fetch(BASE + '/api/auth/m3d')).json()).ativo === true, 'botão da conta m3d fica ativo com as três variáveis');
  const a = await entrar({ sub: 'c1', preferred_username: 'carla@exemplo.com', email: 'carla@exemplo.com', email_verified: true, name: 'Carla', m3d_papel: 'usuario' });
  ok(a.foi.startsWith(CENTRAL + '/auth?') && /code_challenge_method=S256/.test(a.foi), 'vai ao login central com PKCE');
  ok(a.volta === '/', 'volta para o appet');
  ok(a.user?.email === 'carla@exemplo.com' && a.user.name === 'Carla' && a.user.isAdmin === false, 'primeira entrada cria a conta no appet');
  ok(a.user?.terms === null, 'a conta nova ainda precisa aceitar os Termos (o app mostra o aviso)');
  const b = await entrar({ sub: 'c1', preferred_username: 'carla@exemplo.com', email: 'carla@exemplo.com', email_verified: true, name: 'Carla' });
  ok(b.user?.id === a.user.id, 'segunda entrada usa a mesma conta');
  const r = await entrar({ sub: 'root1', preferred_username: 'root', name: 'root', m3d_papel: 'admin' });
  ok(r.user?.email === 'root@conta.m3d.pro' && r.user.isAdmin === true, 'root do login central entra como administrador');
  negar = true; const n = await entrar({ sub: 'x' }); negar = false;
  ok(/m3d_erro=sem_acesso/.test(n.volta) && !n.user, 'conta sem acesso volta com aviso e sem sessão');
  const falso = await fetch(BASE + '/api/auth/m3d/retorno?code=abc&state=zzz', { redirect: 'manual' });
  ok(/m3d_erro=sessao_expirada/.test(falso.headers.get('location')), 'retorno sem o cookie da tentativa é recusado');
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'carla@exemplo.com', password: '' }) });
  ok(login.status === 401, 'conta criada pela conta m3d não entra com senha vazia');
} finally {
  srv.kill(); central.close();
  fs.rmSync(DADOS, { force: true }); if (copia) fs.writeFileSync(DADOS, copia);
}
console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo.'); process.exit(falhas ? 1 : 0);
