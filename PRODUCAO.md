# APPET em produção: estado e pendências

Atualizado em 07/12/2026.

## O que já está pronto para produção

- **Sem dados fictícios na versão online.** Profissionais, anfitriões, eventos, Brechó, PetMatch, adoção, Tutor Anjo, petsitters, ranking, stories, reels e o canal do InterAKão só mostram usuários reais. Sem cadastros, aparece um convite para ser o primeiro. Os exemplos continuam apenas na prévia offline.
- **Loja:** aparece como "em breve" até existir um catálogo real. A videoconsulta fictícia ("Dra. Ana Ribeiro") foi trocada por "Encontrar veterinário".
- **Créditos:** o saldo vale o que está no servidor; gastar créditos passa pelo servidor. A conta nova começa com 0 créditos; um bônus de boas-vindas só existe se `WELCOME_CREDITS` estiver definido.
- **Pagamentos:** Stripe ativo (cartão e Pix), com recebimento direto para vendedores do Brechó (Connect). Itens sem cobrança real não podem ser comprados.
- **Termos e privacidade:**
  - páginas [Termos de Uso](server/public/termos.html) e [Política de Privacidade](server/public/privacidade.html);
  - aceite obrigatório ao criar conta (com 18+), registrado com versão e data;
  - contas antigas precisam aceitar no próximo acesso;
  - avisos curtos em cada área (saúde, IA, intermediação, adoção, etc.);
  - aviso de cookies essenciais na primeira visita.
- **LGPD — direitos do titular (🐾 APPET → Privacidade e meus dados):**
  - baixar meus dados (JSON);
  - excluir conta, com confirmação por senha: apaga conta, pet, publicações, fotos, cadastros, círculos e reações; pagamentos ficam anonimizados pelo prazo legal;
  - apagar o histórico de humor;
  - esquecer a localização;
  - limpar os dados do aparelho.

## Feito nesta rodada (08/12/2026)

- **Backup diário** às 03:30 do banco, das fotos e da configuração em `/opt/appet/backups` (só root): 14 cópias diárias + 1 por mês durante 6 meses. Para restaurar: `appet-restaurar` (pede confirmação e faz uma cópia do estado atual antes).
- **Backup externo criptografado** (AES-256) pelo GitHub Actions todo dia às 04:15, guardado por 30 dias. Liga quando o segredo `BACKUP_PASSWORD` existir; o `deploy/configurar.sh` cria esse segredo.
- **Registros de acesso** guardados por 190 dias (Marco Civil, art. 15).
- **Denúncias** em posts, reels, lives e cadastros:
  - denúncia de maus-tratos esconde o conteúdo na hora; 3 denúncias de pessoas diferentes também escondem;
  - a janela **Moderação** (menu 🐾, só para `ADMIN_EMAILS`) permite remover o conteúdo, mantê-lo ou suspender o autor.
- **Brechó:**
  - "Recebi o item" libera o valor ao vendedor (transferência Stripe); sem confirmação nem disputa, a liberação é automática em 10 dias;
  - "Tive um problema" abre uma disputa: o valor fica retido e as partes conversam;
  - a equipe decide: reembolso total, reembolso de 50% (feitos pelo Stripe) ou liberar o valor ao vendedor;
  - vendedor sem recebimentos ativos recebe automaticamente quando ativar.
- **Conta:** "Esqueci minha senha" (link válido por 1 h, encerra as outras sessões), confirmação de e-mail e bloqueio de contas suspensas. Precisam do SMTP para enviar os e-mails.
- **Dados da empresa** nas páginas legais: M3D.pro, São Paulo/SP, contato@m3d.pro.
- **Assistente de chaves** `deploy/configurar.sh`: e-mail, vídeo, IA, administradores, Stripe produção e senha do backup.

## Pendências — para você

1. **CNPJ e endereço completo** da M3D.pro: as páginas legais dizem que são informados por e-mail sob pedido; acrescente-os quando quiser (o site m3d.pro não os publica). Revisão por advogado.
2. **Rodar na VPS** `bash /opt/appet/deploy/configurar.sh` para ligar e-mail, vídeo, IA e o backup externo e definir os administradores.
3. **Stripe em produção:** quando for cobrar de verdade, use o mesmo assistente (chaves `live`, webhooks de produção e `pmc_` live). Antes, troque todas as chaves que já passaram por conversas.
4. **support.m3d.pro:** criar o registro DNS.

## Decisões técnicas

- **Banco de dados:** continua em arquivo JSON, com gravação atômica e backup diário. Serve bem até alguns milhares de usuários. A migração para Postgres fica para quando o volume pedir.

## Credenciais comuns a todos os apps (m3d-env)
IA, e-mail, Agora, Stripe e Mercado Pago podem ficar num arquivo só, `/etc/m3d/comum.env`, que vale para o APPET,
o CliniGraph e os próximos apps da VPS e prevalece sobre o `server/.env`. Para começar, na VPS:
`m3d-env importar /opt/appet/server/.env && m3d-env aplicar`. Detalhes em [`ENV-COMUM.md`](ENV-COMUM.md).
