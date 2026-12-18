/**
 * Mais Controle → Medição do Cinza (IS Engenharia)
 * Rev13.4 · 18/12/2026 (levantarEtapasFinais: quanto e quando se paga depois da vistoria da Caixa; só leitura)
 * Rev13.1 · 18/12/2026 (R$/m² gravado em cinza_aportes/_rm2, que os engenheiros não leem; apaga o antigo cinza_config/rm2)
 * Rev13 · 18/12/2026 (gasto total pago de cada obra em cinza_aportes.gasto: o app calcula o aporte da semana pelo gasto real; demarcação/ART do lote contam como obra)
 * Rev12.3 · 18/12/2026 (R$/m²: obras de referência escolhidas em RM2_REF, pagamentos desde 11/2025; obras da IS/Iago entram no R$/m²)
 * Rev12.2 · 18/12/2026 (INCC pelo intervalo de datas: a API do BCB limita "últimos" a 20; limpeza/terraplenagem do lote conta como obra)
 * Rev12.1 · 18/12/2026 (exportarCurvas: gasto e aportes diários de cada obra, para recalibrar o ritmo do cronograma)
 * Rev12 · 18/12/2026 (R$/m² real das últimas obras MCMV finalizadas no Mais Controle: cinza_config/rm2 + endereço público para o cronograma)
 * Rev11.6 · 17/12/2026 (listarParaConferir: motivo 4, entrada de R$ 5 mil ou mais na obra que não é aporte)
 * Rev11.5 · 17/12/2026 (Estorno com aporte/retirada na descrição = retirada da conta da obra, abate do aportado; sai da lista da Emilly)
 * Rev11.4 · 17/12/2026 (aportes sem obra gravados em cinza_aportes/_semobra para o aviso no app; listarParaConferir só lista sem obra o que é aporte)
 * Rev11.3 · 17/12/2026 (listarParaConferir: planilha CSV para a Emilly vincular obra e corrigir natureza)
 * Rev11.2 · 17/12/2026 (conferirAportes e contagem pela natureza: Aporte de Investidor/Capital)
 * Rev11.1 · 17/12/2026 (analisarRecebimentos: como as entradas estão descritas, para classificar aporte)
 * Rev11 · 17/12/2026 (recebimentos → cinza_aportes: aportes dos investidores por obra; conferirAportes)
 * Rev09.1 · 04/12/2026 (taxa ADM por obra em cinza_adm; resumoAdm)
 *
 * Lê da "API para Relatórios" do Mais Controle (CSV, login e senha):
 *   lancamentos       → pagamentos (id_obra, indice_item_orcamento, parcelas…)
 *   obras             → nome de cada obra (id_obra → nome)
 *   items-orcamentos  → nome de cada etapa do orçamento (id_obra + índice → "Mão de obra")
 *   recebimentos      → entradas na conta de cada obra (aportes do investidor), gravadas em cinza_aportes
 * Guarda os CSVs no Drive (pasta "Mais Controle API") e grava no Firestore (cinza_mc) os
 * lançamentos da etapa "Mão de obra" de cada obra, um documento por obra.
 * Lançamentos com "taxa adm" na descrição vão para cinza_adm (coleção que os engenheiros não leem)
 * e nunca entram na empreita.
 *
 * Funções para rodar à mão (menu Executar):
 *   testar()            consulta a API agora (as 3 tabelas), salva e processa
 *   buscarAuxiliares()  consulta só obras + orçamentos (usa o CSV de lançamentos já salvo)
 *   reprocessar()       reprocessa os CSVs salvos no Drive, SEM consultar a API
 *   diagnostico()       mostra no log as colunas e o resultado da leitura (sem valores)
 *   amostra()           mostra no log 6 lançamentos "EMPREITA ALAN" com todas as colunas (para conferir datas)
 *   conferir()          lista o que foi gravado para uma obra (padrão ARTHUR 1): empreita e taxa ADM, com totais
 *   resumoAdm()         uma linha por obra com a taxa ADM gravada: nº, total, 1ª e última data, descrições
 *   conferirAportes()   uma linha por obra com os recebimentos gravados: total de aportes e de outras entradas
 *   listarParaConferir() gera no Drive (pasta Mais Controle API) a lista de recebimentos sem obra e de natureza a conferir (não gasta cota)
 *   analisarRecebimentos() totais por natureza, forma e conta, e as descrições mais comuns das entradas SEM "aporte" (lê o CSV salvo, não gasta cota)
 *   exportarCurvas()    grava no Drive um JSON com o gasto e os aportes por dia de cada obra (para recalibrar o cronograma)
 *   rm2()               recalcula e mostra no log o R$/m² das últimas obras finalizadas (não gasta cota)
 *   instalar()          cria o gatilho de hora em hora (só consulta a API quando a cota renovou)
 *
 * Propriedades do script: MC_USUARIO, MC_SENHA, PLANO (semanal | diario | hora), RM2_OBRAS (opcional, padrão 2),
 *   RM2_REF (opcional: nomes das obras de referência separados por ; — se preenchida, vale no lugar do status finalizada).
 *
 * R$/m² (Rev12): a cada leitura, pega as RM2_OBRAS obras MCMV mais recentes com status finalizada no Mais Controle,
 * soma TODOS os lançamentos (só sai a compra do lote/terreno) e divide pela área construída (casas do app de medição;
 * sem a obra no app, area_total do Mais Controle). Guarda com e sem taxa ADM, com e sem correção pelo INCC (BCB 192),
 * em cinza_aportes/_rm2 (só Iago e Emily) e na propriedade RM2_JSON, que o doGet() publica para o Cronograma do Investidor
 * (Implantar → Nova implantação → App da Web, executar como eu, acesso qualquer pessoa).
 */

const PROJETO_FIREBASE = 'is-lote-pagamentos';
const COLECAO = 'cinza_mc';
const API = 'https://api-clientes.maiscontroleerp.com.br/data-exports/';
const T_LANC = 'lancamentos', T_OBRAS = 'obras', T_ITENS = 'items-orcamentos', T_REC = 'recebimentos';
const COLECAO_APO = 'cinza_aportes';   // recebimentos por obra; o app separa "aporte" na descrição
const PASTA_DRIVE = 'Mais Controle API';
const ETAPA_RE = /mao de obra/;   // nome da etapa do orçamento que entra na empreita
const COLECAO_ADM = 'cinza_adm';
const ADM_RE = /(^|[^a-z])taxa (de )?adm/;   // descrição normalizada: TAXA ADM, Taxa de adm, TAXA ADM PARTE 2…

/* ======================= ROTINAS ======================= */

function testar() { sincronizar_(true); }
function sincronizar() { sincronizar_(false); }   // gatilho

function buscarAuxiliares() {
  [T_OBRAS, T_ITENS, T_REC].forEach(t => { const r = baixar_(t); Logger.log('%s: %s', t, r.ok ? 'ok' : r.msg); });
  reprocessar();
}

function reprocessar() {
  const P = PropertiesService.getScriptProperties();
  processar_(P.getProperty('DATA_REF') || '', Number(P.getProperty('LIDO_EM') || Date.now()));
}

