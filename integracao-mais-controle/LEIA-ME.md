# Integração Mais Controle → Medição do Cinza (Rev11)

**Rev11 (17/12/2026):** também baixa a tabela `recebimentos` e grava em `cinza_aportes` (um documento por obra, mesmo id do `cinza_mc`).

**Rev13:** grava o gasto total pago de cada obra em `cinza_aportes` (o app calcula o aporte da semana). Referência do R$/m² em `RM2_REF` (padrão: Lana 6, Abadia 2 e 3, Lana 7, Gomes 4).

**Rev12:** calcula o R$/m² real das últimas obras MCMV finalizadas (`rm2()`; grava `cinza_config/rm2` e publica pelo `doGet` para o cronograma). Precisa implantar como App da Web uma vez.

**Rev11.6:** `listarParaConferir` também lista "4. Entrada alta sem ser aporte" (R$ 5 mil ou mais na obra, natureza diferente de aporte; `ENTRADA_ALTA`).

**Rev11.5:** estorno com "aporte"/"retirada" na descrição = retirada (abate do aportado); sai da lista de conferência.

**Rev11.4:** aportes sem obra vão para `cinza_aportes/_semobra` (aviso na aba Aportes). `listarParaConferir()` lista só "Aporte sem obra" e "Natureza a conferir"; receitas da IS no centro Empresa (taxa ADM, juros) não entram.
O app separa como aporte o recebimento com "aporte" na descrição; juros, Pix e créditos aparecem como outras entradas.
Só entra o que já foi recebido (data de recebimento preenchida). Para conferir: `conferirAportes()`.
Depois de colar o código novo, rode `buscarAuxiliares()` uma vez para baixar os recebimentos sem esperar a semana.

O script lê as tabelas **Lançamentos**, **Cadastro de Obras** e **Orçamentos** da *API para Relatórios* do Mais Controle e grava, por obra, os lançamentos da **etapa Mão de obra** no Firestore (`cinza_mc`). Isso inclui todas as categorias: empreita, materiais do empreiteiro (ALX, Zênite), boleto MEI e ferramentas. O app usa esses dados como **pago** e concilia com os pagamentos registrados nele, sem duplicar.

Lançamentos com **"taxa adm" na descrição** vão para `cinza_adm`, em qualquer etapa e nunca na empreita. É a aba **Taxa ADM** do app, visível só para os e-mails em `ADM_VIEW`. As regras do Firestore não dão leitura de `cinza_adm` aos engenheiros, e não é preciso mudar as regras para isso.

- Roda no Google Apps Script da conta **is.engenhariago@gmail.com**, que é a dona do Firebase. É grátis e não precisa de chave de serviço.
- A senha da API fica só nas Propriedades do script. Não vai para o GitHub nem para o app.
- Cada CSV baixado fica salvo no Drive, na pasta **Mais Controle API** (por isso o script pede acesso ao Drive). Isso serve de histórico e permite reprocessar sem gastar cota.

## Instalação (uma vez, ~5 min)

1. Entre em <https://script.google.com> logado como **is.engenhariago@gmail.com** → **Novo projeto** → renomeie para `Mais Controle → Medição do Cinza`.
2. ⚙️ **Configurações do projeto**:
   - marque **"Mostrar o arquivo de manifesto appsscript.json no editor"**;
   - em **Propriedades do script**, adicione:

     | Propriedade | Valor |
     |---|---|
     | `MC_USUARIO` | o e-mail da credencial (tela Integração do Mais Controle) |
     | `MC_SENHA` | a senha da credencial (se não tiver, use **Resetar credencial** no Mais Controle) |
     | `PLANO` | `semanal` (gratuito) · `diario` (R$ 90/mês) · `hora` (R$ 290/mês) |

3. **Editor**: substitua o conteúdo de `appsscript.json` e de `Código.gs` pelos arquivos desta pasta.
4. Selecione a função **`testar`** → **Executar**. O Google pede autorização: *Avançado → Acessar (não seguro)* → Permitir. O aviso aparece porque o script é seu e não foi publicado.
   - ⚠️ Essa execução **gasta a consulta da semana** do plano gratuito.
   - O log deve mostrar algo como `OK: 850 linhas lidas, 120 de Mão de obra, 9 obras gravadas…`.
5. Selecione **`instalar`** → **Executar**. Isso cria o gatilho de hora em hora. O script só chama a API quando a cota renovou **e** há dados novos (semanal: domingo 7h; diário: 3h).
6. **Regras do Firestore** (Console Firebase → Firestore → Regras): acrescente o bloco abaixo dentro de `match /databases/{database}/documents { … }` e publique.

   ```
   match /cinza_mc/{id} {            // engenheiros: só leitura dos dados do Mais Controle
     allow read: if request.auth != null
       && request.auth.token.email_verified == true
       && request.auth.token.email in ['igorgrosa@gmail.com', 'eng.fernando159@gmail.com'];
   }
   ```
   Iago e Emily já leem tudo pela regra geral. O script grava com o login do dono do projeto, que não depende das regras.

7. No app, em **Dados da obra → Mais Controle**, escolha a obra correspondente (a sugestão vem marcada).

## Se algo não bater

- Rode **`diagnostico`** e mande o print do log. Ele mostra só os nomes das colunas e como foram lidas, sem valores.
- Corrigido o script, rode **`reprocessar`**. Ele usa o último CSV salvo no Drive e **não** gasta cota.
- Erro **401**: confira `MC_USUARIO`/`MC_SENHA`. Erro **429**: a cota acabou; o script tenta de novo sozinho em 6 h.

## Regras de negócio

| Regra | Onde |
|---|---|
| Entram lançamentos da etapa que contém "Mão de obra" (todas as categorias) | script (`ETAPA_RE`) |
| Saem receitas e lançamentos em aberto/previstos/cancelados (quando o CSV tiver essas colunas) | script |
| Multas vêm marcadas "não contar"; qualquer linha pode ser alternada no Histórico | app |
| Pagamento do app com mesmo valor e data até 3 dias de um lançamento do ERP conta uma vez só | app (`pagamentos()`) |
| Pagamento só do app, anterior à última atualização do ERP, aparece como "não está no Mais Controle" | app |
| "taxa adm" na descrição (TAXA ADM, Taxa de adm, PARTE 1/2…) com obra → `cinza_adm`; sai da empreita | script (`ADM_RE`) |
| Taxa ADM prevista = nº de casas da obra no app × R$ por casa (padrão R$ 17.000, ajustável por obra em `cinza_adm/_config`) | app (`admCalc()`) |
