// Sonda nova (Lyra, 01/12/2026): "conteúdo nomeado atrás do rodapé fixo, em repouso".
//
// Por quê: a sonda de geometria (`geometria.mjs`, G-12 `sobreposicoes`) só compara IRMÃOS
// tocáveis do MESMO pai — nunca pegaria este defeito, porque o `FooterActions` (`footer` do
// `AppShell`) e o conteúdo que ele cobre (ex.: um cartão de valor dentro do `ScrollView`) nem
// são irmãos na árvore, nem o cartão é "tocável" (não tem role=button/link). Essa lacuna
// deixou passar DUAS vezes o mesmo defeito na M06 (`oferta.tsx`, 01/12/2026): primeiro um bairro
// longo empurrando o bloco de cartões, depois o PRÓPRIO rodapé crescendo (alerta de erro de rede
// dentro do `FooterActions`) — o 2º caso prova que não é "um bug", é uma PROPRIEDADE da tela que
// pode quebrar por mais de um lado.
//
// O que a sonda faz: acha todo elemento `[data-testid$="-footer"]` (convenção já usada em todo o
// app para `FooterActions` — `apps/driver` e `apps/passenger`, grep confirma dezenas de telas) e,
// para cada um, varre todo elemento NOMEADO (`[data-testid]`, fora do próprio rodapé e de dentro
// dele) cujo retângulo termina ABAIXO do topo do rodapé — ou seja, img, sem rolar NENHUM pixel,
// parte do conteúdo já nasce escondida atrás do rodapé. Mede com `getBoundingClientRect()`, no
// estado de REPOUSO da página (sem `scrollBy`), a mesma régua usada para achar e provar a
// correção da M06.
//
// ⚠️ DOIS LIMITES CONHECIDOS — leia antes de ligar esta sonda em outra tela (achados da Íris ao
// validar a própria sonda, 01/12/2026; a mutação da Lyra provou só o caso que foi testado):
//
//  1. FALSO-NEGATIVO por seletor. `[data-testid$="-footer"]` NÃO casa a barra de abas
//     (`testID="driver-tab-bar"`). Nas três telas do motorista com aba (início, histórico, perfil)
//     a sonda acha ZERO rodapés e passa SEMPRE, em silêncio, mesmo com sobreposição real. Antes de
//     usar lá, pegar também a barra de abas — ou, melhor, deixar de procurar por sufixo de nome e
//     olhar o `footer` que foi passado ao `AppShell`.
//  2. FALSO-POSITIVO por heurística. A sonda não distingue "está abaixo da dobra porque a lista
//     ROLA de propósito" de "está preso atrás do fixo". Numa página sintética com 20 itens de
//     lista, legítima, ela acusou 12 achados. Hoje é inofensivo (só a M06 declara `estadosDev` e
//     ela não tem lista), mas vira enxurrada de ruído em qualquer tela de histórico. Uma saída:
//     só contar elemento cujo TOPO já esteja dentro da viewport.
//
// Enquanto esses dois não forem resolvidos, esta sonda vale para a M06 e para telas parecidas —
// não é rede de segurança geral ainda.
//
// `testIDsIgnorados` (regex): decorativo que JÁ FICA atrás do rodapé por design conhecido, sem
// ninguém ter pedido correção (ex.: `MockBadge`, selo "oferta de demonstração" — baixo risco,
// informativo, não crítico para a decisão do usuário). Mantém a sonda ÚTIL (sem ruído de algo já
// aceito) sem escondê-la: quem quiser auditar isso de propósito, roda a sonda de geometria pelo
// recorte visual mesmo.
const TESTIDS_IGNORADOS = /(^|-)(mock-badge|badge)$/;

export async function sondaConteudoAtrasDeRodapeFixo(page) {
  return page.evaluate(
    ({ ignorarRegexFonte }) => {
      const ignorar = new RegExp(ignorarRegexFonte);

      function visivel(el) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const cs = getComputedStyle(el);
        return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) !== 0;
      }

      const rodapes = Array.from(document.querySelectorAll('[data-testid$="-footer"]')).filter(visivel);
      const achados = [];

      for (const rodape of rodapes) {
        const rodapeTestId = rodape.getAttribute('data-testid');
        const rodapeRect = rodape.getBoundingClientRect();

        const candidatos = Array.from(document.querySelectorAll('[data-testid]')).filter((el) => {
          if (el === rodape) return false;
          if (rodape.contains(el)) return false; // conteúdo DO PRÓPRIO rodapé não conta
          // Qualquer ANCESTRAL do rodapé (ex.: o `testID` da tela inteira, que embrulha
          // rolagem+rodapé) sempre "termina depois" do topo do rodapé por definição — não é
          // conteúdo escondido, é só o contêiner de fora. Achado real rodando a sonda pela
          // 1ª vez: sem este filtro, TODA tela acusava o próprio `testID` da raiz.
          if (el.contains(rodape)) return false;
          const testId = el.getAttribute('data-testid') ?? '';
          if (ignorar.test(testId)) return false;
          return visivel(el);
        });

        for (const el of candidatos) {
          const r = el.getBoundingClientRect();
          const overlapPx = r.bottom - rodapeRect.top;
          if (overlapPx > 1) {
            achados.push({
              testID: el.getAttribute('data-testid'),
              rodapeTestID: rodapeTestId,
              overlapPx: Math.round(overlapPx),
              rect: { top: Math.round(r.top), bottom: Math.round(r.bottom) },
              rodapeTop: Math.round(rodapeRect.top),
            });
          }
        }
      }

      return { achados };
    },
    { ignorarRegexFonte: TESTIDS_IGNORADOS.source },
  );
}
