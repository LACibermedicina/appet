# Stripe — o que falta para cobrar de verdade

Este arquivo é a referência única dos passos pendentes da integração do Stripe Checkout (formulário embutido) no APPET.

## Values to Replace

A chamada já existia (Cenário A). Os valores `sample_only` usam valores reais do APPET, não placeholders:

**Files containing placeholders:**
- nenhum: [server/src/payments.js](server/src/payments.js) já usa valores reais

| Field | Current Value | What to Set |
|-------|--------------|-------------|
| mode | `payment` | Já correto: créditos, anúncios e Brechó são cobranças únicas. Use `subscription` só se criar planos recorrentes (aí inclua `payment_method_collection: 'always'`). |
| line_items | `price_data` em BRL, montado a partir de `PACKAGES` ou do preço do item do Brechó | Nada a trocar. Opcional: criar Produtos/Preços no [Dashboard](https://dashboard.stripe.com/prices) e usar `price: 'price_…'` no lugar de `price_data`. |

## Configured Parameters

Parâmetros definidos no Checkout Studio, já aplicados exatamente como configurados.

**Files containing these parameters:**
- [server/src/payments.js](server/src/payments.js)

| Parameter | Value |
|-----------|-------|
| ui_mode | `form` |
| billing_address_collection | `auto` |
| phone_number_collection | `{ enabled: false }` |
| automatic_tax | `{ enabled: false }` |
| submit_type | `auto` |
| integration_identifier | `custom_embedded_web_0001` |
| payment_method_collection | `always` (só entra se `mode` for `subscription`, por isso não aparece hoje) |

Parâmetros mantidos fora do Checkout Studio, porque o APPET depende deles:

| Parameter | Por quê |
|-----------|---------|
| `return_url` | Obrigatório no `ui_mode: form`. Substitui `success_url`/`cancel_url`, que esse modo não aceita. Volta para `/?pagamento=ok&ref=<pedido>`. |
| `client_reference_id`, `metadata` | Ligam o pagamento ao pedido e ao usuário, para creditar a pessoa certa. |
| `expires_at` | O pedido expira em 23 h. |

## Setup

1. **Chaves.** Acrescente ao segredo `APPET_ENV` no GitHub (Settings → Secrets and variables → Actions). Ele vira o `.env` da VPS a cada deploy.
   ```
   PAYMENT_PROVIDER=stripe
   STRIPE_SECRET_KEY=sk_test_...        # Dashboard → Developers → API keys
   STRIPE_PUBLISHABLE_KEY=pk_test_...   # mesma página
   STRIPE_WEBHOOK_SECRET=whsec_...      # passo 2
   ```
   O front-end não usa Vite: a chave publicável vem do servidor, na resposta de `/api/pay/link`. Não use prefixo `VITE_`.
2. **Webhook.** Em [Workbench → Webhooks](https://dashboard.stripe.com/workbench/webhooks), crie um endpoint `https://appet.m3d.pro/api/pay/webhook/stripe` com os eventos `checkout.session.completed` e `checkout.session.async_payment_succeeded`, e copie o `whsec_…`. Sem webhook ainda funciona, porque o app consulta a sessão no Stripe ao voltar. O webhook garante o crédito se a pessoa fechar o navegador.
3. **Métodos de pagamento.** Ative em [Settings → Payment methods](https://dashboard.stripe.com/settings/payment_methods) os métodos desejados (cartão, Link, Pix…). O formulário mostra os que estiverem ativos.
4. **Dependência.** `stripe` foi atualizado para `^21.0.1` (API `2026-03-25.dahlia`). O deploy roda `npm install` sozinho.
5. Rode de novo o deploy (push na `main` ou "Re-run jobs"). Em `/api/health`, o campo `"stripe": true` confirma as duas chaves.

## Arquivos alterados

- [server/src/payments.js](server/src/payments.js): Checkout Session com `ui_mode: form`, versão Dahlia e consulta da sessão.
- [server/src/server.js](server/src/server.js): `/api/pay/link` devolve `clientSecret` e a chave publicável; nova rota `GET /api/pay/order/:id`; `/api/health` informa `stripe`. No Brechó, preço e vendedor agora vêm do cadastro, nunca do navegador.
- [server/public/index.html](server/public/index.html): o checkout carrega `https://js.stripe.com/dahlia/stripe.js`, abre o formulário embutido e aplica o pagamento.
- [server/package.json](server/package.json): SDK do Stripe atualizado.

## Como funciona

1. A pessoa escolhe um pacote de créditos, um anúncio ou um item real do Brechó.
2. O app chama `POST /api/pay/link`. O servidor cria o pedido e a Checkout Session, e devolve o `client_secret`.
3. O formulário do Stripe abre dentro do APPET (`initCheckoutFormSdk` → `createForm` → `mount`).
4. A pessoa confirma o pagamento. O app consulta `/api/pay/order/:id` até o pedido sair de `pending` e aplica o resultado: soma os créditos, ativa o anúncio ou registra a compra no Brechó.
5. Se o banco pedir redirecionamento (3D Secure, Pix), o Stripe volta para `/?pagamento=ok&ref=…` e o app termina o processo ao abrir.
6. O webhook (ou a consulta da sessão) marca o pedido como pago no servidor e envia o recibo por e-mail.

Sem as chaves, tudo continua em **modo demonstração**: o checkout simulado de antes, sem cobrança. A Loja (catálogo de exemplo) e os itens de exemplo do Brechó também continuam simulados.

## Testes

Use chaves `sk_test_`/`pk_test_`:
- Aprovado: `4242 4242 4242 4242`, qualquer validade futura, qualquer CVC.
- Exige autenticação: `4000 0025 0000 3155`.
- Recusado: `4000 0000 0000 9995`.
- Webhook local: `stripe listen --forward-to localhost:3000/api/pay/webhook/stripe`.

## Próximos passos

- Trocar para chaves `sk_live_`/`pk_live_` quando for cobrar de verdade.
- Brechó: repassar o valor ao vendedor (hoje o pedido fica `paid_held`, retido até a entrega). Para pagar vendedores automaticamente, avaliar o Stripe Connect.
- Opcional: cadastrar os produtos no Dashboard e usar `price` IDs.
- Ainda falta guardar os créditos só no servidor: hoje o saldo exibido fica no perfil, e a carteira do servidor (`/api/wallet`) também é creditada.

## Vendedores recebem direto (Stripe Connect · Accounts v2)

Quem vende no Brechó pode ativar recebimentos. A venda vira uma **cobrança direta** na conta conectada do vendedor, e a taxa de proteção de 3% do APPET é transferida à plataforma (`payment_intent_data.application_fee_amount`). Enquanto o vendedor não ativa, segue o fluxo anterior: o APPET recebe e retém até a entrega.

**Arquivos:** [server/src/connect.js](server/src/connect.js) (conta e onboarding), [server/src/payments.js](server/src/payments.js) e [server/src/server.js](server/src/server.js) (cobrança na conta do vendedor), [server/public/index.html](server/public/index.html) (cartão "Receba direto na sua conta" em Brechó → Vender).

| Etapa | Implementação |
|-------|---------------|
| Criar conta | `POST /v2/core/accounts`: `dashboard: full`, `identity.country: br`, `configuration.merchant.capabilities.card_payments.requested`, `configuration.customer.capabilities.automatic_indirect_tax.requested`, `defaults.responsibilities.{fees_collector,losses_collector}: stripe`, aceite dos termos (data + IP, após o vendedor marcar a caixa), `contact_email`, `display_name`, `include`. Uma conta por usuário, salva em `users[id].stripeAccountId`. |
| Onboarding (KYC) | `POST /v2/core/account_links`, `use_case.type: account_onboarding`, volta para `/?vendedor=ok` (ou `/?vendedor=refazer` se o link expirar). |
| Cobrar | Checkout Session criada com o cabeçalho `Stripe-Account` = conta do vendedor, `application_fee_amount` = 3% do item. No navegador, `Stripe(pk, {stripeAccount})`. |
| Confirmar | Webhook `checkout.session.completed` de contas conectadas, ou consulta da sessão na conta do vendedor. |

**Diferenças em relação ao blueprint (de propósito):**
- `simulate_accept_tos_obo` e o telefone `0000000000` só são enviados com chave `sk_test_`. Em produção, os dados vêm do onboarding.
- `refresh_url`/`return_url` apontam para o APPET, não para o Workbench.
- O pagamento usa o formulário embutido (`ui_mode: form` + `return_url`) em vez de `success_url` hospedado, igual ao resto do app.
- `allowed_payment_method_types: [card]` não foi enviado: o parâmetro chegou na versão `2026-09-30.endive`, e o SDK usa `2026-03-25.dahlia`. Os métodos aceitos seguem as configurações de pagamento da conta (cartão, Pix…). Para só cartão, ative apenas cartão no painel.

**Para ativar:**
1. Em [Connect → configurações](https://dashboard.stripe.com/settings/connect), conclua o perfil da plataforma (Brasil) e ative contas com Dashboard completo.
2. Crie um **segundo webhook**, escutando eventos de **contas conectadas**, na mesma URL `https://appet.m3d.pro/api/pay/webhook/stripe`, com `checkout.session.completed` e `checkout.session.async_payment_succeeded`. Coloque o segredo em `APPET_ENV` como `STRIPE_CONNECT_WEBHOOK_SECRET=whsec_...`.
3. Teste em modo de teste: Brechó → Vender → Ativar recebimentos → conclua o onboarding → compre o item com outra conta usando o cartão `4000 0000 0000 0077` (o saldo cai disponível na hora).

**Pendências:**
- Reembolsos e disputas do Brechó (a mediação por IA) em vendas diretas precisam de `refunds.create` na conta do vendedor (com `refund_application_fee` se for o caso). Hoje a mediação só registra a decisão.
- Profissionais e petsitters podem usar o mesmo recebimento direto: basta cobrar o serviço com a conta conectada do prestador.

## Recursos

- https://support.stripe.com
- https://docs.stripe.com/mcp
- https://docs.stripe.com/checkout/form/quickstart
