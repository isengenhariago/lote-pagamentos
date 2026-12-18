# Medição do Cinza – IS Engenharia · Handoff para Claude Code

> Versão atual: **Rev09 (04/12/2026)** · arquivo `medicao-cinza.html`
> Repositório: `isengenhariago/lote-pagamentos` (GitHub Pages, branch `main`, raiz)
> URL: https://isengenhariago.github.io/lote-pagamentos/medicao-cinza.html
> Responsável: Iago Felipe Tomaz Serbeto (RT) · Eng. Civil · CREA 1017361932D-GO

---

## 1. O que é

App web de página única para medir a **empreita de mão de obra do cinza** (estrutura, alvenaria, laje, reboco, cobertura, instalações embutidas, contrapiso e calçadas) das obras MCMV da IS Engenharia. Para cada obra, o app:

- calcula o **valor do contrato**: área construída de cada casa (quadro de áreas do projeto aprovado) × R$/m² do empreiteiro, mais os serviços extras da obra;
- converte a **vistoria** (% executado por item e por casa) em **valor executado** ponderado por pesos;
- compara **pago acumulado + medição da semana** com o **executado** e emite um alerta em três cores;
- gera a **medição semanal** (equipe × diárias) como imagem e texto para o WhatsApp;
- importa os pagamentos já feitos a partir do **Excel do Mais Controle**;
- mostra o **Resumo** por etapa (tela para apresentar ao empreiteiro, com impressão em PDF) e o **prazo do cinza** com dias de atraso.

Usuários: Iago e Emily (admin geral), Igor Gomes Rosa e Fernando Nogueira (engenheiros). Os quatro podem cadastrar obras e alterar parâmetros.

---

## 2. Arquitetura

- **Um único arquivo HTML** (`medicao-cinza.html`), sem build. CSS e JS ficam inline e o JS é vanilla, com render por template string em `#app`.
- **Firebase (compat 10.12.2)** carregado pelo gstatic:
  - Auth: login Google por popup.
  - Firestore: realtime via `onSnapshot`.
- **SheetJS 0.18.5** via cdnjs, usado só na importação do Mais Controle.
- Fontes: Barlow / Barlow Condensed (Google Fonts), com fallback para Arial.
- **Modo demonstração:** se `firebaseConfig.projectId` estiver vazio, a página roda com dados em memória e com a obra de exemplo (`seedDemo`). Útil para testar localmente sem tocar no banco.
- ⚠️ O mesmo repositório hospeda a **página de lote de pagamentos** (`index.html`), que usa o mesmo projeto Firebase. **Não alterar esse arquivo nem as coleções dele.**

### Firebase
- Projeto: `is-lote-pagamentos`. A config está no topo do HTML (`firebaseConfig`). Ela é pública por natureza; a segurança está nas regras.
- Coleções desta página:
  - `cinza_obras/{obraId}`: um documento por obra.
  - `cinza_config/params`: parâmetros globais.
  - `cinza_mc/{slug-da-obra}`: lançamentos da etapa Mão de obra vindos do Mais Controle (gravados pelo Apps Script, ver `integracao-mais-controle/`). `cinza_mc/_meta` guarda colunas lidas, avisos e erros da última sincronização.
  - `cinza_adm/{obra-<id_obra>}`: pagamentos com "taxa adm" na descrição (Rev09). `cinza_adm/_config` = `{admCasa:17000, porObra:{<id da obra no app>: valor}}`. Sem regra para engenheiros, então só Iago e Emily leem. A aba aparece só para `ADM_VIEW`.
- No cliente: `ALLOWED_EMAILS` (quem entra) e `ADMIN_EMAILS` (quem vê Parâmetros e os botões de excluir). Hoje as duas listas têm os 4 e-mails. **Essas listas não são segurança.** Quem garante o acesso são as regras do Firestore.

### Regras do Firestore (versão publicada)
```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {            // Iago e Emily: tudo (inclui página de lote)
      allow read, write: if request.auth != null
        && request.auth.token.email_verified == true
        && request.auth.token.email in ['iago.egma@gmail.com', 'is.engenhariago@gmail.com'];
    }
    match /cinza_obras/{id} {         // engenheiros: só medição do cinza
      allow read, write: if request.auth != null
        && request.auth.token.email_verified == true
        && request.auth.token.email in ['igorgrosa@gmail.com', 'eng.fernando159@gmail.com'];
    }
    match /cinza_config/{id} {
      allow read, write: if request.auth != null
        && request.auth.token.email_verified == true
        && request.auth.token.email in ['igorgrosa@gmail.com', 'eng.fernando159@gmail.com'];
    }
  }
}
```
Para incluir um usuário, o e-mail entra em `ALLOWED_EMAILS` (e em `ADMIN_EMAILS`, se for o caso) **e** nas regras.

