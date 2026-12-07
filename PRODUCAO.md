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

## Pendências — para você

1. **Preencher a identificação da empresa** nas duas páginas legais. Os campos estão marcados em amarelo: razão social, CNPJ, endereço, e-mail de contato, Encarregado (DPO), cidade do foro e provedor da VPS.
2. **Revisão por advogado.** Os textos foram escritos com base no CDC, na LGPD, no Marco Civil e na Lei 9.605/98, mas não substituem um profissional. Pelo CDC, nenhum aviso afasta totalmente a responsabilidade perante o consumidor.
3. **Chaves de produção do Stripe:**
   - trocar `sk_test_`/`pk_test_` por `sk_live_`/`pk_live_`;
   - criar os dois webhooks no modo produção;
   - definir `STRIPE_PMC_LIVE`;
   - trocar todas as chaves que passaram por conversas.
4. **E-mail (SMTP)** desligado: recibos e avisos não são enviados.
5. **Vídeo (Agora)** desligado: lives e videoconsulta não funcionam.
6. **IA:** só o provedor gratuito está ativo. Para respostas melhores, coloque as chaves da Claude, OpenAI ou Gemini.
7. **support.m3d.pro:** o domínio ainda não existe no DNS.

## Pendências — técnicas (posso fazer)

8. **Backup automático** do banco (`server/data.json`) e das fotos (`server/uploads/`). Hoje não há cópia: se a VPS falhar, tudo se perde.
9. **Guardar os registros de acesso por 6 meses** (Marco Civil, art. 15). O padrão do nginx apaga antes disso.
10. **Botão "Denunciar"** em posts, lives e cadastros, com fila de moderação.
11. **Reembolso pelo Stripe** quando a mediação do Brechó decide a favor do comprador.
12. **Repasse ao vendedor** que não ativou o recebimento direto, depois de confirmada a entrega.
13. **Verificação de e-mail** no cadastro e **recuperação de senha** (dependem do item 4).
14. **Banco de dados:** migrar de arquivo JSON para Postgres quando houver muitos usuários.
