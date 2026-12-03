---
name: project-paridade-uber-99
description: Alvo do dono de 03/12/2026 (paridade com Uber/99, aprimorada, sem plágio) — mapa em docs/paridade-uber-99.md, lacunas A6/A9 sem fatia, diferenciais e regras anti-plágio
metadata:
  type: project
---
Dono definiu em 03/12/2026: funcionalidade praticamente equivalente a Uber e 99, aprimorada, sem plágio. Mapa em
docs/paridade-uber-99.md (fronteira do plágio, tabela passageiro/motorista/painel, grupos a/b/c, encaixe no plano mestre).

- Duas lacunas do grupo (a) **sem fatia no plano**: A6 mapa real nas telas de produção (@rnmapbox só nas telas dev; comentário
  "C-12" no PinPicker não é o C12 do plano M5) e A9 contato na corrida ("contato mascarado" no MVP do plano-sistema, sem fatia).
  Propus: fatias novas no M5, mapa antes do C14; contato como chat de texto pelo WebSocket existente, ligação mascarada no (b).
- Home do motorista tem valor fixo "R$ 247,90" e "São Paulo - SP" (apps/driver/app/(app)/index.tsx) — tirar antes do C14.
- Diferenciais (c): taxa por desempenho explicada por corrida; atendimento humano de Natal com id da corrida; PIN sem exceção
  imposto pelo servidor; motorista favorito. Nenhum cita concorrente.
- Anti-plágio: nomes sem U-/Uber/99 nem forma "Vuum+palavra inglesa"; print de concorrente nunca em ficha/briefing; amarelo só
  destaque; material público sem citar Uber/99 até o advogado (J1–J6 no doc).

**Why:** o Atlas ordena o plano a partir deste mapa; as lacunas sem dono são onde o lançamento pode furar.
**How to apply:** ao revisar fatias de M5–M7, conferir se A6 e A9 ganharam fatia. Pesquisa web: 99app.com dá 429 e páginas da
Uber 406; fichas do Google Play (com.ubercab, com.ubercab.driver, com.taxis99, com.app99.driver) e /ride/safety/ da Uber abrem
por node fetch. Ver [[feedback-pesquisa-web-sem-ferramenta]], [[project-plano-mestre]].
