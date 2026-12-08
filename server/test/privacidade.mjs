// Teste de privacidade: duas contas não podem ver os dados uma da outra.
// Uso: node test/privacidade.mjs   (sobe o servidor numa porta temporária)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4600 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
fs.rmSync(path.join(ROOT, 'data.json'), { force: true });

const srv = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', AI_ORDER: 'none', ADMIN_EMAILS: 'ana@teste.com', AGORA_APP_ID: '0123456789abcdef0123456789abcdef', AGORA_APP_CERTIFICATE: 'fedcba9876543210fedcba9876543210' }, stdio: 'inherit' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) falhas++; };

function cliente() {
  let cookie = '';
  return async (method, p, body, ctype) => {
    const raw = ctype && body instanceof Uint8Array;
    const r = await fetch(BASE + p, { method, headers: { 'content-type': ctype || 'application/json', ...(cookie ? { cookie } : {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await r.clone().json(); } catch {}
    return { status: r.status, data, r };
  };
}
// 1x1 JPEG
const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await sleep(200); }
  const anon = cliente(), A = cliente(), B = cliente();

  ok((await anon('GET', '/api/me/profile')).status === 401, 'sem login não lê perfil');
  ok((await anon('POST', '/api/ai/raw', { messages: [{ role: 'user', content: 'oi' }] })).status === 401, 'sem login não usa a IA');

  ok((await A('POST', '/api/auth/register', { name: 'X', email: 'semtermos@teste.com', password: 'senha-forte-9' })).status === 400, 'sem aceitar os termos não cria conta');
  ok((await A('POST', '/api/auth/register', { acceptTerms: true, name: 'Ana', email: 'ana@teste.com', password: 'senha-forte-1' })).status === 200, 'Ana cria conta');
  ok((await B('POST', '/api/auth/register', { acceptTerms: true, name: 'Beto', email: 'beto@teste.com', password: 'senha-forte-2' })).status === 200, 'Beto cria conta');
  ok((await B('POST', '/api/auth/register', { acceptTerms: true, email: 'ana@teste.com', password: 'qualquer123' })).status === 409, 'e-mail duplicado é recusado');

  await A('PUT', '/api/me/profile', { onboarded: true, tutor: 'Ana', pet: { name: 'Thor' }, chip: { has: true, num: '076099000123456' } });
  const fotoA = (await A('PUT', '/api/me/photo', { image: IMG })).data.photo;
  const privado = (await A('POST', '/api/me/stories', { image: IMG, text: 'só meu', visibility: 'private' })).data.story;
  const publico = (await A('POST', '/api/me/stories', { image: IMG, text: 'para todos', visibility: 'public' })).data.story;

  const perfilB = (await B('GET', '/api/me/profile')).data.profile;
  ok(perfilB === null, 'Beto não recebe o perfil da Ana (nem chip, nem nome do pet)');
  ok((await B('GET', '/api/me/stories')).data.stories.length === 0, 'Beto não vê stories da Ana na conta dele');
  const feedB = (await B('GET', '/api/feed/stories')).data.stories;
  ok(feedB.length === 1 && feedB[0].id === publico.id, 'na comunidade Beto vê só o story público da Ana');
  ok((await B('GET', fotoA)).status === 404, 'Beto não abre a foto de perfil da Ana');
  ok((await B('GET', privado.url)).status === 404, 'Beto não abre a imagem do story privado');
  ok((await B('GET', publico.url)).status === 200, 'Beto abre a imagem do story público');
  ok((await A('GET', fotoA)).status === 200, 'Ana abre a própria foto');
  ok((await B('DELETE', `/api/me/stories/${publico.id}`)).status === 404, 'Beto não apaga story da Ana');
  ok((await anon('GET', privado.url)).status === 401 && (await anon('GET', fotoA)).status === 401, 'sem login, nada privado abre (nem story privado, nem foto de perfil)');
  ok((await anon('GET', publico.url)).status === 200, 'visitante vê a imagem do que foi publicado para todos');
  ok((await anon('GET', '/api/feed?kind=story')).data.posts.every(p => p.visibility === 'public'), 'visitante vê só posts públicos na comunidade');

  ok((await A('PATCH', `/api/me/stories/${publico.id}`, { visibility: 'private' })).status === 200, 'Ana torna o story privado');
  ok((await B('GET', '/api/feed/stories')).data.stories.length === 0, 'e ele some da comunidade');

  ok((await A('POST', '/api/auth/logout')).status === 200, 'Ana sai');
  ok((await A('GET', '/api/me/profile')).status === 401, 'depois de sair, a sessão não vale mais');
  ok((await A('POST', '/api/auth/login', { email: 'ana@teste.com', password: 'errada' })).status === 401, 'senha errada é recusada');
  ok((await A('POST', '/api/auth/login', { email: 'ana@teste.com', password: 'senha-forte-1' })).status === 200, 'Ana entra de novo');
  ok((await A('GET', '/api/me/profile')).data.profile?.pet?.name === 'Thor', 'e encontra os próprios dados');
  // ---- comunidade: reels/stories compartilhados e reações ----
  const VIDEO = new Uint8Array([0,0,0,24,102,116,121,112,109,112,52,50,0,0,0,0,109,112,52,50,105,115,111,109]);
  const JPG = Uint8Array.from(Buffer.from(IMG.split(',')[1], 'base64'));
  const reelPub = (await A('POST', '/api/me/posts?kind=reel&visibility=public&text=' + encodeURIComponent('Thor na praia'), VIDEO, 'video/mp4')).data.post;
  const reelPriv = (await A('POST', '/api/me/posts?kind=reel&visibility=private&text=segredo', VIDEO, 'video/mp4')).data.post;
  const stB = (await B('POST', '/api/me/posts?kind=story&text=' + encodeURIComponent('Bob no parque'), JPG, 'image/jpeg')).data.post;
  ok(reelPub?.mediaType === 'video' && stB?.visibility === 'public', 'reel em vídeo e story publicados (comunidade é o padrão)');
  ok((await A('POST', '/api/me/posts?kind=reel', new Uint8Array([1,2,3]), 'application/pdf')).status === 415, 'formato não suportado é recusado');
  const feedReelsB = (await B('GET', '/api/feed?kind=reel')).data.posts;
  ok(feedReelsB.some(p => p.id === reelPub.id) && !feedReelsB.some(p => p.id === reelPriv.id), 'Beto vê o reel compartilhado e não o privado');
  ok((await B('GET', reelPub.url)).status === 200, 'Beto assiste ao vídeo compartilhado');
  ok((await B('GET', reelPriv.url)).status === 404, 'Beto não abre o vídeo privado');
  ok((await A('GET', '/api/feed?kind=story')).data.posts.some(p => p.id === stB.id), 'Ana vê o story que Beto compartilhou');
  ok((await B('GET', '/api/feed?kind=reel&q=praia')).data.posts.length === 1 && (await B('GET', '/api/feed?kind=reel&q=neve')).data.posts.length === 0, 'busca na comunidade funciona');
  const r1 = (await B('POST', `/api/posts/${reelPub.id}/react`, { emoji: 'amei' })).data;
  ok(r1.reactions.amei === 1 && r1.myReaction === 'amei', 'Beto reage com "amei"');
  const r2 = (await B('POST', `/api/posts/${reelPub.id}/react`, { emoji: 'haha' })).data;
  ok(r2.reactions.amei === 0 && r2.reactions.haha === 1, 'trocar de reação não duplica');
  await A('POST', `/api/posts/${reelPub.id}/react`, { emoji: 'haha' });
  const visto = (await B('GET', '/api/feed?kind=reel')).data.posts.find(p => p.id === reelPub.id);
  ok(visto.reactions.haha === 2 && visto.myReaction === 'haha', 'contagem soma as reações de todos');
  ok((await B('POST', `/api/posts/${reelPub.id}/react`, { emoji: 'haha' })).data.reactions.haha === 1, 'reagir de novo com o mesmo emoji remove');
  ok((await B('POST', `/api/posts/${reelPub.id}/react`, { emoji: 'bomba' })).status === 400, 'emoji fora da lista é recusado');
  ok((await B('POST', `/api/posts/${reelPriv.id}/react`, { emoji: 'amei' })).status === 404, 'não dá para reagir a post privado de outra pessoa');
  ok((await B('DELETE', `/api/me/posts/${reelPub.id}`)).status === 404, 'Beto não apaga o reel da Ana');
  ok((await A('PATCH', `/api/me/posts/${reelPub.id}`, { visibility: 'private' })).status === 200 && !(await B('GET', '/api/feed?kind=reel')).data.posts.length, 'Ana deixa de compartilhar e o reel some da comunidade');

  // ---- públicos: amigos próximos e grupos ----
  const C = cliente();
  await C('POST', '/api/auth/register', { acceptTerms: true, name: 'Caio', email: 'caio@teste.com', password: 'senha-forte-3' });
  const idB = (await B('GET', '/api/auth/me')).data.user.id, idC = (await C('GET', '/api/auth/me')).data.user.id;
  const busca = (await A('GET', '/api/users/search?q=beto')).data.users;
  ok(busca.length === 1 && busca[0].id === idB && !('email' in busca[0]), 'busca de tutores acha o Beto sem expor o e-mail');
  ok((await A('GET', '/api/users/search?q=caio@teste.com')).data.users[0]?.id === idC, 'busca por e-mail exato funciona');
  ok((await A('PUT', '/api/me/close', { members: [idB, 'usr_inexistente'] })).data.close.length === 1, 'Ana põe o Beto nos amigos próximos (id inválido ignorado)');
  const fam = (await A('POST', '/api/me/groups', { name: 'Família', members: [idC] })).data.groups[0];
  ok(fam?.name === 'Família' && fam.members[0].id === idC, 'Ana cria o grupo Família com o Caio');
  const pClose = (await A('POST', '/api/me/posts?kind=reel&visibility=close&text=amigos', VIDEO, 'video/mp4')).data.post;
  const pFam = (await A('POST', `/api/me/posts?kind=reel&visibility=group&groups=${fam.id}&text=familia`, VIDEO, 'video/mp4')).data.post;
  const pPub = (await A('POST', '/api/me/posts?kind=story&text=todos', JPG, 'image/jpeg')).data.post;
  ok(pPub.visibility === 'public', 'sem escolher nada, o post é público');
  ok((await A('POST', '/api/me/posts?kind=reel&visibility=group&groups=grp_de_outro', VIDEO, 'video/mp4')).status === 400, 'não dá para usar grupo de outra pessoa');
  const vB = (await B('GET', '/api/feed?kind=reel')).data.posts.map(p => p.id), vC = (await C('GET', '/api/feed?kind=reel')).data.posts.map(p => p.id);
  ok(vB.includes(pClose.id) && !vB.includes(pFam.id), 'Beto (amigo próximo) vê o post de amigos próximos e não o da Família');
  ok(vC.includes(pFam.id) && !vC.includes(pClose.id), 'Caio (Família) vê o post do grupo e não o de amigos próximos');
  ok((await C('GET', '/api/feed?kind=reel')).data.posts.find(p => p.id === pFam.id).audience.groups[0]?.name === 'Família', 'Caio vê que o post foi para o grupo Família');
  ok((await C('GET', pClose.url)).status === 404 && (await B('GET', pClose.url)).status === 200, 'arquivo de amigos próximos só abre para amigos próximos');
  ok((await C('POST', `/api/posts/${pClose.id}/react`, { emoji: 'amei' })).status === 404 && (await B('POST', `/api/posts/${pClose.id}/react`, { emoji: 'amei' })).status === 200, 'só quem pode ver consegue reagir');
  await A('PATCH', `/api/me/groups/${fam.id}`, { members: [] });
  ok(!(await C('GET', '/api/feed?kind=reel')).data.posts.some(p => p.id === pFam.id) && (await C('GET', pFam.url)).status === 404, 'Caio removido do grupo perde o acesso na hora');
  await A('PUT', '/api/me/close', { members: [] });
  ok((await B('GET', pClose.url)).status === 404, 'Beto removido dos amigos próximos perde o acesso');
  ok((await A('PATCH', `/api/me/posts/${pFam.id}`, { visibility: 'public' })).data.post.visibility === 'public' && (await C('GET', pFam.url)).status === 200, 'Ana muda o post para público e todos veem');
  await A('POST', '/api/me/groups', { name: 'Parque', members: [idB] });
  const parque = (await A('GET', '/api/me/circles')).data.groups.find(g => g.name === 'Parque');
  const pParque = (await A('POST', `/api/me/posts?kind=reel&visibility=group&groups=${parque.id}&text=parque`, VIDEO, 'video/mp4')).data.post;
  await A('DELETE', `/api/me/groups/${parque.id}`);
  ok((await B('GET', pParque.url)).status === 404 && (await A('GET', '/api/me/posts?kind=reel')).data.posts.find(p => p.id === pParque.id).visibility === 'private', 'apagar o grupo deixa os posts dele só com a dona');
  ok((await C('GET', '/api/me/circles')).data.close.length === 0, 'cada um só vê os próprios círculos');

  // ---- ranking de reações e medalhas ----
  const reelB = (await B('POST', '/api/me/posts?kind=reel&text=' + encodeURIComponent('Bob campeão'), VIDEO, 'video/mp4')).data.post;
  await A('POST', `/api/posts/${reelB.id}/react`, { emoji: 'amei' });
  await C('POST', `/api/posts/${reelB.id}/react`, { emoji: 'brilhou' });
  await B('POST', `/api/posts/${pPub.id}/react`, { emoji: 'fofo' });
  const rk = (await C('GET', '/api/ranking')).data;
  ok(rk.top[0]?.id === reelB.id && rk.top[0].periodTotal === 2 && rk.top[1]?.id === pPub.id, 'ranking ordena pelo total de reações do período');
  ok(rk.period.days === 7 && rk.period.end - rk.period.start === 7 * 864e5, 'período padrão de 7 dias');
  ok(!rk.top.some(p => p.id === pClose.id), 'posts que não são públicos não entram no ranking');
  ok((await C('PUT', '/api/admin/ranking', { closeNow: true })).status === 403, 'quem não é administrador não mexe no ranking');
  ok((await A('GET', '/api/auth/me')).data.user.isAdmin === true && (await B('GET', '/api/auth/me')).data.user.isAdmin === false, 'Ana é administradora pelo ADMIN_EMAILS');
  ok((await A('PUT', '/api/admin/ranking', { days: 0 })).status === 400, 'período inválido é recusado');
  ok((await A('PUT', '/api/admin/ranking', { closeNow: true, days: 14 })).data.period.days === 14, 'administradora encerra a rodada e muda para 14 dias');
  const rk2 = (await B('GET', '/api/ranking')).data;
  ok(rk2.winners[0]?.posts[0]?.post?.id === reelB.id && rk2.winners[0].posts[0].place === 1, 'o reel mais reagido ganha a medalha de 1º lugar');
  ok(rk2.winners[0].posts[1]?.place === 2, 'o 2º lugar também é premiado');
  ok(rk2.myBadges.some(b => b.place === 1 && b.postId === reelB.id), 'a medalha aparece no perfil do Beto');
  ok((await A('GET', '/api/feed?kind=reel')).data.posts.find(p => p.id === reelB.id).badges[0]?.place === 1, 'o post premiado mostra o selo para todos');
  ok(rk2.top.length === 0, 'nova rodada começa zerada');

  // ---- dados do pet por conta ----
  await A('PUT', '/api/me/profile', { state: { vac: [{ n: 'V10', next: '2027-01-01' }], xp: 50 } });
  ok((await A('GET', '/api/me/profile')).data.profile.state.vac[0].n === 'V10', 'vacinas e progresso ficam salvos na conta');
  ok(!(await B('GET', '/api/me/profile')).data.profile?.state, 'e não aparecem para outra conta');

  // ---- cadastros reais (no lugar dos exemplos) ----
  ok((await anon('GET', '/api/listings?type=pro')).data.listings.length === 0, 'sem cadastros reais, a lista de profissionais vem vazia (o app mostra exemplos)');
  const pro = (await B('POST', '/api/me/listings', { type: 'pro', data: { kind: 'vet', name: 'Dr. Beto', price: 'R$ 150', area: 'Centro', segredo: 'x' } })).data.listing;
  ok(pro?.data?.name === 'Dr. Beto' && !('segredo' in pro.data), 'Beto se cadastra como veterinário (campos extras ignorados)');
  const vistoPro = (await anon('GET', '/api/listings?type=pro')).data.listings;
  ok(vistoPro.length === 1 && vistoPro[0].owner.name === 'Beto' && !('email' in vistoPro[0].owner), 'visitantes veem o cadastro real, sem e-mail do dono');
  await C('POST', '/api/me/listings', { type: 'match', data: { petName: 'Rex', breed: 'SRD' } });
  await C('POST', '/api/me/listings', { type: 'match', data: { petName: 'Rex', breed: 'SRD', bio: 'brincalhão' } });
  ok((await A('GET', '/api/listings?type=match')).data.listings.length === 1, 'cada tutor tem um só perfil no PetMatch');
  ok((await A('DELETE', `/api/me/listings/${pro.id}`)).status === 404, 'ninguém apaga o cadastro de outra pessoa');
  // ---- adoção ----
  const doa = (await A('POST', '/api/me/listings', { type: 'adopt', data: { petName: 'Pipoca', species: 'cão', area: 'Centro', status: 'disponivel' } })).data.listing;
  ok(doa && (await anon('GET', '/api/listings?type=adopt')).data.listings.some(l => l.id === doa.id), 'pet para adoção aparece para todos, até visitantes');
  const ped = (await B('POST', '/api/me/services', { kind: 'adoption', title: 'Adotar Pipoca', listingId: doa.id, note: 'Tenho quintal' })).data.service;
  ok(ped.status === 'pendente', 'pedido de adoção começa pendente');
  ok((await A('GET', '/api/me/services')).data.received.some(x => x.id === ped.id && x.note === 'Tenho quintal' && !JSON.stringify(x.client).includes('@')), 'quem doa recebe o pedido (sem e-mail do adotante)');
  ok((await C('PATCH', `/api/me/received/${ped.id}`, { status: 'aprovado' })).status === 404, 'só quem doa aprova a adoção');
  await A('PATCH', `/api/me/received/${ped.id}`, { status: 'aprovado' });
  ok((await B('GET', '/api/me/services')).data.services.find(x => x.id === ped.id).status === 'aprovado' && (await anon('GET', '/api/listings?type=adopt')).data.listings.find(l => l.id === doa.id).data.status === 'adotado', 'aprovado: adotante vê, e o pet fica como adotado');
  // ---- tutor anjo ----
  const anj = (await A('POST', '/api/me/listings', { type: 'angel', data: { petName: 'Thor', cycleDays: 7, start: '2026-12-01', maxGuardians: 3 } })).data.listing;
  ok((await B('POST', `/api/listings/${anj.id}/join`, { msg: 'Moro perto' })).data.listing.myStatus === 'pendente', 'pedido para ser tutor anjo fica pendente');
  ok((await A('GET', '/api/listings?type=angel')).data.listings.find(l => l.id === anj.id).pending.length === 1 && !(await C('GET', '/api/listings?type=angel')).data.listings.find(l => l.id === anj.id).pending, 'só o tutor principal vê os pedidos pendentes');
  ok((await C('PATCH', `/api/me/listings/${anj.id}/members/${(await B('GET', '/api/auth/me')).data.user.id}`, { approve: true })).status === 404, 'outra pessoa não aprova tutores anjo');
  await A('PATCH', `/api/me/listings/${anj.id}/members/${(await B('GET', '/api/auth/me')).data.user.id}`, { approve: true });
  ok((await C('GET', '/api/listings?type=angel')).data.listings.find(l => l.id === anj.id).guardians.length === 1, 'aprovado entra no rodízio da guarda');
  await C('POST', `/api/listings/${anj.id}/join`, {});
  // ---- petsitter ----
  await B('POST', '/api/me/listings', { type: 'sitter', data: { name: 'Bia Sitter', area: 'Pinheiros', lat: -23.5671234, lng: -46.6912345 } });
  await C('POST', '/api/me/listings', { type: 'sitter', data: { name: 'Caio Sitter', area: 'Tatuapé', lat: -23.5401, lng: -46.5764 } });
  const perto = (await anon('GET', '/api/listings?type=sitter&lat=-23.566&lng=-46.69')).data.listings;
  ok(perto[0].data.name === 'Bia Sitter' && perto[0].distKm < 2 && perto[1].distKm > 8, 'petsitters ordenados pela distância');
  ok(perto.every(l => l.data.lat === undefined && l.data.lng === undefined), 'a localização exata do petsitter nunca é mostrada');
  ok((await anon('GET', '/api/listings?type=sitter&q=tatuape')).data.listings.length === 1, 'busca de petsitter por bairro, sem acento');
  // ---- cobrança (Stripe) ----
  const itemV = (await A('POST', '/api/me/listings', { type: 'item', data: { title: 'Caminha', price: '50' } })).data.listing;
  ok((await C('POST', '/api/pay/link', { listing: { id: 'nao-existe', amount: 1 } })).status === 404, 'pagamento: item inexistente é recusado');
  ok((await A('POST', '/api/pay/link', { listing: { id: itemV.id } })).status === 400, 'pagamento: ninguém compra o próprio item');
  ok((await anon('POST', '/api/pay/link', { packageId: 'p1' })).status === 401, 'pagamento: precisa estar logado');
  ok((await C('GET', '/api/pay/order/qualquer')).status === 404, 'pagamento: pedido de outra pessoa não aparece');
  ok((await anon('GET', '/api/health')).data.stripe === false, 'sem chaves, o Stripe aparece como não configurado');
  ok((await anon('GET', '/api/connect/status')).status === 401, 'recebimentos: precisa estar logado');
  ok((await B('GET', '/api/connect/status')).data.configured === false && (await B('POST', '/api/connect/onboard', { acceptTerms: true })).status === 503, 'recebimentos: sem chaves, avisa que não está configurado');
  // ---- carteira no servidor ----
  ok((await A('GET', '/api/me/wallet')).data.credits === 0, 'conta nova começa sem créditos (sem bônus fictício)');
  ok((await A('POST', '/api/me/wallet/spend', { n: 30, reason: 'teste' })).status === 402, 'não dá para gastar créditos que não tem');
  ok((await A('POST', '/api/me/wallet/spend', { n: -50 })).status === 400, 'valor negativo é recusado');
  await A('PUT', '/api/me/profile', { state: { xp: 77 } });
  const brd = (await A('GET', '/api/board')).data.board;
  ok(brd.some(x => x.xp === 77 && x.me) && !JSON.stringify(brd).includes('@'), 'placar mostra XP real sem e-mail');
  const mC = (await C('GET', '/api/listings?type=match')).data.listings[0];
  ok((await A('POST', `/api/listings/${mC.id}/like`)).status === 400, 'precisa ter o próprio pet no PetMatch para dar pata');
  const mA = (await A('POST', '/api/me/listings', { type: 'match', data: { petName: 'Thor' } })).data.listing;
  ok((await A('POST', `/api/listings/${mC.id}/like`)).data.match === false, 'pata de um lado só ainda não é match');
  ok((await C('POST', `/api/listings/${mA.id}/like`)).data.match === true, 'quando o outro tutor também dá pata, vira match');
  ok((await A('GET', '/api/me/matches')).data.matches[0]?.data?.petName === 'Rex' && (await B('GET', '/api/me/matches')).data.matches.length === 0, 'o match aparece só para os dois');
  const svc = (await A('POST', '/api/me/services', { kind: 'booking', title: 'Consulta', listingId: pro.id, when: 'Sex 10:00', price: 150 })).data.service;
  ok(svc.with === 'Dr. Beto', 'Ana agenda com o veterinário real');
  ok((await A('GET', '/api/me/services')).data.services.length === 1, 'o serviço contratado aparece para a Ana');
  ok((await B('GET', '/api/me/services')).data.received[0]?.client?.name === 'Ana', 'e o pedido chega para o Beto');
  ok((await C('GET', '/api/me/services')).data.services.length === 0, 'outra conta não vê os serviços da Ana');

  // ---- lives ----
  ok((await anon('POST', '/api/lives', { title: 'x' })).status === 401, 'sem login não dá para começar live');
  const lv = (await A('POST', '/api/lives', { title: 'Thor no parque', petName: 'Thor' })).data;
  ok(lv.token && lv.channel && lv.appId, 'Ana começa uma live e recebe o token de transmissão');
  ok((await anon('GET', '/api/lives')).data.lives.some(l => l.id === lv.live.id), 'a live aparece na lista para todos');
  const jn = (await B('POST', `/api/lives/${lv.live.id}/join`)).data;
  ok(jn.token && jn.token !== lv.token && jn.live.viewers === 1, 'Beto entra como espectador (token de audiência) e conta 1 espectador');
  await B('POST', `/api/lives/${lv.live.id}/events`, { type: 'chat', text: 'Que lindo!' });
  await C('POST', `/api/lives/${lv.live.id}/events`, { type: 'react', emoji: 'amei' });
  ok((await B('POST', `/api/lives/${lv.live.id}/events`, { type: 'react', emoji: 'bomba' })).status === 400, 'reação fora da lista é recusada');
  const evs = (await A('GET', `/api/lives/${lv.live.id}/events?since=0`)).data.events;
  ok(evs.some(e => e.type === 'chat' && e.text === 'Que lindo!') && evs.some(e => e.type === 'react' && e.emoji === 'amei'), 'chat e reações chegam para quem transmite');
  ok((await B('POST', `/api/lives/${lv.live.id}/end`)).status === 404, 'só quem transmite encerra a live');
  await A('POST', `/api/lives/${lv.live.id}/end`);
  ok(!(await anon('GET', '/api/lives')).data.lives.length && (await C('POST', `/api/lives/${lv.live.id}/join`)).status === 404, 'live encerrada sai da lista e não aceita novos espectadores');

  // ---- denúncias e moderação ----
  const denunciado = (await A('POST', '/api/me/stories', { image: IMG, text: 'post para moderar', visibility: 'public' })).data.story;
  ok((await A('POST', '/api/reports', { type: 'post', id: denunciado.id, reason: 'outro' })).status === 400, 'ninguém denuncia o próprio post');
  await C('POST', '/api/reports', { type: 'post', id: denunciado.id, reason: 'golpe ou fraude' });
  ok((await anon('GET', '/api/feed?kind=story')).data.posts.some(p => p.id === denunciado.id), 'uma denúncia comum não esconde o post');
  await B('POST', '/api/reports', { type: 'post', id: denunciado.id, reason: 'maus-tratos' });
  ok(!(await anon('GET', '/api/feed?kind=story')).data.posts.some(p => p.id === denunciado.id), 'denúncia de maus-tratos esconde o post na hora');
  ok((await B('GET', '/api/admin/reports')).status === 403, 'só administradores veem a fila de moderação');
  const fila = (await A('GET', '/api/admin/reports')).data.items;
  ok(fila.some(x => x.targetId === denunciado.id && x.reports.length === 2 && x.hidden), 'a fila agrupa as denúncias do mesmo conteúdo');
  await A('POST', '/api/admin/reports/resolve', { type: 'post', targetId: denunciado.id, action: 'manter' });
  ok((await anon('GET', '/api/feed?kind=story')).data.posts.some(p => p.id === denunciado.id), 'moderador mantém: o post volta');
  // ---- conta: recuperar senha e pedidos ----
  ok((await anon('POST', '/api/auth/forgot', { email: 'ana@teste.com' })).status === 503, 'sem e-mail configurado, a recuperação avisa que não está disponível');
  ok((await anon('POST', '/api/auth/reset', { token: 'invalido', password: 'nova-senha-123' })).status === 400, 'link de redefinição inválido é recusado');
  ok(Array.isArray((await B('GET', '/api/me/orders')).data.orders), 'pedidos do Brechó: lista própria');
  ok((await B('POST', '/api/orders/nao-existe/confirm')).status === 404 && (await B('POST', '/api/orders/nao-existe/dispute', { reason: 'x' })).status === 404, 'ninguém mexe em pedido que não é seu');
  ok((await B('GET', '/api/admin/disputes')).status === 403, 'só administradores decidem disputas');
  // ---- LGPD: baixar meus dados e excluir conta ----
  const exp = await C('GET', '/api/me/export');
  ok(exp.status === 200 && exp.data.conta?.email === 'caio@teste.com' && !JSON.stringify(exp.data).includes('"hash"') && !JSON.stringify(exp.data).includes('"salt"'), 'baixar meus dados traz a conta, sem senha');
  ok((await anon('GET', '/api/me/export')).status === 401, 'ninguém baixa dados sem login');
  ok((await C('DELETE', '/api/me', { password: 'errada' })).status === 401, 'excluir conta exige a senha');
  ok((await C('DELETE', '/api/me', { password: 'senha-forte-3' })).status === 200, 'Caio exclui a própria conta');
  ok((await C('GET', '/api/auth/me')).data.user === null, 'a sessão de quem excluiu a conta acaba');
  ok((await C('POST', '/api/auth/login', { email: 'caio@teste.com', password: 'senha-forte-3' })).status === 401, 'conta excluída não entra mais');
  ok(!JSON.stringify((await anon('GET', '/api/listings?type=sitter')).data).includes('Caio Sitter'), 'os cadastros de quem excluiu somem');
  ok((await A('GET', '/')).status === 200, 'o app (index.html) continua sendo servido');
} catch (e) {
  console.error(e); falhas++;
} finally {
  srv.kill();
  fs.rmSync(path.join(ROOT, 'data.json'), { force: true });
  console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo: privacidade e comunidade funcionando.');
  process.exit(falhas ? 1 : 0);
}