function instalar() {
  ScriptApp.getProjectTriggers().forEach(g => { if (g.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(g); });
  ScriptApp.newTrigger('sincronizar').timeBased().everyHours(1).create();
  Logger.log('Gatilho criado: sincronizar() de hora em hora. A API só é consultada quando a cota do plano renova.');
}

function diagnostico() {
  [T_LANC, T_OBRAS, T_ITENS, T_REC].forEach(t => {
    const csv = csvSalvo_(t);
    if (!csv) { Logger.log('%s: ainda não baixado.', t); return; }
    const x = lerCsv_(csv);
    Logger.log('%s · %s linhas · colunas: %s', t, x.linhas.length, x.cab.join(' | '));
  });
  const L = csvSalvo_(T_LANC); if (!L) return;
  Logger.log('Mapa lançamentos: %s', JSON.stringify(mapaLanc_(lerCsv_(L).cabN)));
  const O = csvSalvo_(T_OBRAS); if (O) Logger.log('Mapa obras: %s', JSON.stringify(mapaObras_(lerCsv_(O).cabN)));
  const I = csvSalvo_(T_ITENS); if (I) {
    const x = lerCsv_(I), m = mapaItens_(x.cabN);
    Logger.log('Mapa orçamentos: %s', JSON.stringify(m));
    if (m.desc >= 0) {
      const nomes = {}; x.linhas.forEach(r => { const n = norm_(r[m.desc]); if (ETAPA_RE.test(n)) nomes[n] = (nomes[n] || 0) + 1; });
      Logger.log('Itens de orçamento com "mão de obra": %s', JSON.stringify(nomes).slice(0, 800));
    }
  }
}

function conferir() {
  const BUSCA = 'ARTHUR 1';   // troque pelo nome (ou parte do nome) da obra que quer conferir
  const r = UrlFetchApp.fetch(FS_ + '/' + COLECAO + '?pageSize=300', { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  const docs = (JSON.parse(r.getContentText() || '{}').documents || []).filter(d => d.fields && d.fields.obra && d.fields.obra.stringValue.toUpperCase().indexOf(BUSCA.toUpperCase()) >= 0);
  if (!docs.length) { Logger.log('Nenhuma obra com "%s". Obras gravadas: veja diagnostico().', BUSCA); return; }
  docs.forEach(d => {
    const rows = JSON.parse(d.fields.rows.stringValue), tot = rows.reduce((a, x) => a + x.valor, 0);
    Logger.log('%s (id %s) · %s lançamentos · total R$ %s · etapas %s', d.fields.obra.stringValue, d.fields.obraId.stringValue, rows.length, tot.toFixed(2), d.fields.etapas.stringValue);
    rows.forEach(x => Logger.log('%s · %s · %s · %s · %s · ix %s%s', x.data, x.valor.toFixed(2), x.desc, x.pagoA, x.cat, x.ix, x.parc && x.parc !== '1' ? ' · parcela ' + x.parc : ''));
    const ra = UrlFetchApp.fetch(FS_ + '/' + COLECAO_ADM + '/' + d.name.split('/').pop(), { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
    if (ra.getResponseCode() !== 200) { Logger.log('Taxa ADM: nenhum pagamento gravado para esta obra.'); return; }
    const adm = JSON.parse(JSON.parse(ra.getContentText()).fields.rows.stringValue);
    Logger.log('Taxa ADM · %s pagamentos · total R$ %s', adm.length, adm.reduce((a, x) => a + x.valor, 0).toFixed(2));
    adm.forEach(x => Logger.log('ADM %s · %s · %s · %s', x.data, x.valor.toFixed(2), x.pagoA, x.desc));
  });
}

function resumoAdm() {
  const r = UrlFetchApp.fetch(FS_ + '/' + COLECAO_ADM + '?pageSize=300', { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  const docs = (JSON.parse(r.getContentText() || '{}').documents || []).filter(d => d.fields && d.fields.rows);
  let n = 0, tot = 0;
  docs.map(d => { const rows = JSON.parse(d.fields.rows.stringValue); return { obra: d.fields.obra.stringValue, rows, t: rows.reduce((a, x) => a + x.valor, 0) }; })
    .sort((a, b) => b.t - a.t)
    .forEach(o => {
      const descs = {}; o.rows.forEach(x => { const k = String(x.desc || '').trim().toUpperCase(); descs[k] = (descs[k] || 0) + 1; });
      n += o.rows.length; tot += o.t;
      Logger.log('%s · %s pgtos · R$ %s · %s a %s · %s', o.obra, o.rows.length, o.t.toFixed(2), o.rows[0].data, o.rows[o.rows.length - 1].data, JSON.stringify(descs));
    });
  Logger.log('TOTAL · %s pagamentos · %s obras · R$ %s', n, docs.length, tot.toFixed(2));
}

// mesma regra do app (apoTipo): natureza Aporte → sim; Estorno → não; outra natureza → "aporte" na descrição
// Estorno com "aporte"/"retirada" na descrição = dinheiro tirado da conta da obra: abate do aportado (Iago, 17/12/2026)
function ehRetirada_(nat, desc) { return /estorno/.test(norm_(nat)) && /aporte|retirad/.test(norm_(desc)); }
function ehAporte_(nat, desc) { nat = norm_(nat); if (/aporte/.test(nat)) return true; if (/estorno/.test(nat)) return false; return /(^|[^a-z])aporte/.test(norm_(desc)); }

const ENTRADA_ALTA = 5000;   // motivo 4: recebimento na obra a partir deste valor que não conta como aporte

/** Lista para a Emilly: recebimentos sem obra e aportes com natureza divergente. Lê o CSV salvo (não gasta cota). */
function listarParaConferir() {
  const csv = csvSalvo_(T_REC); if (!csv) { Logger.log('Recebimentos ainda não baixados. Rode buscarAuxiliares().'); return; }
  const Rc = lerCsv_(csv), h = Rc.cabN, ix = re => achar_(h, [re]);
  const i = { obra: ix(/^id obra$/), cc: ix(/centro de custo/), rec: ix(/data recebimento/), valor: ix(/valor recebido/), desc: ix(/^descricao/), nat: ix(/^natureza/),
    cli: ix(/^cliente/), conta: ix(/conta bancaria/), doc: ix(/numero documento/), id: ix(/^id faturamento$/) };
  const nomeObra = {}; const csvO = csvSalvo_(T_OBRAS);
  if (csvO) { const O = lerCsv_(csvO), mo = mapaObras_(O.cabN); O.linhas.forEach(r => { nomeObra[String(r[mo.id]).trim()] = String(r[mo.nome]).trim(); }); }
  const g = (r, k) => (i[k] >= 0 ? String(r[i[k]] == null ? '' : r[i[k]]).trim() : '');
  const br = v => v.toFixed(2).replace('.', ',');
  const dBr = s => { const d = dataIso_(s); return d ? d.split('-').reverse().join('/') : s; };
  const linhas = [], ign = { n: 0, v: 0 };
  Rc.linhas.forEach(r => {
    if (!dataIso_(g(r, 'rec'))) return;                       // só o que já foi recebido
    const v = Math.abs(numero_(g(r, 'valor'))); if (!v) return;
    const nat = norm_(g(r, 'nat')), temAporte = /(^|[^a-z])aporte/.test(norm_(g(r, 'desc')));
    let motivo = '', fazer = '';
    if (!g(r, 'obra')) {
      if (!ehAporte_(g(r, 'nat'), g(r, 'desc'))) { ign.n++; ign.v += v; return; }   // receita da própria IS (taxa ADM, juros...) no centro Empresa: está certo
      motivo = '1. Aporte sem obra';
      fazer = /aporte/.test(nat) ? 'Vincular à obra certa no Mais Controle (é aporte: hoje não aparece em nenhuma obra)'
        : 'Descrição diz aporte, natureza "' + g(r, 'nat') + '": se for aporte, vincular à obra e trocar a natureza para Aporte de Investidor; se não for, tirar "aporte" da descrição';
    }
    else if (temAporte && nat && !/aporte/.test(nat) && !/estorno/.test(nat)) { motivo = '2. Natureza a conferir'; fazer = 'Descrição diz aporte, natureza diz "' + g(r, 'nat') + '": se for aporte, trocar a natureza para Aporte de Investidor'; }
    else if (v >= ENTRADA_ALTA && !ehAporte_(g(r, 'nat'), g(r, 'desc')) && !ehRetirada_(g(r, 'nat'), g(r, 'desc'))) {
      motivo = '4. Entrada alta sem ser aporte';
      fazer = 'Confirmar o que é. Venda, financiamento, repasse Caixa ou serviço: está certo. Se for aporte do investidor, trocar a natureza para Aporte de Investidor';
    }
    if (!motivo) return;
    linhas.push([motivo, nomeObra[g(r, 'obra')] || g(r, 'cc') || '', dBr(g(r, 'rec')), br(v), g(r, 'cli'), g(r, 'desc'), g(r, 'nat'), g(r, 'conta'), g(r, 'doc'), g(r, 'id'), fazer]);
  });
  linhas.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const cab = ['Motivo', 'Obra / centro de custo', 'Data recebimento', 'Valor', 'Cliente', 'Descrição', 'Natureza', 'Conta bancária', 'Nº documento', 'ID faturamento', 'O que fazer', 'Feito (Emilly)'];
  const q = x => '"' + String(x).replace(/"/g, '""') + '"';
  const out = '\uFEFF' + [cab].concat(linhas.map(l => l.concat(['']))).map(l => l.map(q).join(';')).join('\r\n');
  const nome = 'Recebimentos para conferir ' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd') + '.csv';
  const f = pasta_().createFile(nome, out, MimeType.CSV);
  const tot = {}; linhas.forEach(l => { const t = tot[l[0]] = tot[l[0]] || { n: 0, v: 0 }; t.n++; t.v += numero_(l[3]); });
  Object.keys(tot).sort().forEach(k => Logger.log('%s · %s lançamentos · R$ %s', k, tot[k].n, tot[k].v.toFixed(2)));
  Logger.log('Fora da lista (sem obra mas não é aporte: taxa ADM, juros, serviços da IS no centro Empresa; está certo) · %s lançamentos · R$ %s', ign.n, ign.v.toFixed(2));
  Logger.log('Arquivo: %s', f.getUrl());
}

function conferirAportes() {
  const r = UrlFetchApp.fetch(FS_ + '/' + COLECAO_APO + '?pageSize=300', { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  if (r.getResponseCode() !== 200) { Logger.log('Não consegui ler %s (HTTP %s).', COLECAO_APO, r.getResponseCode()); return; }
  (JSON.parse(r.getContentText()).documents || []).forEach(d => {
    const id = d.name.split('/').pop(); if (id[0] === '_') return;
    const f = d.fields || {}, rows = JSON.parse((f.rows && f.rows.stringValue) || '[]');
    const ap = rows.filter(x => ehAporte_(x.cat, x.desc)), ret = rows.filter(x => ehRetirada_(x.cat, x.desc));
    const sAp = ap.reduce((a, x) => a + x.valor, 0), sRet = ret.reduce((a, x) => a + x.valor, 0);
    Logger.log('%s · %s aportes R$ %s · retiradas R$ %s · líquido R$ %s · outras entradas R$ %s · último %s', (f.obra && f.obra.stringValue) || id, ap.length,
      sAp.toFixed(2), sRet.toFixed(2), (sAp - sRet).toFixed(2), rows.filter(x => ap.indexOf(x) < 0 && ret.indexOf(x) < 0).reduce((a, x) => a + x.valor, 0).toFixed(2), rows.length ? rows[rows.length - 1].data : '–');
  });
}

function analisarRecebimentos() {
  const csv = csvSalvo_(T_REC); if (!csv) { Logger.log('Recebimentos ainda não baixados. Rode buscarAuxiliares().'); return; }
  const Rc = lerCsv_(csv), h = Rc.cabN, ix = re => achar_(h, [re]);
  const iO = ix(/^id obra$/), iR = ix(/data recebimento/), iV = ix(/valor recebido/), iD = ix(/^descricao/), iN = ix(/^natureza/), iF = ix(/forma recebimento/), iC = ix(/conta bancaria/), iCl = ix(/^cliente/);
  const nomeObra = {}; const csvO = csvSalvo_(T_OBRAS);
  if (csvO) { const O = lerCsv_(csvO), mo = mapaObras_(O.cabN); O.linhas.forEach(r => { nomeObra[String(r[mo.id]).trim()] = String(r[mo.nome]).trim(); }); }
  const g = (r, i) => (i >= 0 ? String(r[i] == null ? '' : r[i]).trim() : '');
  const soma = {}, add = (k, v) => { const x = soma[k] = soma[k] || { n: 0, v: 0 }; x.n++; x.v += v; };
  const top = (pref, n) => Object.keys(soma).filter(k => k.indexOf(pref) === 0).sort((a, b) => soma[b].v - soma[a].v).slice(0, n)
    .forEach(k => Logger.log('%s · %s lanç. · R$ %s', k.slice(pref.length), soma[k].n, soma[k].v.toFixed(2)));
  let n = 0;
  Rc.linhas.forEach(r => {
    if (!dataIso_(g(r, iR))) return; const v = Math.abs(numero_(g(r, iV))); if (!v) return; n++;
    const ap = /(^|[^a-z])aporte/.test(norm_(g(r, iD))) ? 'APORTE' : 'SEM aporte';
    const descTipo = norm_(g(r, iD)).replace(/\d+[\d.,/-]*/g, '#').replace(/\s+/g, ' ').trim().slice(0, 50);
    add('N|' + ap + ' | natureza: ' + (g(r, iN) || '(vazia)'), v);
    add('F|' + ap + ' | forma: ' + (g(r, iF) || '(vazia)'), v);
    add('C|' + ap + ' | conta: ' + (g(r, iC) || '(vazia)'), v);
    if (ap !== 'APORTE') { add('D|' + descTipo + (g(r, iCl) ? ' · cliente ' + g(r, iCl).slice(0, 25) : ''), v); add('O|' + (nomeObra[g(r, iO)] || g(r, iO)), v); }
  });
  Logger.log('== %s recebimentos com data de recebimento ==', n);
  Logger.log('== Por NATUREZA =='); top('N|', 30);
  Logger.log('== Por FORMA de recebimento =='); top('F|', 20);
  Logger.log('== Entradas SEM "aporte": 40 descrições mais altas (números trocados por #) =='); top('D|', 40);
  Logger.log('== Entradas SEM "aporte" por obra (15 maiores) =='); top('O|', 15);
}

function amostra() {
  const x = lerCsv_(csvSalvo_(T_LANC)), m = mapaLanc_(x.cabN);
  const alvo = x.linhas.filter(r => /EMPREITA ALAN/i.test(r[m.desc] || '')).slice(-6);
  alvo.forEach(r => Logger.log(x.cab.map((c, i) => c + '=' + r[i]).join(' · ')));
}

/* ======================= COLETA ======================= */

function sincronizar_(forcar) {
  const P = PropertiesService.getScriptProperties();
  const plano = (P.getProperty('PLANO') || 'semanal').toLowerCase();
  const agora = Date.now();
  const ultima = Number(P.getProperty('ULT_CONSULTA') || 0);
  const bloqueio = Number(P.getProperty('BLOQUEIO_ATE') || 0);
  const atualizacao = ultimaAtualizacaoErp_(plano, agora);
  if (!forcar) {
    if (agora < bloqueio) return;
    if (ultima && agora < ultima + intervalo_(plano)) return;  // cota ainda não renovou
    if (ultima && ultima >= atualizacao) return;               // sem dados novos no ERP
  }
  const r = baixar_(T_LANC);
  if (!r.ok) {
    if (r.cod === 429) { P.setProperty('BLOQUEIO_ATE', String(agora + 6 * 3600e3)); gravarMeta_({ erro: r.msg, em: agora }); Logger.log(r.msg); return; }
    throw new Error(r.msg);
  }
  P.setProperty('ULT_CONSULTA', String(agora));
  P.deleteProperty('BLOQUEIO_ATE');
  P.setProperty('DATA_REF', isoBrt_(atualizacao));
  P.setProperty('LIDO_EM', String(agora));
  [T_OBRAS, T_ITENS, T_REC].forEach(t => { const x = baixar_(t); if (!x.ok) Logger.log('AVISO: %s não atualizada (%s). Usando a cópia salva.', t, x.msg); });
  processar_(isoBrt_(atualizacao), agora);
}

/** Baixa uma tabela e salva no Drive. Não lança erro: devolve {ok, cod, msg}. */
function baixar_(tabela) {
  const P = PropertiesService.getScriptProperties();
  const user = P.getProperty('MC_USUARIO'), pass = P.getProperty('MC_SENHA');
  if (!user || !pass) return { ok: false, cod: 0, msg: 'Cadastre MC_USUARIO e MC_SENHA nas Propriedades do script.' };
  const resp = UrlFetchApp.fetch(API + tabela, { headers: { Authorization: 'Basic ' + Utilities.base64Encode(user + ':' + pass) }, muteHttpExceptions: true });
  const cod = resp.getResponseCode();
  if (cod === 429) return { ok: false, cod, msg: tabela + ': 429, cota do plano esgotada. Nova tentativa em 6 h.' };
  if (cod === 401) return { ok: false, cod, msg: tabela + ': 401, login ou senha da API recusados.' };
  if (cod !== 200) return { ok: false, cod, msg: tabela + ': HTTP ' + cod + ' ' + resp.getContentText().slice(0, 200) };
  let csv = resp.getContentText('UTF-8');
  if (csv.indexOf('�') >= 0) csv = resp.getContentText('ISO-8859-1');
  try { salvarCsv_(tabela, csv); } catch (e) { Logger.log('AVISO: %s não foi salvo no Drive (%s).', tabela, e.message); CACHE_[tabela] = csv; }
  return { ok: true, cod, msg: 'ok' };
}

function intervalo_(plano) {
  if (plano === 'hora') return 65 * 60e3;
  if (plano === 'diario') return 24 * 3600e3 + 10 * 60e3;
  return 7 * 24 * 3600e3 + 15 * 60e3;
}

/** Último horário em que o Mais Controle gerou os dados (BRT = UTC−3). */
function ultimaAtualizacaoErp_(plano, agora) {
  const d = new Date(agora);
  if (plano === 'hora') { d.setUTCMinutes(0, 0, 0); return d.getTime(); }
  if (plano === 'diario') { d.setUTCHours(6, 0, 0, 0); if (d.getTime() > agora) d.setUTCDate(d.getUTCDate() - 1); return d.getTime(); }
  d.setUTCHours(10, 0, 0, 0); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); if (d.getTime() > agora) d.setUTCDate(d.getUTCDate() - 7);
  return d.getTime();
}
function isoBrt_(ms) { return Utilities.formatDate(new Date(ms), 'America/Sao_Paulo', 'yyyy-MM-dd'); }

/* ======================= DRIVE ======================= */

const CACHE_ = {};
function pasta_() {
  const P = PropertiesService.getScriptProperties(), id = P.getProperty('PASTA_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(PASTA_DRIVE); P.setProperty('PASTA_ID', f.getId()); return f;
}
function salvarCsv_(tabela, csv) {
  const nome = tabela + '_' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd_HHmm') + '.csv';
  const f = pasta_().createFile(nome, csv, MimeType.CSV);
  PropertiesService.getScriptProperties().setProperty('ARQ_' + tabela, f.getId());
}
function csvSalvo_(tabela) {
  if (CACHE_[tabela]) return CACHE_[tabela];
  const P = PropertiesService.getScriptProperties();
  const id = P.getProperty('ARQ_' + tabela) || (tabela === T_LANC ? P.getProperty('ULT_ARQUIVO') : null);  // ULT_ARQUIVO = Rev07.1
  if (!id) return null;
  return (CACHE_[tabela] = DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8'));
}

/* ======================= LEITURA ======================= */

function norm_(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim(); }

function lerCsv_(csv) {
  csv = String(csv).replace(/^﻿/, '');
  const l1 = csv.split(/\r?\n/, 1)[0] || '';
  const sep = (l1.split(';').length >= l1.split(',').length) ? ';' : ',';
  const m = Utilities.parseCsv(csv, sep);
  const cab = (m[0] || []).map(c => String(c).trim());
  return { cab, cabN: cab.map(norm_), linhas: m.slice(1).filter(r => r.some(c => String(c).trim())) };
}

function achar_(h, inc, exc) { for (const re of inc) { const i = h.findIndex(x => re.test(x) && !(exc && exc.test(x))); if (i >= 0) return i; } return -1; }

function mapaLanc_(h) {
  return {
    id: achar_(h, [/^id lancamento$/, /^id$/]),
    obraId: achar_(h, [/^id obra$/]),
    cc: achar_(h, [/centro de custo/]),
    pagoA: achar_(h, [/^fornecedor/, /pago a/, /favorecido/]),
    desc: achar_(h, [/^descricao/, /descri/]),
    doc: achar_(h, [/numero documento/, /documento/]),
    venc: achar_(h, [/^data vencimento/]),
    comp: achar_(h, [/^data competencia/]),
    dlanc: achar_(h, [/^data lancamento/]),
    total: achar_(h, [/^valor total/]),
    vparc: achar_(h, [/^valor parcela/]),
    parc: achar_(h, [/numero parcela/, /^parcela/]),
    cat: achar_(h, [/^categoria/]),
    cond: achar_(h, [/condicao/]),
    ix: achar_(h, [/indice item orcamento/, /^indice/])
  };
}
function mapaObras_(h) {
  return { id: achar_(h, [/^id obra$/, /^id$/]), nome: achar_(h, [/^nome obra$/, /^nome$/, /^obra$/, /^nome/, /^titulo/, /^descricao/, /apelido/], /id|cliente|responsavel|engenheiro/) };
}
function mapaItens_(h) {
  return { obraId: achar_(h, [/^id obra$/]), ix: achar_(h, [/^indice item$/, /^indice$/, /^indice/]), desc: achar_(h, [/^descricao item$/, /^descricao$/, /^nome item$/, /^nome$/, /^descri/, /^item$/], /unidade|tipo|id/) };
}

function numero_(v) {
  let s = String(v == null ? '' : v).trim().replace(/\s|R\$/g, ''); if (!s) return 0;
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const x = parseFloat(s); return isFinite(x) ? x : 0;
}
function dataIso_(v) {
  const s = String(v == null ? '' : v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}
function topo_(ix) { return String(ix || '').trim().split('.')[0]; }

/* ======================= PROCESSAMENTO ======================= */

function processar_(dataRef, lidoEm) {
  const csvL = csvSalvo_(T_LANC);
  if (!csvL) throw new Error('CSV de lançamentos não encontrado. Rode testar().');
  const L = lerCsv_(csvL), M = mapaLanc_(L.cabN), avisos = [];
  if (M.obraId < 0) throw new Error('Coluna id_obra não encontrada. Rode diagnostico().');
  const hoje = isoBrt_(Date.now());

  // nomes das obras
  const nomeObra = {};
  const csvO = csvSalvo_(T_OBRAS);
  if (csvO) { const O = lerCsv_(csvO), mo = mapaObras_(O.cabN); if (mo.id >= 0 && mo.nome >= 0) O.linhas.forEach(r => { nomeObra[String(r[mo.id]).trim()] = String(r[mo.nome]).trim(); }); else avisos.push('Tabela de obras sem colunas id/nome reconhecidas.'); }
  else avisos.push('Tabela de obras não baixada: obras identificadas pelo centro de custo.');

  // nomes das etapas (id_obra|índice → nome normalizado)
  const nomeIx = {}, obraComOrc = {};
  const csvI = csvSalvo_(T_ITENS);
  if (csvI) { const I = lerCsv_(csvI), mi = mapaItens_(I.cabN); if (mi.obraId >= 0 && mi.ix >= 0 && mi.desc >= 0) I.linhas.forEach(r => { const ob = String(r[mi.obraId]).trim(); nomeIx[ob + '|' + String(r[mi.ix]).trim()] = norm_(r[mi.desc]); obraComOrc[ob] = 1; }); else avisos.push('Tabela de orçamentos sem colunas id_obra/índice/descrição reconhecidas.'); }
  else avisos.push('Tabela de orçamentos não baixada: etapa escolhida no app.');

  const cel = (r, k) => (M[k] >= 0 ? String(r[M[k]] == null ? '' : r[M[k]]).trim() : '');
  const porObra = {};
  let lidas = 0, aceitas = 0, futuras = 0;
  const admPorObra = {}, gastoObra = {};
  let admLinhas = 0;
  L.linhas.forEach(r => {
    lidas++;
    const ob = cel(r, 'obraId'); if (!ob) return;
    const ix = cel(r, 'ix'), top = topo_(ix);
    const g = porObra[ob] = porObra[ob] || { rows: [], cc: {}, etapas: {}, filtrada: !!obraComOrc[ob] };
    const cc = cel(r, 'cc'); if (cc) g.cc[cc] = (g.cc[cc] || 0) + 1;
    const data = dataIso_(cel(r, 'venc')) || dataIso_(cel(r, 'comp')) || dataIso_(cel(r, 'dlanc'));
    const vp = Math.abs(numero_(cel(r, 'vparc'))), vt = Math.abs(numero_(cel(r, 'total')));
    const valor = Math.round((vp > 0 ? vp : vt) * 100) / 100;
    if (!data || !valor) return;
    if (data <= hoje) { const dn = norm_(cel(r, 'desc')), cn = norm_(cel(r, 'cat'));   // gasto total pago (para o aporte da semana), sem a compra do lote
      if (!((RM2_LOTE_RE.test(dn) || RM2_LOTE_RE.test(cn)) && !RM2_LOTE_OBRA_RE.test(dn))) gastoObra[ob] = Math.round(((gastoObra[ob] || 0) + valor) * 100) / 100; }
    const parc = cel(r, 'parc');
    const id = (cel(r, 'id') || [data, valor, cel(r, 'desc')].join('|')) + (parc ? '-' + parc : '');
    const row = { id, data, valor, pagoA: cel(r, 'pagoA'), desc: cel(r, 'desc'), cat: cel(r, 'cat'), ix, parc };
    // taxa de administração: vai para cinza_adm (qualquer etapa) e nunca entra na empreita
    if (ADM_RE.test(norm_(row.desc))) {
      if (data > hoje) return;
      (admPorObra[ob] = admPorObra[ob] || []).push(row); admLinhas++; return;
    }
    if (g.filtrada) {
      const n1 = nomeIx[ob + '|' + top] || '', n2 = nomeIx[ob + '|' + ix] || '';
      if (!ETAPA_RE.test(n1) && !ETAPA_RE.test(n2)) return;
    }
    if (data > hoje) { futuras++; return; }    // parcela ainda não vencida: não conta como pago
    g.rows.push(row);
    const e = g.etapas[top] = g.etapas[top] || { nome: nomeIx[ob + '|' + top] || '', n: 0, soma: 0 }; e.n++; e.soma = Math.round((e.soma + valor) * 100) / 100;
    aceitas++;
  });
  const nomeDe = ob => { const g = porObra[ob] || { cc: {} }; const ccTop = Object.keys(g.cc).sort((a, b) => g.cc[b] - g.cc[a])[0] || ''; return nomeObra[ob] || ccTop || ('Obra ' + ob); };
  const docIdDe = ob => 'obra-' + String(ob).replace(/[^A-Za-z0-9_-]/g, '');

  const writes = [], ids = {};
  Object.keys(porObra).forEach(ob => {
    const g = porObra[ob]; if (!g.rows.length) return;
    const ccTop = Object.keys(g.cc).sort((a, b) => g.cc[b] - g.cc[a])[0] || '';
    const nome = nomeDe(ob);
    let rows = g.rows.sort((a, b) => a.data < b.data ? -1 : 1), json = JSON.stringify(rows);
    while (json.length > 900000 && rows.length > 1) { rows = rows.slice(Math.ceil(rows.length * 0.1)); json = JSON.stringify(rows); }
    if (rows.length < g.rows.length) avisos.push(nome + ': histórico cortado por tamanho.');
    const docId = docIdDe(ob);
    ids[docId] = 1;
    writes.push(docWrite_(docId, {
      obra: { stringValue: nome }, obraId: { stringValue: ob }, cc: { stringValue: ccTop },
      rows: { stringValue: json }, etapaFiltrada: { booleanValue: g.filtrada }, etapas: { stringValue: JSON.stringify(g.etapas) },
      syncedAt: { integerValue: String(lidoEm) }, dataRef: { stringValue: dataRef }
    }));
  });
  // taxa ADM por obra (mesmo id de documento do cinza_mc)
  const idsAdm = {};
  Object.keys(admPorObra).forEach(ob => {
    const rows = admPorObra[ob].sort((a, b) => a.data < b.data ? -1 : 1), docId = docIdDe(ob);
    idsAdm[docId] = 1;
    writes.push(docWrite_(docId, { obra: { stringValue: nomeDe(ob) }, obraId: { stringValue: ob }, rows: { stringValue: JSON.stringify(rows) },
      syncedAt: { integerValue: String(lidoEm) }, dataRef: { stringValue: dataRef } }, COLECAO_ADM));
  });
  // recebimentos (aportes do investidor) por obra, mesmo id de documento do cinza_mc
  const idsApo = {}; let recLinhas = 0, recApo = 0, recSemObra = 0, recSemObraV = 0;
  const csvR = csvSalvo_(T_REC);
  if (csvR) {
    const Rc = lerCsv_(csvR), h = Rc.cabN;
    const mr = { obraId: achar_(h, [/^id obra$/]), cc: achar_(h, [/centro de custo/, /^obra$/]),
      drec: achar_(h, [/data (de )?recebimento/, /data (de )?pagamento/, /data (da )?baixa/, /data liquidacao/]),
      venc: achar_(h, [/data (de )?vencimento/, /^data competencia/, /^data lancamento/, /^data/]),
      valor: achar_(h, [/valor recebido/, /total recebido/, /valor pago/, /valor parcela/, /^valor total/, /^valor/]),
      desc: achar_(h, [/^descricao/, /descri/, /historico/]), cliente: achar_(h, [/^cliente/, /pagador/, /^nome cliente/]),
      cat: achar_(h, [/^natureza/, /^categoria/]), id: achar_(h, [/^id faturamento$/, /^id recebimento$/, /^id lancamento$/, /^id$/]), parc: achar_(h, [/numero parcela/, /^parcela/]) };
    if (mr.obraId < 0 || mr.valor < 0) avisos.push('Recebimentos sem colunas id_obra/valor reconhecidas: rode diagnostico().');
    else {
      const c = (r, k) => (mr[k] >= 0 ? String(r[mr[k]] == null ? '' : r[mr[k]]).trim() : '');
      const porObraR = {}, semObra = [];
      Rc.linhas.forEach(r => {
        const ob = c(r, 'obraId');
        const dRec = dataIso_(c(r, 'drec'));
        if (mr.drec >= 0 && !dRec) return;                       // ainda não recebido
        const data = dRec || dataIso_(c(r, 'venc')); if (!data || data > hoje) return;
        const valor = Math.round(Math.abs(numero_(c(r, 'valor'))) * 100) / 100; if (!valor) return;
        const desc = c(r, 'desc'), parc = c(r, 'parc');
        if (!ob) {                                                 // sem obra: só interessa se for aporte (vai para o aviso do app)
          if (ehAporte_(c(r, 'cat'), desc)) semObra.push({ id: c(r, 'id'), data, valor, desc, cliente: c(r, 'cliente'), cat: c(r, 'cat'), cc: c(r, 'cc') });
          return;
        }
        (porObraR[ob] = porObraR[ob] || []).push({ id: (c(r, 'id') || [data, valor, desc].join('|')) + (parc ? '-' + parc : ''), data, valor, desc, cliente: c(r, 'cliente'), cat: c(r, 'cat') });
        recLinhas++; if (ehAporte_(c(r, 'cat'), desc)) recApo++;
      });
      Object.keys(Object.assign({}, gastoObra, porObraR)).forEach(ob => {
        const rows = (porObraR[ob] || []).sort((a, b) => a.data < b.data ? -1 : 1), docId = docIdDe(ob);
        idsApo[docId] = 1;
        writes.push(docWrite_(docId, { obra: { stringValue: nomeDe(ob) }, obraId: { stringValue: ob }, rows: { stringValue: JSON.stringify(rows) },
          gasto: { doubleValue: gastoObra[ob] || 0 }, gastoAte: { stringValue: hoje },
          syncedAt: { integerValue: String(lidoEm) }, dataRef: { stringValue: dataRef } }, COLECAO_APO));
      });
      listarDocs_(COLECAO_APO).forEach(n => { const id = n.split('/').pop(); if (id[0] !== '_' && !idsApo[id]) writes.push({ delete: n }); });
      semObra.sort((a, b) => a.data < b.data ? -1 : 1);
      writes.push(docWrite_('_semobra', { rows: { stringValue: JSON.stringify(semObra) }, syncedAt: { integerValue: String(lidoEm) }, dataRef: { stringValue: dataRef } }, COLECAO_APO));
      recSemObra = semObra.length; recSemObraV = semObra.reduce((a, x) => a + x.valor, 0);
    }
  } else avisos.push('Tabela de recebimentos ainda não baixada: aportes só pela planilha importada no app.');

  // remove documentos antigos (ex.: "sem-obra" da Rev07.1); documentos que começam com "_" (meta, config) ficam
  listarDocs_(COLECAO).forEach(n => { const id = n.split('/').pop(); if (id[0] !== '_' && !ids[id]) writes.push({ delete: n }); });
  listarDocs_(COLECAO_ADM).forEach(n => { const id = n.split('/').pop(); if (id[0] !== '_' && !idsAdm[id]) writes.push({ delete: n }); });
  for (let i = 0; i < writes.length; i += 400) commit_(writes.slice(i, i + 400));

  const nFiltr = Object.keys(porObra).filter(o => porObra[o].filtrada && porObra[o].rows.length).length;
  gravarMeta_({ colunas: L.cab, mapa: M, linhasLidas: lidas, linhasGravadas: aceitas, parcelasFuturas: futuras, taxaAdmLinhas: admLinhas, taxaAdmObras: Object.keys(idsAdm).length, recebimentos: recLinhas, aportes: recApo, aportesObras: Object.keys(idsApo).length, obras: Object.keys(ids).length, obrasComEtapaFiltrada: nFiltr, avisos, dataRef, em: lidoEm });
  Logger.log('OK: %s linhas lidas · %s gravadas (%s parcelas futuras fora) · %s obras (%s com etapa Mão de obra filtrada pelo orçamento). Dados do ERP até %s.', lidas, aceitas, futuras, Object.keys(ids).length, nFiltr, dataRef);
  Logger.log('Taxa ADM: %s pagamentos em %s obras (coleção %s).', admLinhas, Object.keys(idsAdm).length, COLECAO_ADM);
  Logger.log('Recebimentos: %s linhas (%s aportes pela natureza/descrição) em %s obras (coleção %s).', recLinhas, recApo, Object.keys(idsApo).length, COLECAO_APO);
  if (recSemObra) Logger.log('AVISO: %s aportes SEM OBRA no Mais Controle (R$ %s): não entram em nenhuma obra. Rode listarParaConferir().', recSemObra, recSemObraV.toFixed(2));
  avisos.forEach(a => Logger.log('AVISO: ' + a));
  try { calcularRm2_(lidoEm, false); } catch (e) { Logger.log('AVISO: R$/m² não calculado (%s).', e.message); }
}

/* ===================== R$/m² DAS OBRAS FINALIZADAS (Rev12) ===================== */
const RM2_OBRAS_PADRAO = 2;                                   // quantas obras finalizadas mais recentes entram na média
const RM2_FORA_RE = /at home|atena|apolo|jacaranda|(^|[^a-z])cper([^a-z]|$)/;   // fora da média do R$/m²: não é MCMV (obras da IS, Iago e Abadia entram no R$/m², só não no ritmo de aportes)
const RM2_REF_PADRAO = 'LANA 6;ABADIA 2;ABADIA 3;LANA 7;GOMES 4';   // referência escolhida pelo Iago em 18/12/2026 (propriedade RM2_REF substitui)
const RM2_DESDE = '2025-11-01';                                // só obras com pagamento a partir desta data
const RM2_LOTE_RE = /terreno|(^|[^a-z])lote([^a-z]|$)/;       // compra do lote/terreno: não é custo da obra (taxas lançadas na obra entram)
const RM2_LOTE_OBRA_RE = /limpeza|capina|rocagem|terraplen|aterro|muro|demarca|topograf|(^|[^a-z])art([^a-z]|$)/;   // serviço no lote é custo da obra
const RM2_FIM_RE = /finaliz|conclu|encerr|entreg/;            // status_obra que conta como finalizada
const INCC_SERIE = 192;                                       // INCC (FGV) mensal, série SGS do Banco Central

function rm2() { const r = calcularRm2_(Date.now(), true); if (r) Logger.log('JSON publicado: %s', JSON.stringify(r).slice(0, 1500)); }

/** Endereço público para o cronograma: devolve só o resumo do R$/m² (sem lançamentos). */
function doGet() {
  const j = PropertiesService.getScriptProperties().getProperty('RM2_JSON') || '{}';
  return ContentService.createTextOutput(j).setMimeType(ContentService.MimeType.JSON);
}

function calcularRm2_(lidoEm, verbose) {
  const csvL = csvSalvo_(T_LANC), csvO = csvSalvo_(T_OBRAS);
  if (!csvL || !csvO) { Logger.log('R$/m²: lançamentos ou obras ainda não baixados.'); return null; }
  const P = PropertiesService.getScriptProperties();
  const refTxt = P.getProperty('RM2_REF') == null ? RM2_REF_PADRAO : P.getProperty('RM2_REF');
  const refs = refTxt.split(';').map(x => norm_(x)).filter(Boolean);
  const ehRef = nome => refs.some(r => new RegExp('(^|[^a-z0-9])' + r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(norm_(nome)));
  const nObras = refs.length ? refs.length : Math.max(1, Number(P.getProperty('RM2_OBRAS')) || RM2_OBRAS_PADRAO);
  const hoje = isoBrt_(Date.now());
  // obras do Mais Controle: status, tipo e área
  const O = lerCsv_(csvO), ho = O.cabN, io = mapaObras_(ho);
  const iSt = achar_(ho, [/^status obra$/, /status|situacao/]), iTp = achar_(ho, [/^tipo obra$/]), iAr = achar_(ho, [/^area total$/, /^area/]), iUn = achar_(ho, [/unidade area/]);
  const obras = {}, stats = {}, tipos = {};
  O.linhas.forEach(r => {
    const id = String(r[io.id] == null ? '' : r[io.id]).trim(); if (!id) return;
    const st = iSt >= 0 ? String(r[iSt] || '').trim() : '', tp = iTp >= 0 ? String(r[iTp] || '').trim() : '';
    stats[st || '(vazio)'] = (stats[st || '(vazio)'] || 0) + 1; tipos[tp || '(vazio)'] = (tipos[tp || '(vazio)'] || 0) + 1;
    const un = iUn >= 0 ? norm_(r[iUn]) : '';
    obras[id] = { id, nome: String(r[io.nome] || '').trim(), status: st, tipo: tp, areaMc: (!un || /m/.test(un)) && iAr >= 0 ? numero_(r[iAr]) : 0 };
  });
  if (verbose) { Logger.log('status_obra no Mais Controle: %s', JSON.stringify(stats)); Logger.log('tipo_obra: %s', JSON.stringify(tipos)); }
  // custo por obra: todos os lançamentos (inclusive parcelas a vencer), menos a compra do lote
  const L = lerCsv_(csvL), M = mapaLanc_(L.cabN), cel = (r, k) => (M[k] >= 0 ? String(r[M[k]] == null ? '' : r[M[k]]).trim() : '');
  const cus = {};
  L.linhas.forEach(r => {
    const ob = cel(r, 'obraId'); if (!ob || !obras[ob]) return;
    const vp = Math.abs(numero_(cel(r, 'vparc'))), vt = Math.abs(numero_(cel(r, 'total'))), v = vp > 0 ? vp : vt; if (!v) return;
    const data = dataIso_(cel(r, 'venc')) || dataIso_(cel(r, 'comp')) || dataIso_(cel(r, 'dlanc'));
    const c = cus[ob] = cus[ob] || { total: 0, adm: 0, lote: 0, ult: '', loteDesc: {} };
    const d = norm_(cel(r, 'desc')), cat = norm_(cel(r, 'cat'));
    if ((RM2_LOTE_RE.test(d) || RM2_LOTE_RE.test(cat)) && !RM2_LOTE_OBRA_RE.test(d)) { c.lote += v; c.loteDesc[cel(r, 'desc')] = (c.loteDesc[cel(r, 'desc')] || 0) + v; return; }
    c.total += v; if (ADM_RE.test(d)) c.adm += v;
    if (data && data <= hoje && data > c.ult) c.ult = data;
  });
  // área e casas pelo app de medição (cinza_obras.mcObra = "obra-<id>")
  const app = {};
  lerColecao_('cinza_obras').forEach(o => {
    const mc = String(o.mcObra || '').replace(/^obra-/, ''); if (!mc) return;
    const casas = (o.casas || []).map(c => numero_(c && c.area)).filter(a => a > 0);
    if (casas.length) app[mc] = { area: casas.reduce((a, b) => a + b, 0), casas: casas.length, nome: o.nomeCurto || '' };
  });
  const fins = Object.keys(obras).map(id => obras[id]).filter(o => (refs.length ? ehRef(o.nome) : RM2_FIM_RE.test(norm_(o.status))) && cus[o.id] && cus[o.id].total > 0 && cus[o.id].ult >= RM2_DESDE)
    .filter(o => !RM2_FORA_RE.test(norm_(o.nome + ' ' + (app[o.id] ? app[o.id].nome : ''))))
    .map(o => { const c = cus[o.id], a = app[o.id];
      return { id: o.id, nome: o.nome, tipo: o.tipo, fim: c.ult, area: a ? a.area : o.areaMc, fonteArea: a ? 'app' : (o.areaMc ? 'Mais Controle' : ''), casas: a ? a.casas : 0,
        custo: c.total, adm: c.adm, lote: c.lote }; })
    .filter(o => o.area > 0 && o.fim)
    .sort((a, b) => a.fim < b.fim ? 1 : -1);
  const semArea = Object.keys(obras).filter(id => RM2_FIM_RE.test(norm_(obras[id].status)) && cus[id] && !(app[id] || obras[id].areaMc)).map(id => obras[id].nome);
  if (!fins.length) { Logger.log('R$/m²: nenhuma obra MCMV finalizada com área. Marque as obras como finalizadas no Mais Controle.%s', semArea.length ? ' Sem área: ' + semArea.join(', ') : ''); return null; }
  const usa = fins.slice(0, nObras);
  // INCC: fator do mês seguinte ao fim da obra até o último índice publicado
  let incc = [];
  try { const r = UrlFetchApp.fetch('https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + INCC_SERIE + '/dados?formato=json&dataInicial=01/01/' + (Number(hoje.slice(0, 4)) - 5) + '&dataFinal=' + hoje.split('-').reverse().join('/'), { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) incc = JSON.parse(r.getContentText()).map(x => ({ m: x.data.split('/').reverse().join('-').slice(0, 7), v: Number(String(x.valor).replace(',', '.')) })); } catch (e) {}
  const inccAte = incc.length ? incc[incc.length - 1].m : '';
  const r2 = x => Math.round(x * 100) / 100;
  usa.forEach(o => { const mf = o.fim.slice(0, 7); o.fator = incc.filter(x => x.m > mf).reduce((f, x) => f * (1 + x.v / 100), 1);
    o.rm2 = r2(o.custo / o.area); o.rm2SemAdm = r2((o.custo - o.adm) / o.area); o.rm2Incc = r2(o.rm2 * o.fator); o.rm2SemAdmIncc = r2(o.rm2SemAdm * o.fator); });
  const A = usa.reduce((s, o) => s + o.area, 0), soma = k => usa.reduce((s, o) => s + o[k] * o.area, 0) / A;
  const out = { em: lidoEm, obras: usa.map(o => ({ nome: o.nome, fim: o.fim, area: r2(o.area), fonteArea: o.fonteArea, casas: o.casas, rm2: o.rm2, rm2SemAdm: o.rm2SemAdm, rm2Incc: o.rm2Incc, rm2SemAdmIncc: o.rm2SemAdmIncc, fator: Math.round(o.fator * 10000) / 10000 })),
    media: { rm2: r2(soma('rm2')), rm2SemAdm: r2(soma('rm2SemAdm')), rm2Incc: r2(soma('rm2Incc')), rm2SemAdmIncc: r2(soma('rm2SemAdmIncc')) },
    n: nObras, inccAte, inccSerie: INCC_SERIE, candidatas: fins.slice(0, 8).map(o => o.nome + ' (' + o.fim + ')') };
  P.setProperty('RM2_JSON', JSON.stringify(out));
  commit_([docWrite_('_rm2', { json: { stringValue: JSON.stringify(out) }, em: { integerValue: String(lidoEm) } }, COLECAO_APO),
    { delete: 'projects/' + PROJETO_FIREBASE + '/databases/(default)/documents/cinza_config/rm2' }]);   // versão antiga ficava onde os engenheiros leem
  Logger.log('R$/m² (média das %s obras de referência, ponderada pela área): com ADM R$ %s · sem ADM R$ %s · corrigido INCC até %s: com ADM R$ %s · sem ADM R$ %s',
    usa.length, out.media.rm2, out.media.rm2SemAdm, inccAte || '(INCC indisponível)', out.media.rm2Incc, out.media.rm2SemAdmIncc);
  usa.forEach(o => Logger.log('  %s · fim %s · %s m² (%s) · custo R$ %s (ADM R$ %s · lote fora R$ %s) · R$/m² %s · sem ADM %s · INCC ×%s', o.nome, o.fim, r2(o.area), o.fonteArea, r2(o.custo), r2(o.adm), r2(o.lote), o.rm2, o.rm2SemAdm, o.fator.toFixed(4)));
  if (verbose) {
    Logger.log(refs.length ? 'Referência escolhida (RM2_REF): %s · encontradas: %s' : 'Finalizadas por data (as %s primeiras entram): %s', refs.length ? refTxt : nObras, out.candidatas.join(' · '));
    usa.forEach(o => { const ld = cus[o.id].loteDesc; if (Object.keys(ld).length) Logger.log('  lote fora em %s: %s', o.nome, JSON.stringify(ld).slice(0, 600)); });
    if (semArea.length) Logger.log('Finalizadas SEM área (cadastre no app ou no Mais Controle): %s', semArea.join(', '));
  }
  return out;
}

/** Gasto e aportes por dia de cada obra (somados por dia, sem descrição dos lançamentos), para recalibrar o cronograma. */
function exportarCurvas() {
  const csvL = csvSalvo_(T_LANC), csvO = csvSalvo_(T_OBRAS), csvR = csvSalvo_(T_REC);
  if (!csvL || !csvO) { Logger.log('Lançamentos ou obras ainda não baixados.'); return; }
  const O = lerCsv_(csvO), ho = O.cabN, io = mapaObras_(ho);
  const iSt = achar_(ho, [/^status obra$/]), iTp = achar_(ho, [/^tipo obra$/]), iAr = achar_(ho, [/^area total$/]);
  const ob = {};
  O.linhas.forEach(r => { const id = String(r[io.id] || '').trim(); if (id) ob[id] = { id, nome: String(r[io.nome] || '').trim(), status: iSt >= 0 ? String(r[iSt] || '') : '', tipo: iTp >= 0 ? String(r[iTp] || '') : '', areaMc: iAr >= 0 ? numero_(r[iAr]) : 0, dias: {}, apo: {} }; });
  lerColecao_('cinza_obras').forEach(o => { const mc = String(o.mcObra || '').replace(/^obra-/, ''); if (!ob[mc]) return;
    const ar = (o.casas || []).map(c => numero_(c && c.area)).filter(a => a > 0);
    ob[mc].app = { nome: o.nomeCurto || '', inicio: o.inicio || '', casas: ar.length, area: ar.reduce((a, b) => a + b, 0) }; });
  const L = lerCsv_(csvL), M = mapaLanc_(L.cabN), cel = (r, k) => (M[k] >= 0 ? String(r[M[k]] == null ? '' : r[M[k]]).trim() : '');
  const r2 = x => Math.round(x * 100) / 100;
  L.linhas.forEach(r => {
    const o = ob[cel(r, 'obraId')]; if (!o) return;
    const vp = Math.abs(numero_(cel(r, 'vparc'))), vt = Math.abs(numero_(cel(r, 'total'))), v = vp > 0 ? vp : vt; if (!v) return;
    const data = dataIso_(cel(r, 'venc')) || dataIso_(cel(r, 'comp')) || dataIso_(cel(r, 'dlanc')); if (!data) return;
    const d = norm_(cel(r, 'desc')), cat = norm_(cel(r, 'cat')), x = o.dias[data] = o.dias[data] || [0, 0, 0, 0];   // [obra, taxa ADM, lote, mão de obra]
    if ((RM2_LOTE_RE.test(d) || RM2_LOTE_RE.test(cat)) && !RM2_LOTE_OBRA_RE.test(d)) x[2] = r2(x[2] + v); else if (ADM_RE.test(d)) x[1] = r2(x[1] + v); else { x[0] = r2(x[0] + v); if (/mao de obra|empreit/.test(cat + ' ' + d)) x[3] = r2(x[3] + v); }
  });
  if (csvR) { const R = lerCsv_(csvR), h = R.cabN, ix = re => achar_(h, [re]);
    const i = { ob: ix(/^id obra$/), d: ix(/data recebimento/), v: ix(/valor recebido/), desc: ix(/^descricao/), nat: ix(/^natureza/) };
    R.linhas.forEach(r => { const o = ob[String(r[i.ob] || '').trim()]; if (!o) return; const data = dataIso_(r[i.d]); const v = Math.abs(numero_(r[i.v])); if (!data || !v) return;
      const x = o.apo[data] = o.apo[data] || [0, 0, 0];   // [aporte, retirada, outras entradas]
      if (ehAporte_(r[i.nat], r[i.desc])) x[0] = r2(x[0] + v); else if (ehRetirada_(r[i.nat], r[i.desc])) x[1] = r2(x[1] + v); else x[2] = r2(x[2] + v); }); }
  const lista = Object.keys(ob).map(k => ob[k]).filter(o => Object.keys(o.dias).length);
  const f = pasta_().createFile('Curvas das obras ' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd') + '.json', JSON.stringify({ em: Date.now(), colunasDias: ['obra', 'taxaAdm', 'lote', 'maoDeObra'], colunasAportes: ['aporte', 'retirada', 'outras'], obras: lista }), MimeType.PLAIN_TEXT);
  Logger.log('%s obras exportadas (%s finalizadas). Arquivo: %s', lista.length, lista.filter(o => RM2_FIM_RE.test(norm_(o.status))).length, f.getUrl());
}

/** Rev13.4 · Levantamento das etapas finais (pedido do Iago em 18/12/2026), só leitura: não grava nada no app.
 *  Etapa 1 = obra bruta até a pintura + documentação da Caixa (gato de energia, louças e acabamentos para a vistoria).
 *  Etapa 2 = depois da vistoria/venda: elétrica final (~R$ 1.800/casa + R$ 500 do eletricista) e arremates.
 *  Para cada obra finalizada recente: datas do gato, da 1ª vistoria e do último pagamento (semanas desde o início
 *  real = 3% do custo pago), quanto foi pago depois da vistoria (total e por casa) e por tipo. Lista as linhas no Drive. */
const ETAPA_RE_ = {
  gato: /(^|[^a-z])gato([^a-z]|$)|provisori/,
  vistoria: /vistoria/,
  doc: /habite|averba|(^|[^a-z])cnd([^a-z]|$)|(^|[^a-z])iss([^a-z]|$)|cartorio|alvara|certidao|(^|[^a-z])cno([^a-z]|$)|(^|[^a-z])inss([^a-z]|$)|baixa de obra|engenharia caixa|taxa caixa/,
  eletrica: /eletric|fiacao|(^|[^a-z])fio([^a-z]|$)|(^|[^a-z])fios([^a-z]|$)|cabo|disjunt|tomada|interruptor|luminari|lampada|quadro de (luz|distrib)|padrao de energia|(^|[^a-z])padrao([^a-z]|$)|medidor|equatorial|enel/,
  louca: /louca|vaso|bacia|torneira|lavatorio|tanque|chuveiro|(^|[^a-z])metais|espelho|ducha|cuba|sifao|engate/,
  acab: /arremate|acabament|limpeza final|limpeza da obra|retoque|silicone|rejunte|soleira|porta|fechadura|vidro|box|bancada|granito|pintura final|textura/
};
const ETAPA_CASAS_ = { 'LANA 7': 3, 'OSCAR 2': 3 };   // correções informadas pelo Iago
function levantarEtapasFinais() {
  const csvL = csvSalvo_(T_LANC), csvO = csvSalvo_(T_OBRAS);
  if (!csvL || !csvO) { Logger.log('Lançamentos ou obras ainda não baixados: rode reprocessar() antes.'); return; }
  const hoje = isoBrt_(Date.now());
  const O = lerCsv_(csvO), ho = O.cabN, io = mapaObras_(ho);
  const iSt = achar_(ho, [/^status obra$/, /status|situacao/]), iTp = achar_(ho, [/^tipo obra$/]), iAr = achar_(ho, [/^area total$/, /^area/]);
  const ob = {};
  O.linhas.forEach(r => { const id = String(r[io.id] || '').trim(); if (!id) return;
    ob[id] = { id, nome: String(r[io.nome] || '').trim(), status: iSt >= 0 ? String(r[iSt] || '') : '', tipo: iTp >= 0 ? String(r[iTp] || '') : '', areaMc: iAr >= 0 ? numero_(r[iAr]) : 0, ls: [] }; });
  lerColecao_('cinza_obras').forEach(o => { const mc = String(o.mcObra || '').replace(/^obra-/, ''); if (ob[mc]) ob[mc].casasApp = (o.casas || []).length; });
  const L = lerCsv_(csvL), M = mapaLanc_(L.cabN), cel = (r, k) => (M[k] >= 0 ? String(r[M[k]] == null ? '' : r[M[k]]).trim() : '');
  L.linhas.forEach(r => {
    const o = ob[cel(r, 'obraId')]; if (!o) return;
    const vp = Math.abs(numero_(cel(r, 'vparc'))), vt = Math.abs(numero_(cel(r, 'total'))), v = vp > 0 ? vp : vt; if (!v) return;
    const data = dataIso_(cel(r, 'venc')) || dataIso_(cel(r, 'comp')) || dataIso_(cel(r, 'dlanc')); if (!data || data > hoje) return;
    const desc = cel(r, 'desc'), d = norm_(desc), cat = norm_(cel(r, 'cat')), forn = cel(r, 'pagoA');
    if ((RM2_LOTE_RE.test(d) || RM2_LOTE_RE.test(cat)) && !RM2_LOTE_OBRA_RE.test(d)) return;   // compra do lote fora
    if (ADM_RE.test(d)) return;                                                              // taxa ADM fora
    const txt = d + ' ' + norm_(forn) + ' ' + cat;
    const tipo = ['gato', 'vistoria', 'doc', 'eletrica', 'louca', 'acab'].find(k => ETAPA_RE_[k].test(txt)) || 'outros';
    o.ls.push({ data, v, desc, forn, cat: cel(r, 'cat'), tipo });
  });
  const sel = Object.keys(ob).map(k => ob[k]).filter(o => {
    if (!o.ls.length || RM2_FORA_RE.test(norm_(o.nome))) return false;
    const fim = RM2_FIM_RE.test(norm_(o.status)) || RM2_REF_PADRAO.split(';').some(x => norm_(o.nome).indexOf(norm_(x)) >= 0);
    const ult = o.ls.reduce((m, x) => x.data > m ? x.data : m, '');
    return fim && ult >= '2025-06-01';
  });
  const brl = x => 'R$ ' + Math.round(x).toLocaleString('pt-BR'), sem = (a, b) => (Math.round((new Date(b) - new Date(a)) / 864e5 / 7 * 10) / 10);
  const linhas = [['obra', 'casas', 'etapa', 'tipo', 'data', 'semana', 'valor', 'descricao', 'fornecedor', 'categoria'].join(';')];
  const res = [];
  Logger.log('Levantamento das etapas finais · %s obras finalizadas (pagamentos desde 06/2025, sem lote e sem taxa ADM)', sel.length);
  sel.forEach(o => {
    o.ls.sort((a, b) => a.data < b.data ? -1 : 1);
    const tot = o.ls.reduce((s, x) => s + x.v, 0); let c = 0, ini = o.ls[0].data;
    for (const x of o.ls) { c += x.v; if (c >= 0.03 * tot) { ini = x.data; break; } }
    const casasNome = Object.keys(ETAPA_CASAS_).find(k => norm_(o.nome).indexOf(norm_(k)) >= 0);
    const casas = casasNome ? ETAPA_CASAS_[casasNome] : (o.casasApp || Math.max(1, Math.round((o.areaMc || 140) / 70)));
    const gato = o.ls.find(x => x.tipo === 'gato'), vist = o.ls.find(x => x.tipo === 'vistoria'), ult = o.ls[o.ls.length - 1].data;
    const corte = vist ? vist.data : null;
    const pos = corte ? o.ls.filter(x => x.data > corte) : [];
    const vPos = pos.reduce((s, x) => s + x.v, 0), porTipo = {};
    pos.forEach(x => porTipo[x.tipo] = (porTipo[x.tipo] || 0) + x.v);
    const eleTot = o.ls.filter(x => x.tipo === 'eletrica').reduce((s, x) => s + x.v, 0);
    const r = { nome: o.nome, casas, tot, ini, gato: gato && gato.data, vist: corte, ult, vPos, porCasa: vPos / casas, eletPos: (porTipo.eletrica || 0) / casas, semVist: corte ? sem(ini, corte) : null, semUlt: sem(ini, ult) };
    res.push(r);
    Logger.log('%s · %s casa(s) · custo %s · início real %s', o.nome, casas, brl(tot), ini);
    Logger.log('   gato: %s · 1ª vistoria: %s · último pagamento: %s (semana %s)', gato ? gato.data + ' (semana ' + sem(ini, gato.data) + ')' : 'não achado',
      corte ? corte + ' (semana ' + r.semVist + ')' : 'não achada', ult, r.semUlt);
    if (corte) Logger.log('   depois da vistoria: %s (%s do custo) = %s/casa · %s pagamentos · por tipo: %s', brl(vPos), (vPos / tot * 100).toFixed(1) + '%', brl(vPos / casas), pos.length,
      Object.keys(porTipo).map(k => k + ' ' + brl(porTipo[k])).join(', '));
    Logger.log('   elétrica na obra toda: %s (%s/casa)', brl(eleTot), brl(eleTot / casas));
    o.ls.forEach(x => { if (x.tipo === 'outros' && !(corte && x.data > corte)) return;
      linhas.push([o.nome, casas, corte && x.data > corte ? '2 depois da vistoria' : '1 obra e documentação', x.tipo, x.data, sem(ini, x.data), String(Math.round(x.v * 100) / 100).replace('.', ','),
        x.desc.replace(/;/g, ','), x.forn.replace(/;/g, ','), x.cat.replace(/;/g, ',')].join(';')); });
  });
  const comV = res.filter(r => r.vist);
  if (comV.length) {
    const med = a => { const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
    Logger.log('RESUMO (%s obras com vistoria achada): depois da vistoria, mediana %s/casa (%s do custo) · elétrica depois da vistoria mediana %s/casa · vistoria na semana %s (mediana) · último pagamento na semana %s (mediana)',
      comV.length, brl(med(comV.map(r => r.porCasa))), (med(comV.map(r => r.vPos / r.tot)) * 100).toFixed(1) + '%', brl(med(comV.map(r => r.eletPos))), med(comV.map(r => r.semVist)), med(comV.map(r => r.semUlt)));
  } else Logger.log('Nenhuma obra com "vistoria" na descrição: me mande o arquivo do Drive para eu achar o termo usado.');
  const f = pasta_().createFile('Etapas finais das obras ' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd') + '.csv', '\uFEFF' + linhas.join('\n'), MimeType.CSV);
  Logger.log('Linhas classificadas (gato, vistoria, documentação, elétrica, louças, acabamentos e tudo depois da vistoria): %s', f.getUrl());
}

/** Lê uma coleção inteira do Firestore e converte os campos para objetos JS. */
function lerColecao_(col) {
  const out = []; let tok = '';
  do {
    const r = UrlFetchApp.fetch(FS_ + '/' + col + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
    if (r.getResponseCode() !== 200) return out;
    const j = JSON.parse(r.getContentText() || '{}');
    (j.documents || []).forEach(d => { const o = fsObj_(d.fields || {}); o._id = d.name.split('/').pop(); out.push(o); });
    tok = j.nextPageToken || '';
  } while (tok);
  return out;
}
function fsObj_(f) { const o = {}; Object.keys(f).forEach(k => { o[k] = fsVal_(f[k]); }); return o; }
function fsVal_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue; if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue; if ('nullValue' in v) return null; if ('timestampValue' in v) return v.timestampValue;
  if ('mapValue' in v) return fsObj_(v.mapValue.fields || {}); if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsVal_);
  return null;
}

/* ======================= FIRESTORE (REST) ======================= */
// Usa o login Google de quem instalou o script (dono do projeto Firebase). Não precisa de chave.

const FS_ = 'https://firestore.googleapis.com/v1/projects/' + PROJETO_FIREBASE + '/databases/(default)/documents';
function docWrite_(id, fields, col) { return { update: { name: 'projects/' + PROJETO_FIREBASE + '/databases/(default)/documents/' + (col || COLECAO) + '/' + id, fields } }; }

function commit_(writes) {
  if (!writes.length) return;
  const r = UrlFetchApp.fetch(FS_ + ':commit', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, payload: JSON.stringify({ writes }) });
  if (r.getResponseCode() !== 200) throw new Error('Firestore ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 400));
}

function listarDocs_(col) {
  const out = []; let tok = '';
  do {
    const r = UrlFetchApp.fetch(FS_ + '/' + (col || COLECAO) + '?pageSize=300&mask.fieldPaths=obra' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
    if (r.getResponseCode() !== 200) return out;
    const j = JSON.parse(r.getContentText() || '{}'); (j.documents || []).forEach(d => out.push(d.name)); tok = j.nextPageToken || '';
  } while (tok);
  return out;
}

function gravarMeta_(meta) { commit_([docWrite_('_meta', { json: { stringValue: JSON.stringify(meta) }, em: { integerValue: String(meta.em || Date.now()) } })]); }