---

## 3. Modelo de dados

### `cinza_config/params`
```js
{
  rm2: 410,                 // R$/m² padrão (obra sem rm2 próprio)
  adicPequena: 0,           // adicional por casa pequena (R$/casa) – dados de 6 obras não justificam; manter 0
  limPequena: 55,           // m²
  tolV: 0.10,               // vermelho acima de 10% do executado
  tolMin: 1000,             // diferença mínima (R$) para vermelho
  prazo: { c1:3, c2:3, c3:3.75, c4:4.5, extra:0.5 },  // meses de prazo do cinza por nº de casas; ≥5 casas: c4 + (n-4)*extra
  unit: { arrimo:75, muro:86, rebocoMuro:40, calcada:18, tatil:12 }  // R$ por unidade dos extras
}
```
Na leitura, o app mescla o que está salvo com `DEFAULT_PARAMS`. Um campo novo só precisa de um valor padrão no código.

### `cinza_obras/{id}`
```js
{
  nome: "ARTHUR 1 - Q112 L09 - RES ITAIPÚ",   // título gerado por tituloObra(); gravado só para consulta
  nomeCurto: "ARTHUR 1", quadra: "112", lote: "09", bairro: "RES ITAIPÚ",
  empreiteiro: "Alan", engenheiro: "Igor Rosa",
  inicio: "2026-08-20",          // início do cinza (YYYY-MM-DD); vazio = conta do 1º pagamento
  rm2: 400,                      // R$/m² próprio da obra (opcional)
  pix: "62993698374", pixNome: "Diones Dias da Cruz",
  casas: [ { nome:"Casa 01", area:84.6, p2:{ marc:1, esc:1, alv_casa:0.75, ... }, prog:{...legado} } ],
  extras: { arrimo:{qtd:120,pct:1}, muro:{qtd:10,pct:0}, ... },   // obra toda, uma vez (não multiplica por casa)
  equipe: [ {funcao:"Encarregado"|"Pedreiro"|"Ajudante"|"Outro", nome, diarias, valor} ],
  periodo: { de:"2026-10-12", ate:"2026-10-17" },
  ajuste: { valor:-200, obs:"adiantamento" } | null,
  semana: 0,                     // pedido digitado à mão (só quando não há equipe)
  incConf: true,                 // incluir conferência na imagem da medição
  medicoes: [ { data, solicitado, pago, exec, obs, periodo, equipe, ajuste, origem:"mais controle"?, by, em } ],
  mcObra: "arthur-1-q112-l09",   // id do doc em cinza_mc (Rev07); vazio = pago só pelo app
  mcAuto: true, mcManual: false,  // Rev08: ligada automaticamente / escolhida à mão (auto não sobrescreve manual)
  mcIx: ["3"],                  // etapas escolhidas à mão, só quando o orçamento não veio do ERP
  mcToggle: ["<id>"],           // lançamentos do ERP com a regra padrão invertida (multa entra / outro sai)
  updatedAt, updatedBy, criadoEm
}
```
- `p2` guarda o avanço **por chave de item**. Valores: 0, 0,25, 0,5, 0,75 ou 1.
- `prog` é legado da Rev01, que gravava o avanço por posição. `normalizeObra()` migra `prog` → `p2` via `OLD_MAP` quando `p2` não existe. Também separa `nome` em `nomeCurto`/`quadra`/`lote`/`bairro` pelo padrão `NOME - Qxx Lyy - BAIRRO`.

---

## 4. Itens e pesos (% do valor da casa, soma 100%)

**As chaves são fixas, porque são usadas nos dados salvos.** Para renomear um item, muda só o texto. Para mudar uma chave, é preciso fazer migração.

