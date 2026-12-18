#!/usr/bin/env bash
# Assistente de chaves do APPET (rodar NA VPS, como root):   bash /opt/appet/deploy/configurar.sh
# Pergunta só o que você quiser configurar (Enter pula). Credenciais compartilháveis (IA, e-mail, Agora, Stripe…) vão para
# /etc/m3d/comum.env e valem para todos os apps (ENV-COMUM.md); o resto vai para /opt/appet/server/.env, sem apagar nada,
# reinicia o app, confere e copia a configuração para o segredo APPET_ENV do GitHub.
set -e
ENVF=/opt/appet/server/.env
[ -f "$ENVF" ] || { echo "❌ Não achei $ENVF. Rode na VPS do APPET."; exit 1; }
cp "$ENVF" "$ENVF.bak.$(date +%s)"
setkey(){ grep -v "^$1=" "$ENVF" > "$ENVF.tmp" || true; echo "$1=$2" >> "$ENVF.tmp"; mv "$ENVF.tmp" "$ENVF"; }
# credenciais compartilháveis vão para /etc/m3d/comum.env (m3d-env); o resto, para o server/.env do APPET
comum(){ [ -x /usr/local/bin/m3d-env ] && /usr/local/bin/m3d-env chaves | grep -qx "$1"; }
cur(){ local v=""; if comum "$1"; then v=$(grep -E "^$1=" /etc/m3d/comum.env 2>/dev/null | cut -d= -f2- | tail -1); fi; [ -n "$v" ] || v=$(grep -E "^$1=" "$ENVF" | cut -d= -f2- | head -1); echo "$v"; }
ask(){ # ask VAR "pergunta" [prefixo-esperado] [secreto]
  local v atual; atual=$(cur "$1"); local dica=""; [ -n "$atual" ] && dica=" [já configurado — Enter mantém]"
  if [ "$4" = s ]; then read -r -s -p "  $2$dica: " v < /dev/tty; echo; else read -r -p "  $2$dica: " v < /dev/tty; fi
  [ -z "$v" ] && return 0
  if [ -n "$3" ] && [[ "$v" != $3* ]]; then echo "    ⚠️  esperado começar com $3 — ignorado"; return 0; fi
  if comum "$1"; then /usr/local/bin/m3d-env definir "$1" "$v" >/dev/null; COMUM_MUDOU=1; echo "    ✓ $1 gravado nas credenciais COMUNS (vale para todos os apps)"
  else setkey "$1" "$v"; echo "    ✓ $1 gravado no .env do APPET"; fi
}
COMUM_MUDOU=0
secao(){ echo; echo "── $1"; }

secao "E-MAIL (recibos, recuperação de senha). Hostinger: smtp.hostinger.com, porta 465"
ask SMTP_HOST "Servidor SMTP (ex.: smtp.hostinger.com)"
ask SMTP_PORT "Porta (465)"
ask SMTP_USER "Usuário/e-mail (ex.: contato@m3d.pro)"
ask SMTP_PASS "Senha do e-mail" "" s
ask MAIL_FROM "Remetente (ex.: APPET <contato@m3d.pro>)"

secao "VÍDEO — lives e videoconsulta (console.agora.io → projeto → App ID e Primary Certificate)"
ask AGORA_APP_ID "Agora App ID"
ask AGORA_APP_CERTIFICATE "Agora App Certificate" "" s

secao "INTELIGÊNCIA ARTIFICIAL (qualquer uma; a primeira que funcionar é usada)"
ask ANTHROPIC_API_KEY "Chave da Claude (sk-ant-…)" "sk-ant-" s
ask OPENAI_API_KEY "Chave da OpenAI (sk-…)" "sk-" s
ask GEMINI_API_KEY "Chave do Google Gemini (AIza…)" "AIza" s

secao "EQUIPE — e-mails de administradores (moderação e disputas), separados por vírgula"
ask ADMIN_EMAILS "Administradores (ex.: contato@m3d.pro)"

secao "STRIPE PRODUÇÃO (deixe em branco enquanto estiver testando)"
ask STRIPE_SECRET_KEY "Chave secreta ou restrita (sk_live_… ou rk_live_…)" "" s
ask STRIPE_PUBLISHABLE_KEY "Chave publicável (pk_live_…)" "pk_live_"
ask STRIPE_WEBHOOK_SECRET "Webhook da plataforma — produção (whsec_…)" "whsec_" s
ask STRIPE_CONNECT_WEBHOOK_SECRET "Webhook de contas conectadas — produção (whsec_…)" "whsec_" s
ask STRIPE_PMC_TEST "Configuração de métodos — teste (pmc_…, opcional)" "pmc_"
ask STRIPE_PMC_LIVE "Configuração de métodos — produção (pmc_…, opcional)" "pmc_"

chmod 600 "$ENVF"
echo; echo "── Reiniciando o APPET…"
if [ "$COMUM_MUDOU" = 1 ]; then echo "   (credenciais comuns mudaram: reiniciando todos os apps que as usam)"; /usr/local/bin/m3d-env aplicar; else systemctl restart appet; fi
PORTA=$(cur PORT); PORTA=${PORTA:-3100}
for i in $(seq 1 30); do curl -fsS "http://127.0.0.1:$PORTA/api/health" >/dev/null 2>&1 && break; sleep 2; done
H=$(curl -s "http://127.0.0.1:$PORTA/api/health"); echo "   $H"
echo "$H" | grep -q '"mail":true'  && echo "   ✓ e-mail ativo"  || echo "   · e-mail desligado"
echo "$H" | grep -q '"video":true' && echo "   ✓ vídeo ativo"   || echo "   · vídeo desligado"
echo "$H" | grep -q '"stripe":true' && echo "   ✓ Stripe ativo"  || echo "   · Stripe desligado"

secao "BACKUP EXTERNO (cópia criptografada fora da VPS, pelo GitHub)"
if command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  read -r -s -p "  Crie uma senha forte para os backups (Enter pula; GUARDE-A: sem ela não dá para abrir): " BP < /dev/tty; echo
  if [ -n "$BP" ]; then printf '%s' "$BP" | gh secret set BACKUP_PASSWORD -R LACibermedicina/appet && echo "    ✓ BACKUP_PASSWORD gravado no GitHub"; fi
  gh secret set APPET_ENV -R LACibermedicina/appet < "$ENVF" && echo "  ✓ Configuração copiada para o GitHub (APPET_ENV)"
else
  echo "  GitHub CLI não está logado: rode  gh auth login  e depois este script de novo."
fi
echo; echo "Pronto."
