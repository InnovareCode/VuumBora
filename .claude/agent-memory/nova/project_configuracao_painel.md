---
name: project-configuracao-painel
description: Configuração editável pelo painel + gateway no padrão Moda Shop (03/12/2026) — fronteira Q1-Q3, tabelas tipadas 0039-0044, GRANT por coluna, fail-closed FC1-FC16, F0-F6
metadata:
  type: project
---
Desenho entregue em docs/arquitetura-configuracao-painel.md (03/12/2026), a pedido do dono ("toda a configuração editável pelo painel; gateway como no Moda Shop").

Decisões:
- Fronteira por 3 perguntas: Q1 precisa antes do banco → env; Q2 protege o painel / cifra / assina (pepper, JWT, QUOTE_SIGNING_SECRET, chave de cifra, CORS, TTL de sessão admin) → env; Q3 flag de homologação → env forçada off em prod. Resto → painel. "O painel não configura a própria defesa."
- Tabelas tipadas por domínio (não chave-valor). API ganha UPDATE **por coluna** em dispatch_settings e ride_categories (muda conscientemente a 0027); linhas singleton semeadas pela migração ⇒ papel sem INSERT.
- Gateway: payment_gateway_configs (PK = provider, pares prod/test cifrados, environment seletor) + payment_settings (pix_provider/card_provider, 'NONE'). SEM env de pagamento nem seed — VuumBora nunca cobrou. Mapbox e S3 usam seed único do env (UPDATE ... WHERE seeded_from_env_at IS NULL).
- Cifra: mesma ADMIN_TOTP_ENCRYPTION_KEY, AAD por slot. SANDBOX em instância de produção ⇒ 503 (não cobra de mentira). Webhook/estorno usam ambiente CARIMBADO no pagamento.
- Invalidação: pg_notify('settings_changed') + TTL 30 s (API e worker já têm LISTEN).
- F0-F4 não dependem de P1 (adaptador FAKE); só F5 (adaptador real + driver_payment_accounts) depende.

**Why:** dono quer operar sem deploy, mas a 0017 existe para SQL da API não escalar — por isso GRANT por coluna e segredos de assinatura fora do banco.
**How to apply:** não reabrir a fronteira sem motivo novo; SMTP (fallback por envio) é dívida D2, não modelo. Ver [[project-gateway-d03]], [[project-plano-mestre]].