| Grupo | Chave · Item · Peso |
|---|---|
| Fundação (16) | marc 1,0 · esc 3,5 · conc_est 2,5 · bald 7,5 · imp 1,5 |
| Alvenaria (22,5) | alv_casa 16,5 · alv_muro 4,0 · portais 1,5 · ping_jan "Pingadeiras" 0,5 |
| Laje (9) | laje_mont 5,0 · laje_conc 4,0 |
| Platibanda (4) | plat_alv 3,5 · plat_ping 0,5 |
| Instalações elétricas (3,5) | ele_par 1,5 · ele_laje 2,0 |
| Instalações hidrossanitárias (10,5) | hid_sanit 2,5 · hid_ramais 3,0 · hid_barr 1,0 · hid_pluv 1,5 · hid_cxi 1,5 · hid_fossa_lig 0,5 · hid_fossas 0,5 |
| Reboco (18) | reb_plat 2,5 · reb_int 9,0 · reb_req 2,0 · reb_ext 3,0 · reb_muro 1,5 |
| Cobertura (8) | tel_estr 3,5 · tel_fibro 1,5 · tel_paraf 0,5 · tel_mad_estr 1,5 · tel_mad_telha 1,0 |
| Contrapiso e calçadas (8,5) | contrapiso 4,5 · calc_int 2,0 · calc_ext 2,0 |

**Origem dos pesos:** curva real de 5 obras (IAGO 4, IS 5, LANA 7, OSCAR 3, ABADIA 2), calibrada pelos marcos de compra de material. Na média dessas obras, a compra da laje ocorre com ~37% do total já pago, o início da cobertura com ~63% e o início do contrapiso com ~90%. A tabela de calibração está na planilha `Medicao_Cinza_MCMV_Rev01.xlsx` (aba CALIBRACAO). ⚠️ A aba PESOS dessa planilha ainda está na estrutura antiga da Rev01.

**Extras da obra:**
- arrimo (m²), muro extra (m), reboco de muro por face (m), calçada extra (m²), piso tátil (m), fundação de muro/arrimo (verba), outros (verba);
- valor = qtd × unitário de `params.unit`; nas verbas, valor = qtd;
- entram **uma vez por obra**.

---

## 5. Regras de cálculo (`calc(o)`)

```
valorCasa  = area × rm2Of(o) (+ adicPequena se area < limPequena)
execCasa   = Σ p2[item] × peso[item] × valorCasa
contrato   = Σ valorCasa + Σ extras
executado  = Σ execCasa + Σ extra × pct
pago       = Σ pagamentos(o) não ignorados
             sem mcObra: Σ medicoes.pago
             com mcObra: lançamentos do ERP + medicoes sem par no ERP (par = mesmo valor, |Δdata| ≤ 3 dias)
semana     = total da equipe (Σ diárias × valor + ajuste) se houver equipe, senão o.semana
diff       = pago + semana − executado
status:
  diff ≤ 0                               → VERDE   "Pagamento dentro do executado" (empreiteiro com saldo a receber = −diff)
  0 < diff ≤ max(tolMin, tolV × exec)    → AMARELO "Pagamento à frente da obra"
  diff >  max(tolMin, tolV × exec)       → VERMELHO
liberável  = max(0, executado − pago)
prazo      = prazoMeses(nº casas) × 30,4 dias a partir de o.inicio (ou do 1º pagamento)
atraso(d)  = dias decorridos − (executado/contrato) × dias de prazo   (>3 atraso; >15 vermelho; <−3 adiantada)
```
O alerta **nunca trava** o fluxo: ele só avisa para conferir.

**Valores de referência para testes** (modo demo, dados de exemplo da Rev01, LANA 7 em 06/03/2026, 3 casas de 53,63 / 53,89 / 49,35 m², extras muro 10 m + reboco 10 m + calçada 50 m² + tátil 20 m): contrato R$ 66.716,70 · executado R$ 24.797,09 · com pago R$ 21.780 + pedido R$ 4.760, diff = R$ 1.742,91. A planilha Rev01 e o app batem nesses valores com os pesos da Rev01. Com os pesos atuais, os números mudam e esse teste precisa ser refeito.

---

## 6. Telas e funções principais

| Tela / aba | Função no código | Observações |
|---|---|---|
| Login | `loginView`, `login` | popup Google |
| Lista de obras | `listView` | régua executado × pago, chip de status, prazo |
| Nova obra | `novaView` + `obraFields` | título montado ao vivo por `tituloObra()` |
| Obra – cabeçalho | `obraView` | status, régua, 4 indicadores, avanço por casa |
| Resumo | `resumoTab` | totais, faixa de situação, tabela por etapa, `window.print()` com CSS `@media print` só do `#resumo` |
| Vistoria | `vistoriaTab` | seletor de casa + botão **Extras da obra** (`route.casa === 'x'`); "Marcar 100%" por grupo; "Aplicar a todas" |
| Medição da semana | `medicaoTab`, `medCanvas`, `medTexto`, `periodoPadrao`, `medTotal` | equipe, ajuste, conferência, imagem PNG (canvas 2x), Compartilhar (Web Share API), Copiar imagem (ClipboardItem), Baixar PNG, Copiar texto, Copiar chave Pix, Registrar pagamento (grava equipe no histórico, zera diárias, avança o período) |
| Histórico | `historicoTab`, `importView`, `parseMaisControle`, `chart` | importação com revisão; duplicados = mesma data + valor; curva SVG |
| Dados da obra | `dadosTab` | identificação, R$/m², Pix, casas, extras, excluir obra |
| Parâmetros | `paramsView` | R$/m² padrão, prazos, unitários, alertas |

