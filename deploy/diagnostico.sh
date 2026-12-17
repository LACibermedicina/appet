#!/usr/bin/env bash
# Testa de verdade cada serviço configurado no .env (rodar na VPS):  bash /opt/appet/deploy/diagnostico.sh
cd /opt/appet/server || exit 1
set -a; . ./.env; set +a
# credenciais comuns (m3d-env) prevalecem, como no serviço
if [ -r /etc/m3d/comum.env ]; then while IFS= read -r l; do [[ $l =~ ^[A-Z_][A-Z0-9_]*=.+ ]] && export "$l"; done < /etc/m3d/comum.env; fi
echo "── IA (cada provedor separadamente)"
for p in gemini openai claude pollinations pollinations_free; do
  r=$(AI_ORDER=$p AI_TIMEOUT_MS=25000 timeout 40 node --input-type=module -e "
    const { askAI } = await import('./src/ai.js');
    try { const x = await askAI({ messages: [{ role: 'user', content: 'Responda só: ok' }] }); console.log('✓ responde: ' + x.text.trim().slice(0, 40)); }
    catch (e) { console.log('✗ ' + (e.details || [e.message]).join(' | ').slice(0, 220)); }" 2>&1 | tail -1)
  printf '  %-18s %s\n' "$p" "$r"
done
echo "── E-mail (SMTP)"
timeout 30 node --input-type=module -e "
  const { mailer } = await import('./src/mail.js');
  if (!mailer) { console.log('  · não configurado'); process.exit(0); }
  try { await mailer.verify(); console.log('  ✓ login no SMTP ok'); } catch (e) { console.log('  ✗ ' + e.message.slice(0, 200)); }" 2>&1 | tail -1
echo "── Stripe"
timeout 30 node --input-type=module -e "
  const { stripe } = await import('./src/payments.js');
  if (!stripe) { console.log('  · não configurado'); process.exit(0); }
  try { const b = await stripe.balance.retrieve(); console.log('  ✓ chave ok (' + (b.livemode ? 'produção' : 'teste') + ')'); } catch (e) { console.log('  ✗ ' + e.message.slice(0, 200)); }" 2>&1 | tail -1
echo "── Vídeo (Agora)"
[ -n "$AGORA_APP_ID" ] && [ -n "$AGORA_APP_CERTIFICATE" ] && echo "  ✓ chaves presentes (o teste real é abrir uma live)" || echo "  · não configurado"
echo "── Administradores: ${ADMIN_EMAILS:-${ADMIN_EMAIL:-nenhum}}"
