// Brechó: confirmação de entrega, repasse ao vendedor, disputas e reembolsos (Stripe).
import express from 'express';
import { store } from './store.js';
import { requireAuth, isAdmin } from './auth.js';
import { stripe } from './payments.js';
import { connectedAccountOf, accountReady } from './connect.js';
import { sendMail } from './mail.js';

const AUTO_RELEASE_DAYS = Number(process.env.AUTO_RELEASE_DAYS || 10);
const db = () => store.get();
const now = () => new Date().toISOString();
const card = uid => { const u = store.user(uid); const p = db().profiles[uid]; return u ? { id: uid, name: u.name, petName: p?.pet?.name || '' } : { id: uid, name: 'Conta excluída' }; };
const sellerOf = o => o.item?.metadata?.sellerId || null;
const isBrecho = o => !!o.item?.metadata?.listingId;

async function paymentIntentOf(o) {
  if (o.paymentIntent) return o.paymentIntent;
  if (!stripe || o.provider !== 'stripe' || !o.providerId) return null;
  const s = await stripe.checkout.sessions.retrieve(o.providerId, {}, o.stripeAccount ? { stripeAccount: o.stripeAccount } : undefined);
  if (s.payment_intent) store.updateOrder(o.id, { paymentIntent: s.payment_intent });
  return s.payment_intent || null;
}

/** Libera o valor retido ao vendedor (transferência para a conta conectada dele). */
export async function releaseToSeller(o, why = 'entrega confirmada') {
  if (o.status !== 'paid_held' && o.status !== 'awaiting_seller') return o;
  const seller = sellerOf(o); const acct = seller && connectedAccountOf(seller);
  const fee = o.item.fee || 0; const amount = o.item.amount - fee;
  if (!stripe || !acct || !(await accountReady(acct).catch(() => false))) {
    const u = store.updateOrder(o.id, { status: 'awaiting_seller', deliveredAt: o.deliveredAt || now(), releaseNote: why });
    if (o.status !== 'awaiting_seller') sendMail(store.user(seller)?.email, 'APPET · você tem um valor a receber', `A venda "${o.item.name}" foi concluída. Ative os recebimentos em Brechó → Vender para receber R$ ${(amount / 100).toFixed(2).replace('.', ',')}.`).catch(() => {});
    return u;
  }
  const pi = await paymentIntentOf(o);
  let charge = null;
  if (pi) { const p = await stripe.paymentIntents.retrieve(pi); charge = p.latest_charge || null; }
  const tr = await stripe.transfers.create({ amount, currency: 'brl', destination: acct, transfer_group: o.id, ...(charge ? { source_transaction: charge } : {}), metadata: { orderId: o.id } });
  return store.updateOrder(o.id, { status: 'released', releasedAt: now(), transferId: tr.id, deliveredAt: o.deliveredAt || now(), releaseNote: why });
}

/** Reembolso ao comprador (total ou parcial, em centavos). */
export async function refundBuyer(o, amount = null) {
  if (!stripe) throw new Error('Stripe não configurado');
  const pi = await paymentIntentOf(o); if (!pi) throw new Error('Pagamento não encontrado no Stripe');
  const opts = o.stripeAccount ? { stripeAccount: o.stripeAccount } : undefined;
  const params = { payment_intent: pi, ...(amount ? { amount } : {}), ...(o.stripeAccount ? { refund_application_fee: true } : {}), metadata: { orderId: o.id } };
  const rf = await stripe.refunds.create(params, opts);
  const full = !amount || amount >= o.item.amount;
  return store.updateOrder(o.id, { status: full ? 'refunded' : 'partially_refunded', refundId: rf.id, refundedAmount: amount || o.item.amount, refundedAt: now() });
}

/** vendedor que acabou de ativar recebimentos: libera o que estava esperando */
export async function releasePendingFor(sellerId) {
  for (const o of Object.values(db().orders)) if (o.status === 'awaiting_seller' && sellerOf(o) === sellerId) await releaseToSeller(o, 'vendedor ativou recebimentos').catch(e => console.warn('repasse:', e.message));
}

const orderOut = (o, uid) => ({ id: o.id, status: o.status, name: o.item.name, amount: o.item.amount, createdAt: o.createdAt, paidAt: o.paidAt, deliveredAt: o.deliveredAt, releasedAt: o.releasedAt,
  refundedAmount: o.refundedAmount || 0, direct: !!o.stripeAccount, role: o.userId === uid ? 'comprador' : 'vendedor',
  buyer: card(o.userId), seller: sellerOf(o) ? card(sellerOf(o)) : null, dispute: db().disputes.find(d => d.orderId === o.id) || null,
  autoReleaseAt: o.paidAt && o.status === 'paid_held' ? new Date(Date.parse(o.paidAt) + AUTO_RELEASE_DAYS * 86400e3).toISOString() : null });