**Mais Controle:** o Excel exportado vem com a dimensão errada da planilha (`!ref` = B2:J6), o que esconde linhas. `parseMaisControle` recalcula o range pelas células reais. O cabeçalho tem as colunas: Data · Valor do Lançamento · Juros/Desconto · Valor Total · Pago a · Descrição · N. Doc. · Categoria · Condição. As linhas com Categoria "Mão de Obra…" vêm pré-marcadas, exceto as que contêm "multa" na descrição.

---

## 7. Pontos frágeis conhecidos

1. **Concorrência:** `saveObra` faz `set()` do documento inteiro, então a última gravação vence. Se Igor e Fernando editarem a mesma obra ao mesmo tempo, um pode sobrescrever o outro. Sugestão: usar `update()` por campo (`casas.N.p2.chave`, `medicoes` com `arrayUnion`) ou transação.
2. **Render global:** cada mudança re-renderiza `#app` inteiro. `render()` tenta devolver o foco ao input com `id`; os inputs sem `id` perdem o foco. O `onSnapshot` ignora o render enquanto há input focado ou importação aberta, então a tela pode ficar defasada até o blur.
3. **Índice de medição:** excluir uma medição usa o índice no array original (`data-delmed`). Se houver gravação concorrente entre o render e o clique, o índice pode apontar outra linha. Melhor ter um id por medição.
4. **Datas:** são strings `YYYY-MM-DD` geradas em horário local (`iso()`), e `dayDiff` usa T12:00 para evitar problema de fuso. Manter esse padrão.
5. **Admin no cliente:** `ADMIN_EMAILS` só esconde botões. As regras dão escrita total aos engenheiros em `cinza_obras` e `cinza_config`.
6. **Sem testes automatizados.** As validações até agora foram feitas com `node --check`, testes de cálculo em Node (com `xlsx` do npm) e prints com Playwright em modo demo.

---

## 8. Pendências de negócio

- [ ] Confirmar o **prazo do cinza para 3 casas**. Hoje está em 3,75 meses, valor provisório.
- [ ] Botão **"Enviar para pagamento"**: copiar a chave Pix e abrir o compartilhamento da imagem em um único toque. Foi proposto e ainda não foi decidido.
- [ ] Atualizar a planilha `Medicao_Cinza_MCMV_Rev01.xlsx` (aba PESOS) para a estrutura atual de grupos, ou declarar o app como a única referência.
- [ ] Migrar as obras em andamento da planilha antiga: IS 7, IS 8, TML 1, GUILHERME 1 (arrimo de R$ 9.000 como extra), GOMES 5, JAINEVON 1, ARTHUR 1 (já cadastrada).

---

## 8.1 Histórico de revisões

