// Links de pagamento: Stripe Checkout (Link, cartão e Pix quando habilitados) ou Mercado Pago.
import Stripe from 'stripe';

const env = process.env;
export const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: '2026-03-25.dahlia' }) : null;
// Configuração de métodos de pagamento (cartão + Pix…) criada no painel do Stripe. Opcional e por modo:
// STRIPE_PMC_TEST (chave sk_test_) e STRIPE_PMC_LIVE (chave sk_live_). Sem ela, o Stripe usa os métodos
// ativos por padrão na conta. Se o ID não existir nesta conta (outra conta ou outro modo), o pagamento abre
// mesmo assim, com os métodos padrão, e o aviso aparece no log.
const TEST_KEY = /^(sk|rk)_test_/.test(String(env.STRIPE_SECRET_KEY || ''));
let PMC = (TEST_KEY ? env.STRIPE_PMC_TEST : (env.STRIPE_PMC_LIVE || env.STRIPE_PAYMENT_METHOD_CONFIGURATION)) || null;

/** true quando o erro do Stripe é "configuração de métodos inexistente" */
export function isMissingPmc(e) {
  return !!e && (e.param === 'payment_method_configuration'
    || /No such payment_method_configuration/i.test(String(e.message || e.raw?.message || '')));
}

/** Cria a sessão com a configuração de métodos; se ela não existir na conta, repete sem ela. */
export async function createSessionWithPmc(create, params, options, pmc = PMC) {
  if (!pmc) return create(params, options);
  try {
    return await create({ ...params, payment_method_configuration: pmc }, options);
  } catch (e) {
    if (!isMissingPmc(e)) throw e;
    console.warn(`[pagamento] payment_method_configuration ${pmc} não existe nesta conta Stripe (${TEST_KEY ? 'teste' : 'produção'}); usando os métodos padrão. Corrija STRIPE_PMC_${TEST_KEY ? 'TEST' : 'LIVE'} no .env.`);
    if (pmc === PMC) PMC = null; // não tenta de novo até o próximo reinício
    return create(params, options);
  }
}

export const PACKAGES = {
  p1: { name: '100 créditos', credits: 100, amount: 1990 },
  p2: { name: '330 créditos (300 + 30 bônus)', credits: 330, amount: 4990 },
  p3: { name: '920 créditos (800 + 120 bônus)', credits: 920, amount: 11990 },
  a1: { name: 'Destaque no Brechó (7 dias)', ad: 'brecho_destaque', amount: 990 },
  a2: { name: 'Anúncio de profissional (30 dias)', ad: 'profissional', amount: 4990 },
  a3: { name: 'Evento patrocinado (15 dias)', ad: 'evento', amount: 2990 },
};

/** Cria um link de pagamento. item = {name, amount (centavos), metadata} */
export async function createPaymentLink({ userId, item, orderId, sellerAccount = null, applicationFee = 0 }) {
  const success = `${env.PUBLIC_URL}/pagamento/ok?ref=${orderId}`;
  const cancel = `${env.PUBLIC_URL}/pagamento/cancelado?ref=${orderId}`;
  const provider = env.PAYMENT_PROVIDER || 'stripe';

  if (provider === 'stripe') {
    if (!stripe) throw new Error('STRIPE_SECRET_KEY ausente');
    // Sem payment_method_types: o Stripe mostra os métodos ativos no painel (Link, cartão, Pix…).
    // Formulário embutido (Checkout Studio): o pagamento acontece dentro do APPET.
    const params = {
      ui_mode: 'form',
      mode: 'payment',
      line_items: [{ quantity: 1, price_data: { currency: 'brl', unit_amount: item.amount, product_data: { name: item.name } } }],
      billing_address_collection: 'auto',
      phone_number_collection: { enabled: false },
      automatic_tax: { enabled: false },
      submit_type: 'auto',
      integration_identifier: 'custom_embedded_web_0001',
      // Necessários ao APPET: para onde voltar e qual pedido creditar.
      return_url: `${env.PUBLIC_URL}/?pagamento=ok&ref=${orderId}`,
      client_reference_id: orderId,
      metadata: { userId, orderId, ...(item.metadata || {}) },
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60 * 23,
      // vendedor com conta conectada: cobrança direta na conta dele; a taxa do APPET vai para a plataforma
      ...(sellerAccount ? { payment_intent_data: { application_fee_amount: applicationFee } } : {}),
    };
    const create = (p, o) => stripe.checkout.sessions.create(p, o);
    // a configuração de métodos pertence à conta do APPET, não à do vendedor
    const session = sellerAccount
      ? await create(params, { stripeAccount: sellerAccount })
      : await createSessionWithPmc(create, params, undefined);
    return { provider, url: null, id: session.id, clientSecret: session.client_secret, stripeAccount: sellerAccount };
  }

  if (provider === 'mercadopago') {
    if (!env.MERCADOPAGO_ACCESS_TOKEN) throw new Error('MERCADOPAGO_ACCESS_TOKEN ausente');
    const r = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.MERCADOPAGO_ACCESS_TOKEN}` },
      body: JSON.stringify({
        items: [{ title: item.name, quantity: 1, unit_price: item.amount / 100, currency_id: 'BRL' }],
        external_reference: orderId,
        metadata: { userId, ...(item.metadata || {}) },
        back_urls: { success, failure: cancel, pending: success },
        auto_return: 'approved',
        notification_url: `${env.PUBLIC_URL}/api/pay/webhook/mercadopago`,
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(`Mercado Pago: ${r.status} ${JSON.stringify(d).slice(0, 200)}`);
    return { provider, url: d.init_point, id: d.id };
  }
  throw new Error(`PAYMENT_PROVIDER inválido: ${provider}`);
}

/** Consulta a sessão no Stripe (garante o crédito mesmo se o webhook atrasar ou não estiver configurado) */
export async function checkStripeSession(sessionId, stripeAccount = null) {
  if (!stripe || !sessionId) return { paid: false };
  const s = await stripe.checkout.sessions.retrieve(sessionId, {}, stripeAccount ? { stripeAccount } : undefined);
  return { paid: s.payment_status === 'paid' || s.payment_status === 'no_payment_required', status: s.status, paymentIntent: s.payment_intent || null };
}

/** Valida o webhook do Stripe e devolve {orderId, paid} */
export function parseStripeWebhook(rawBody, signature) {
  // aceita o webhook da plataforma e o de contas conectadas (cada um tem o próprio segredo)
  const secrets = [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(Boolean);
  if (!stripe || !secrets.length) throw new Error('Stripe não configurado');
  let ev, err;
  for (const sec of secrets) { try { ev = stripe.webhooks.constructEvent(rawBody, signature, sec); break; } catch (e) { err = e; } }
  if (!ev) throw err;
  if (ev.type === 'checkout.session.completed' && ev.data.object.payment_status === 'paid') {
    return { orderId: ev.data.object.client_reference_id, paid: true, paymentIntent: ev.data.object.payment_intent || null };
  }
  if (ev.type === 'checkout.session.async_payment_succeeded') { // ex.: Pix confirmado depois
    return { orderId: ev.data.object.client_reference_id, paid: true, paymentIntent: ev.data.object.payment_intent || null };
  }
  return { paid: false };
}

/** Mercado Pago: consulta o pagamento informado pela notificação */
export async function checkMercadoPago(paymentId) {
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    headers: { authorization: `Bearer ${env.MERCADOPAGO_ACCESS_TOKEN}` },
  });
  const d = await r.json();
  return { orderId: d.external_reference, paid: d.status === 'approved' };
}
