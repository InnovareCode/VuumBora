---
name: bug_home_por_papel_antes_da_sessao
description: Redirecionar `/` para a "home do papel" antes de a sessão carregar manda todo mundo para a área sem restrição — `<Navigate>` tem de esperar o status sair de 'checking'.
metadata:
  type: project
---

Achado medindo a D7 (27/11/2026, apps/admin): `<Route path="/" element={<Navigate to={homePathForRole(admin?.role)} />}>`
roda no primeiro render, com `admin === null` (status `checking`), e o papel nulo só enxerga a
"Segurança" — o revisor caía em `/security` em vez da fila. O `/login` não tinha o problema porque só
redireciona quando já está `signedIn`.

**Correção:** `status === 'checking' ? <LoadingState/> : <Navigate to={homePath} />` (`App.tsx`).
**Como não cair de novo:** qualquer destino que dependa de dado da sessão (papel, preferência) só pode
ser calculado depois do `/me`. Provar com `page.goto('/')` + `waitForURL` do destino esperado para
cada papel — foi o roteiro que pegou, a leitura do código não.