- **Rev06 (30/11/2026):** a medição da semana recalcula enquanto você digita; trocar a função não apaga mais as diárias. O `onSnapshot` atualiza o objeto da obra em vez de substituí-lo, o que acaba com as closures que gravavam dados velhos.
- **Rev07 (30/11/2026):** integração com o Mais Controle (API para Relatórios → Apps Script → `cinza_mc`), conciliação no Histórico, vínculo da obra em Dados. A importação por Excel passa a pré-marcar todas as linhas, porque o export já vem filtrado pela etapa Mão de obra; só as multas ficam desmarcadas.
- **Rev08 (30/11/2026):** ligação automática da obra ao Mais Controle quando o nome curto aparece, como palavra inteira, em uma única obra do ERP. Grava `mcObra` e `mcAuto` com `update()`. A escolha manual grava `mcManual` e nunca é sobrescrita.
- **Rev09 (04/12/2026):** aba **Taxa ADM** (só `ADM_VIEW`): previsto (casas × R$ 17.000), pago, saldo, por recebedor e lista de pagamentos; resumo na lista de obras. O script separa "taxa adm" da empreita e grava em `cinza_adm`.
- **Rev10 (04/12/2026):** a medição grava `cinza_obras/{id}.resumo` = {mcNome, nome, exec, pago, semana, contrato, tolV, dataRef, em} (só quando muda). O **Lote de pagamentos** (`index.html`) lê esse resumo e o `cinza_mc` para avisar pagamento de Mão de obra acima do executado. No lote também entraram: alerta de chave Pix nova por fornecedor (exige confirmação), botão Separar (`config/separados`), saldo por conta pagadora (`config/saldos`, digitado ou importado) e exportação do histórico em Excel. A partir daqui o lote (`index.html`) também é mantido por este fluxo; não renomear campos de `pagamentos`/`historico`.
- **Rev10.1 (07/12/2026):** Taxa ADM: obras próprias da IS (SPE 1, IS 6, IS 7, IS 8…) mostram o previsto mas contam como pagas (saldo 0). Padrão pelo nome: só SPE 1 e IS 6/7/8 (`ADM_PROPRIA_RE`); nomes com Igor ou Gomes (investidores) nunca entram (`ADM_INVESTIDOR_RE`); marcar/desmarcar por obra na aba Taxa ADM, gravado em `cinza_adm/_config.propria`.
- **Lote · Pix dividido (10/12/2026):** chave com 2+ pares valor/chave ("VALOR 1.530 PIX: … / VALOR 560 PIX: …") vira um Pix por chave no lote, cada um com Copiar chave, legenda e Paguei (`pagosPix` no documento de `pagamentos`). Soma tem que fechar com o valor, senão o item não libera.
- **Rev11 (17/12/2026):** página principal com abas **Medições · Taxa ADM · Aportes** (`LISTA_ABA`; Taxa ADM e Aportes só para `canAdm()`). O resumo de taxa ADM saiu de cima das medições e virou a aba Taxa ADM, com uma linha por obra. Aba **Aportes** na lista e na obra: previsão pelo motor do Cronograma do Investidor Rev11 (`CRONO`, cópia de `isengenhariago/cronograma-investidor/index.html`: CURVES + `simular`, mesmos aportes conferidos em 3 cenários) com casas/área/início da obra + taxa ADM; aportado real = recebimentos com natureza "Aporte de Investidor/Capital" no MC, ou "aporte" na descrição quando a natureza é outra (marcado para conferir); Estorno nunca; terreno/lote/ITBI/escritura separado como aporte do lote — Rev11.2 `apoTipo` (`cinza_aportes/{obra-id}` gravado pelo Apps Script Rev11, ou planilha de Recebimentos importada na obra em `cinza_aportes/_manual`; vale a fonte mais recente). Ajustes por obra (investidor, início, custo, R$/m², prazos, periodicidade, com/sem investidor) em `cinza_aportes/_config.porObra`. Todas as obras entram (inclusive as próprias da IS, que só não têm taxa ADM no previsto). R$/m² padrão 2.100 (`APO_RM2_PADRAO`). Se o cronograma mudar a curva ou a regra, atualizar `CRONO` aqui.
- **Rev11.4 (17/12/2026):** aportes recebidos **sem obra** no MC (natureza Aporte, ou "aporte" na descrição) gravados pelo Apps Script Rev11.4 em `cinza_aportes/_semobra`; a aba Aportes mostra um aviso amarelo com total e lista (`apoSemObraCard`). Recebimentos sem obra que não são aporte (taxa ADM, juros, serviços no centro "Empresa") são receita da IS e ficam de fora — inclusive de `listarParaConferir`.
- **Rev11.5 (17/12/2026):** natureza **Estorno** com "aporte"/"retirada" na descrição = **retirada da conta da obra** (Iago): entra em "Aportes recebidos e retiradas" com valor negativo e abate do aportado. Estorno sem essas palavras segue em outras entradas. Aporte em conta de venda (parcela/sinal de casa, ex. AT Home) conta como aporte. Apps Script Rev11.5: `ehRetirada_`, `conferirAportes` mostra líquido, e `listarParaConferir` não lista mais estornos.
- **Rev12 (18/12/2026):** R$/m² padrão dos aportes vem de `cinza_config/rm2` (Apps Script Rev12, `calcularRm2_`): média ponderada pela área das `RM2_OBRAS` (padrão 2) obras MCMV mais recentes com `status_obra` finalizada no MC; custo = todos os lançamentos menos compra do lote/terreno; área das casas do app (ou `area_total` do MC); com/sem taxa ADM e com/sem INCC (BCB 192). App usa sem ADM (+INCC se `APOCFG.rm2Incc` ≠ false) e mostra o quadro "R$/m² de referência" na aba Aportes. O cronograma-investidor Rev12 lê o mesmo resultado pelo `doGet` do Apps Script (App da Web).
- **Rev13 (18/12/2026):** Apps Script grava `gasto` (total pago até hoje, sem compra do lote) em cada `cinza_aportes/obra-*`. App: `apoSemana` = "Pedir nesta semana" pelo gasto real (próximas per+1 semanas da curva a partir do ponto real, + colchão 3%, − saldo na conta; ritmo da regra sem fator); previsão com `APO_RITMO_K`=1,07 e `APO_COLCHAO`=3% (backtest de 9 obras de investidor 2025–26: parado médio 32k→23k, pico 58k→39k, descobertas 3→0). Botão "Exportar cronograma para o investidor" (`exportarCronograma`): página para PDF com já aportado, falta, próximos aportes por semana/data e gráfico.