export function ordersRouter() {
  const r = express.Router(); const json = express.json();

  r.get('/me/orders', requireAuth, (req, res) => {
    const uid = req.user.id;
    const list = Object.values(db().orders).filter(o => isBrecho(o) && o.status !== 'pending' && (o.userId === uid || sellerOf(o) === uid)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    res.json({ orders: list.map(o => orderOut(o, uid)) });
  });

  // comprador confirma que recebeu: libera o valor ao vendedor
  r.post('/orders/:id/confirm', requireAuth, async (req, res) => {
    const o = store.order(req.params.id);
    if (!o || o.userId !== req.user.id) return res.sendStatus(404);
    if (o.status === 'paid') { store.updateOrder(o.id, { status: 'released', deliveredAt: now(), releasedAt: now() }); return res.json({ order: orderOut(store.order(o.id), req.user.id) }); }
    if (o.status !== 'paid_held') return res.status(400).json({ error: 'Este pedido não está aguardando entrega.' });
    try { await releaseToSeller(o); res.json({ order: orderOut(store.order(o.id), req.user.id) }); }
    catch (e) { res.status(502).json({ error: e.message }); }
  });

  // comprador abre disputa (o valor fica retido até a decisão)
  r.post('/orders/:id/dispute', requireAuth, json, (req, res) => {
    const o = store.order(req.params.id);
    if (!o || o.userId !== req.user.id) return res.sendStatus(404);
    if (!['paid_held', 'paid', 'awaiting_seller'].includes(o.status)) return res.status(400).json({ error: 'Não é possível abrir disputa para este pedido.' });
    if (db().disputes.some(d => d.orderId === o.id && d.status === 'aberta')) return res.status(409).json({ error: 'Já existe uma disputa aberta.' });
    const d = { id: 'dsp_' + Date.now().toString(36), orderId: o.id, buyerId: o.userId, sellerId: sellerOf(o), status: 'aberta', createdAt: now(),
      reason: String(req.body?.reason || '').slice(0, 80), text: String(req.body?.text || '').slice(0, 2000), ai: String(req.body?.ai || '').slice(0, 2000), messages: [] };
    store.addDispute(d); store.updateOrder(o.id, { status: 'disputed', prevStatus: o.status });
    sendMail(store.user(d.sellerId)?.email, 'APPET · abriram uma disputa sobre sua venda', `O comprador de "${o.item.name}" abriu uma disputa (${d.reason}). Responda pelo app em Brechó → Pedidos.`).catch(() => {});
    res.json({ dispute: d });
  });

  // comprador ou vendedor envia mensagem na disputa
  r.post('/disputes/:id/messages', requireAuth, json, (req, res) => {
    const d = db().disputes.find(x => x.id === req.params.id);
    if (!d || ![d.buyerId, d.sellerId].includes(req.user.id) && !isAdmin(req.user)) return res.sendStatus(404);
    d.messages.push({ from: req.user.id === d.buyerId ? 'comprador' : req.user.id === d.sellerId ? 'vendedor' : 'APPET', text: String(req.body?.text || '').slice(0, 1000), at: now() });
    store.save(); res.json({ dispute: d });
  });

  /* ---- equipe APPET ---- */
  const admin = (req, res, next) => isAdmin(req.user) ? next() : res.sendStatus(403);
  r.get('/admin/disputes', requireAuth, admin, (req, res) => {
    res.json({ disputes: db().disputes.map(d => ({ ...d, order: store.order(d.orderId) ? orderOut(store.order(d.orderId), d.buyerId) : null, buyer: card(d.buyerId), seller: d.sellerId ? card(d.sellerId) : null })) });
  });
  // decisão: reembolso total, parcial (percentual) ou liberar ao vendedor
  r.post('/admin/disputes/:id/resolve', requireAuth, admin, json, async (req, res) => {
    const d = db().disputes.find(x => x.id === req.params.id); if (!d || d.status !== 'aberta') return res.sendStatus(404);
    const o = store.order(d.orderId); const pct = Math.min(100, Math.max(0, Number(req.body?.refundPercent || 0)));
    try {
      if (pct > 0) await refundBuyer(o, pct >= 100 ? null : Math.round(o.item.amount * pct / 100));
      if (pct < 100) { const cur = store.order(o.id); if (cur.prevStatus === 'paid_held' || cur.prevStatus === 'awaiting_seller') { store.updateOrder(o.id, { status: 'paid_held' }); await releaseToSeller(store.order(o.id), 'decisão da disputa'); } else store.updateOrder(o.id, { status: pct > 0 ? 'partially_refunded' : 'released' }); }
      Object.assign(d, { status: 'resolvida', decision: { refundPercent: pct, note: String(req.body?.note || '').slice(0, 1000), at: now(), by: req.user.id } }); store.save();
      const msg = `Disputa sobre "${o.item.name}" resolvida: ${pct ? `reembolso de ${pct}% ao comprador` : 'valor liberado ao vendedor'}. ${d.decision.note}`;
      for (const uid of [d.buyerId, d.sellerId]) sendMail(store.user(uid)?.email, 'APPET · disputa resolvida', msg).catch(() => {});
      res.json({ dispute: d });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });
  return r;
}

/* liberação automática: sem disputa em N dias depois do pagamento, o valor vai ao vendedor */
export function startAutoRelease() {
  const tick = async () => {
    for (const o of Object.values(db().orders)) {
      if (o.status === 'paid_held' && o.paidAt && Date.now() - Date.parse(o.paidAt) > AUTO_RELEASE_DAYS * 86400e3)
        await releaseToSeller(o, `liberação automática após ${AUTO_RELEASE_DAYS} dias`).catch(e => console.warn('auto-release:', e.message));
    }
  };
  setTimeout(tick, 60e3); setInterval(tick, 3600e3);
}
