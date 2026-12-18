// Vendedores recebem direto (Stripe Connect · Accounts v2).
// Cada tutor que vende no Brechó (ou presta serviço) vira uma conta conectada: recebe o pagamento
// do comprador na própria conta, e a taxa do APPET é transferida à plataforma (application_fee_amount).
import Stripe from 'stripe';
import express from 'express';
import { store } from './store.js';
import { requireAuth } from './auth.js';

const env = process.env;
const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: '2026-03-25.dahlia' }) : null;
const isTest = () => /^(sk|rk)_test_/.test(String(env.STRIPE_SECRET_KEY || ''));

/** ID da conta conectada do usuário (ou null) */
// contas de teste não existem em produção (e vice-versa): guarda uma por modo
const MODE = () => isTest() ? 'test' : 'live';
const accountField = u => { u.stripeAccounts ??= {}; if (u.stripeAccountId && !u.stripeAccounts.test) { u.stripeAccounts.test = u.stripeAccountId; delete u.stripeAccountId; } return u.stripeAccounts; };
export const connectedAccountOf = userId => { const u = store.user(userId); return u ? accountField(u)[MODE()] || null : null; };

/** A conta já pode receber cartões? (consulta o Stripe; cache de 10 min) */
const cache = new Map();
export async function accountReady(accountId) {
  if (!stripe || !accountId) return false;
  const c = cache.get(accountId);
  if (c && Date.now() - c.at < 600000) return c.ready;
  const acct = await stripe.v2.core.accounts.retrieve(accountId, { include: ['configuration.merchant', 'requirements'] });
  const ready = acct.configuration?.merchant?.capabilities?.card_payments?.status === 'active';
  cache.set(accountId, { ready, at: Date.now() });
  return ready;
}

async function createAccount(user, ip) {
  const params = {
    contact_email: user.email,
    display_name: user.name || user.email.split('@')[0],
    dashboard: 'full',
    identity: {
      country: 'br',
      attestations: { terms_of_service: { account: { date: new Date().toISOString(), ip } } },
    },
    configuration: {
      customer: { capabilities: { automatic_indirect_tax: { requested: true } } },
      merchant: { capabilities: { card_payments: { requested: true } } },
    },
    defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
    include: ['configuration.customer', 'configuration.merchant', 'identity', 'requirements'],
  };
  if (isTest()) { // só no modo de teste: aceita os termos em nome da conta e usa telefone fictício
    params.identity.business_details = { phone: '0000000000' };
    params.identity.attestations.terms_of_service.account.simulate_accept_tos_obo = true;
    params.configuration.merchant.simulate_accept_tos_obo = true;
  }
  return stripe.v2.core.accounts.create(params);
}

export function connectRouter() {
  const r = express.Router();
  const json = express.json();

  // situação do vendedor
  r.get('/connect/status', requireAuth, async (req, res) => {
    if (!stripe) return res.json({ configured: false });
    const id = connectedAccountOf(req.user.id);
    if (!id) return res.json({ configured: true, account: null, ready: false });
    try { cache.delete(id); const ready = await accountReady(id);
      if (ready) import('./orders.js').then(m => m.releasePendingFor(req.user.id)).catch(() => {}); // repassa o que estava esperando
      res.json({ configured: true, account: id, ready }); }
    catch (e) { res.status(502).json({ error: e.message }); }
  });

  // cria a conta conectada (uma por usuário) e devolve o link de onboarding (KYC) hospedado pelo Stripe
  r.post('/connect/onboard', requireAuth, json, async (req, res) => {
    if (!stripe) return res.status(503).json({ error: 'Pagamentos ainda não configurados.' });
    if (req.body?.acceptTerms !== true) return res.status(400).json({ error: 'É preciso aceitar os termos do Stripe.' });
    try {
      const u = store.user(req.user.id);
      const acc = accountField(u);
      if (!acc[MODE()]) { const a = await createAccount(u, req.ip); acc[MODE()] = a.id; store.save(); }
      const base = env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
      const link = await stripe.v2.core.accountLinks.create({
        account: acc[MODE()],
        use_case: {
          type: 'account_onboarding',
          account_onboarding: {
            configurations: ['merchant', 'customer'],
            refresh_url: `${base}/?vendedor=refazer`,
            return_url: `${base}/?vendedor=ok`,
          },
        },
      });
      res.json({ account: acc[MODE()], url: link.url });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });

  return r;
}