## 9. Bugs a corrigir (preencher)

| # | Onde (tela/aba) | O que acontece | O que deveria acontecer | Print/passos |
|---|---|---|---|---|
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |

---

## 10. Regras para quem for mexer

- Interface e textos em **português do Brasil**, com o vocabulário técnico de obra.
- Marca IS: azul-marinho `#001C37`, azul `#0071B9`, cinza `#909296`. Status em semáforo (verde, amarelo, vermelho).
- **Não renomear chaves de item** (seção 4) sem migração em `normalizeObra()`.
- **Não tocar** no `index.html` (página de lote) nem em coleções que não sejam `cinza_*`.
- Antes de subir: testar em modo demo (apagar o `projectId` numa cópia local), rodar `node --check` no script e conferir no celular (o uso principal é em campo).
- Versionar no cabeçalho do HTML: `Rev06`, `Rev07`… com a data.
- **Rev13.1 (18/12/2026):** R$/m² sai de `cinza_config/rm2` (lido pelos engenheiros) e vai para `cinza_aportes/_rm2` (só Iago e Emily); o script apaga o doc antigo. Exportar para o investidor abre tela dentro do app (funciona no iPhone salvo na tela de início): gera PDF A4 e imagem PNG (html2canvas + jsPDF) e envia pela folha de compartilhar (`navigator.share`), com download como alternativa. Semanas contam a partir do "Início da obra (gabarito)".
- **Rev13.2 (18/12/2026):** Rev13.1 entra no main (o PR #17 foi mesclado antes do commit dela). App abre mais rápido: `enablePersistence` (cache do Firestore no aparelho) e `agendarRender` (um desenho por quadro quando vários listeners chegam juntos). Textos do colchão (3%) e da referência Rev12 atualizados.
- **Rev13.3 (18/12/2026):** exportar separa o grosso da obra (até a documentação final) dos arremates finais picados (após liberação do banco): cartões de resumo, faixa "arremates" no gráfico e linha separadora na tabela.
- **Rev13.4 (18/12/2026):** etapas no cronograma exportado: "Obra e vistoria da Caixa" (até o aporte da documentação) e "Após a venda: elétrica final e arremates" (datas acompanham a venda/assinatura de cada casa; venda leva 1–6 meses).
- **Rev13.5 (18/12/2026):** etapa 2 do cronograma exportado = 1 aporte por casa de `APO_POS_VENDA` R$ 5.800 (mediana do pago depois da vistoria em 9 obras de investidor 2025–26, `levantarEtapasFinais`; elétrica final ~R$ 2.500/casa), previsão `APO_POS_VENDA_SEM`=20 semanas depois da vistoria (vistoria sem. 29, último pagamento sem. 49, medianas). Se a previsão já passou da vistoria e ainda falta além do pós-venda, a diferença vai em "Esta semana".
- **Rev13.6 (18/12/2026):** tabela "Cronograma de aportes previsto" da aba Aportes: até hoje o plano com o aportado real; daqui pra frente o mesmo cronograma do PDF (`cronoInvestidor`), com 1 aporte por casa na venda.
- **Rev13.7 (18/12/2026):** PDF exportado: `quebrasPdf_` corta as páginas só entre blocos/linhas, sem título sozinho no fim da página, e repete o cabeçalho da tabela na página seguinte.
- **Rev13.8 (18/12/2026):** logo da IS (`LOGO_IS`, PNG 200 px em base64, do Drive "Logo Fundo Azul Escuro.png") no cabeçalho do cronograma exportado.
