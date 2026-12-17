// Testa a abertura do pagamento quando a configuração de métodos (pmc_) não existe na conta Stripe.
import assert from 'node:assert/strict';
import { createSessionWithPmc, isMissingPmc } from '../src/payments.js';

const erroStripe = Object.assign(new Error('No such payment_method_configuration: pmc_inexistente'), { type: 'StripeInvalidRequestError', code: 'resource_missing', param: 'payment_method_configuration' });
const chamadas = [];
const create = async (p) => { chamadas.push(p); if (p.payment_method_configuration) throw erroStripe; return { id: 'cs_ok', client_secret: 'x' }; };

const s = await createSessionWithPmc(create, { mode: 'payment' }, undefined, 'pmc_inexistente');
assert.equal(s.id, 'cs_ok');
assert.equal(chamadas.length, 2, 'repete sem a configuração');
assert.equal(chamadas[1].payment_method_configuration, undefined);

const outroErro = Object.assign(new Error('Your card was declined'), { param: 'card' });
await assert.rejects(createSessionWithPmc(async () => { throw outroErro; }, {}, undefined, 'pmc_x'), /declined/, 'outros erros continuam aparecendo');

const semPmc = []; await createSessionWithPmc(async (p) => { semPmc.push(p); return {}; }, { a: 1 }, undefined, null);
assert.equal(semPmc.length, 1); assert.equal(semPmc[0].payment_method_configuration, undefined);
assert.ok(isMissingPmc(erroStripe)); assert.ok(!isMissingPmc(outroErro));
console.log('✓ pagamento abre mesmo com pmc_ inexistente; outros erros do Stripe continuam visíveis');
