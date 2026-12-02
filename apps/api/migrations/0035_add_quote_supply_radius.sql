-- Fatia C5b, correção pós-auditoria (Órion, 01/12/2026 — `docs/privado/revisao-seguranca-m5-c5b-estimate-supply.md`,
-- pergunta 2): `estimate-supply.ts` usava `max_radius_km` (10 km, o raio que o despacho real só alcança no PIOR
-- caso, depois de 180 s procurando sem sucesso) para decidir `availability` na COTAÇÃO — imediata, gratuita e
-- repetível, para um raio bem maior que o que a experiência real de pedir corrida jamais revelaria tão rápido.
-- Combinado com a célula fixa do cache (`roundNear`, ~1,1 km), um raio grande e constante facilita trilateração.
--
-- `supply_radius_km` é um botão PRÓPRIO (dado do operador, mesmo espírito do resto de `dispatch_settings`), com o
-- valor seguro por padrão: igual ao `initial_radius_km` semeado (3 km, não o máximo de 10 km) — o raio que o
-- despacho real usa nos PRIMEIROS segundos de busca, não no pior caso. O operador pode afinar sem deploy; o
-- CHECK impede subir acima de `max_radius_km` (nunca expor na cotação um alcance maior do que o despacho de
-- verdade algum dia usaria).
--
-- Zero downtime: só `ADD COLUMN ... DEFAULT`, sem reescrever a tabela nem travar leitura. A linha semeada de
-- Natal (0027) ganha o valor pelo DEFAULT, sem UPDATE explícito.
--
-- Reversão: docs/sql/rollback/0035_down.sql.

ALTER TABLE dispatch_settings
    ADD COLUMN IF NOT EXISTS supply_radius_km NUMERIC(5,2) NOT NULL DEFAULT 3;

ALTER TABLE dispatch_settings
    ADD CONSTRAINT dispatch_settings_supply_radius_range CHECK (supply_radius_km > 0 AND supply_radius_km <= max_radius_km);

COMMENT ON COLUMN dispatch_settings.supply_radius_km IS
    'C5b pós-auditoria: raio usado só pela COTAÇÃO (estimate-supply.ts) para classificar availability — padrão igual a initial_radius_km, nunca maior que max_radius_km.';
