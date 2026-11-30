/**
 * Mais Controle → Medição do Cinza (IS Engenharia)
 * Rev07.1 · 30/11/2026 (escopo do Drive completo; processa mesmo se o Drive falhar)
 *
 * Lê a tabela de Lançamentos da "API para Relatórios" do Mais Controle (CSV, login e senha),
 * guarda o CSV bruto no Drive e grava no Firestore (coleção cinza_mc) os lançamentos da
 * etapa "Mão de obra", um documento por obra. O app medicao-cinza.html lê essa coleção.
 *
 * Funções para rodar à mão (menu Executar):
 *   testar()        → primeira execução: consulta a API (gasta a cota da semana), salva e processa
 *   instalar()      → cria o gatilho de hora em hora (só consulta a API quando a cota renovou)
 *   reprocessar()   → reprocessa o último CSV salvo no Drive, SEM consultar a API
 *   diagnostico()   → mostra no log as colunas do último CSV e como foram lidas (sem valores)
 *
 * Propriedades do script (Configurações do projeto → Propriedades do script):
 *   MC_USUARIO  e-mail da credencial da API (tela Integração do Mais Controle)
 *   MC_SENHA    senha da credencial
 *   PLANO       semanal | diario | hora   (padrão: semanal = API gratuita)
 */

const PROJETO_FIREBASE = 'is-lote-pagamentos';
const COLECAO = 'cinza_mc';
const API = 'https://api-clientes.maiscontroleerp.com.br/data-exports/';
const TABELA = 'lancamentos';
const PASTA_DRIVE = 'Mais Controle API';
const ETAPA_RE = /mao de obra/;          // etapa/item do orçamento que entra na empreita

/* ======================= ROTINAS ======================= */

function testar() { sincronizar_(true); }

function sincronizar() { sincronizar_(false); }   // chamada pelo gatilho

function reprocessar() {
  const csv = ultimoCsv_();
  if (!csv) throw new Error('Nenhum CSV salvo no Drive ainda. Rode testar() primeiro.');
  const P = PropertiesService.getScriptProperties();
  processar_(csv, P.getProperty('DATA_REF') || '', Number(P.getProperty('LIDO_EM') || Date.now()));
}

function diagnostico() {
  const csv = ultimoCsv_();
  if (!csv) { Logger.log('Nenhum CSV salvo ainda.'); return; }
  const t = lerCsv_(csv);
  Logger.log('Colunas (%s): %s', t.cab.length, t.cab.join(' | '));
  Logger.log('Mapeamento: %s', JSON.stringify(mapear_(t.cabN)));
  Logger.log('Linhas: %s', t.linhas.length);
}

function instalar() {
  ScriptApp.getProjectTriggers().forEach(g => { if (g.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(g); });
  ScriptApp.newTrigger('sincronizar').timeBased().everyHours(1).create();
  Logger.log('Gatilho criado: sincronizar() de hora em hora. A API só é consultada quando a cota do plano renova.');
}

/* ======================= COLETA ======================= */

function sincronizar_(forcar) {
  const P = PropertiesService.getScriptProperties();
  const user = P.getProperty('MC_USUARIO'), pass = P.getProperty('MC_SENHA');
  if (!user || !pass) throw new Error('Cadastre MC_USUARIO e MC_SENHA nas Propriedades do script.');
  const plano = (P.getProperty('PLANO') || 'semanal').toLowerCase();
  const agora = Date.now();
  const ultima = Number(P.getProperty('ULT_CONSULTA') || 0);
  const bloqueio = Number(P.getProperty('BLOQUEIO_ATE') || 0);
  const atualizacao = ultimaAtualizacaoErp_(plano, agora);    // quando o ERP gerou os dados mais novos

  if (!forcar) {
    if (agora < bloqueio) return;
    if (ultima && agora < ultima + intervalo_(plano)) return;  // cota ainda não renovou
    if (ultima && ultima >= atualizacao) return;               // não há dados novos desde a última leitura
  }

  const resp = UrlFetchApp.fetch(API + TABELA, {
    headers: { Authorization: 'Basic ' + Utilities.base64Encode(user + ':' + pass) },
    muteHttpExceptions: true
  });
  const cod = resp.getResponseCode();
  if (cod === 429) {
    P.setProperty('BLOQUEIO_ATE', String(agora + 6 * 3600e3));
    gravarMeta_({ erro: 'Mais Controle respondeu 429 (cota do plano esgotada). Nova tentativa em 6 h.', em: agora });
    Logger.log('429: cota esgotada. Nova tentativa em 6 h.');
    return;
  }
  if (cod === 401) throw new Error('401: login ou senha da API recusados. Confira MC_USUARIO e MC_SENHA.');
  if (cod !== 200) throw new Error('Mais Controle respondeu ' + cod + ': ' + resp.getContentText().slice(0, 300));

  let csv = resp.getContentText('UTF-8');
  if (csv.indexOf('�') >= 0) csv = resp.getContentText('ISO-8859-1');
  P.setProperty('ULT_CONSULTA', String(agora));
  P.deleteProperty('BLOQUEIO_ATE');

  const dataRef = isoBrt_(atualizacao);
  P.setProperty('DATA_REF', dataRef);
  P.setProperty('LIDO_EM', String(agora));
  // salva antes de processar; se o Drive falhar, processa assim mesmo (a cota já foi gasta)
  try { salvarCsv_(csv, agora); } catch (e) { Logger.log('AVISO: CSV não foi salvo no Drive (%s). Seguindo com o processamento.', e.message); }
  processar_(csv, dataRef, agora);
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
  if (plano === 'diario') { // 03:00 BRT = 06:00 UTC
    d.setUTCHours(6, 0, 0, 0); if (d.getTime() > agora) d.setUTCDate(d.getUTCDate() - 1); return d.getTime();
  }
  // semanal: domingo 07:00 BRT = domingo 10:00 UTC
  d.setUTCHours(10, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  if (d.getTime() > agora) d.setUTCDate(d.getUTCDate() - 7);
  return d.getTime();
}

function isoBrt_(ms) { return Utilities.formatDate(new Date(ms), 'America/Sao_Paulo', 'yyyy-MM-dd'); }

/* ======================= DRIVE ======================= */

function pasta_() {
  const P = PropertiesService.getScriptProperties();
  const id = P.getProperty('PASTA_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(PASTA_DRIVE);
  P.setProperty('PASTA_ID', f.getId());
  return f;
}

function salvarCsv_(csv, ms) {
  const nome = TABELA + '_' + Utilities.formatDate(new Date(ms), 'America/Sao_Paulo', 'yyyy-MM-dd_HHmm') + '.csv';
  const f = pasta_().createFile(nome, csv, MimeType.CSV);
  PropertiesService.getScriptProperties().setProperty('ULT_ARQUIVO', f.getId());
}

function ultimoCsv_() {
  const id = PropertiesService.getScriptProperties().getProperty('ULT_ARQUIVO');
  if (!id) return null;
  return DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8');
}

/* ======================= LEITURA DO CSV ======================= */

function norm_(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function lerCsv_(csv) {
  csv = csv.replace(/^﻿/, '');
  const l1 = csv.split(/\r?\n/, 1)[0] || '';
  const sep = (l1.split(';').length >= l1.split(',').length) ? ';' : ',';
  const m = Utilities.parseCsv(csv, sep);
  let hi = m.findIndex(r => r.filter(c => String(c).trim()).length >= 3 && r.some(c => /data|valor/.test(norm_(c))));
  if (hi < 0) hi = 0;
  const cab = m[hi].map(c => String(c).trim());
  return { cab, cabN: cab.map(norm_), linhas: m.slice(hi + 1).filter(r => r.some(c => String(c).trim())) };
}

/** Acha cada campo pelo nome da coluna (tolerante a variações). -1 = não existe. */
function mapear_(h) {
  const ach = (inc, exc) => { for (const re of inc) { const i = h.findIndex(x => re.test(x) && !(exc && exc.test(x))); if (i >= 0) return i; } return -1; };
  return {
    data:   ach([/data.*(pagamento|pagto|baixa|quita|liquida)/, /^data$/, /^data (do )?lancamento/, /^data/], /venc|emiss|cadastr|criac|competencia/),
    dataAlt: ach([/^data/]),
    valor:  ach([/valor total/, /valor pago/, /valor (do )?lancamento/, /^valor$/, /^valor/], /juros|desconto|multa|orcad/),
    pagoA:  ach([/pago a/, /favorecido/, /fornecedor/, /credor/, /^contato/, /beneficiario/]),
    desc:   ach([/descri/, /historico/]),
    doc:    ach([/n\.? ?doc/, /documento/]),
    cat:    ach([/categoria/]),
    cond:   ach([/condi/]),
    obra:   ach([/^obra$/, /nome (da )?obra/, /^obra/, /obra$/, /centro de custo/], /etapa|item|id|codigo|cod\./),
    etapa:  ach([/etapa/, /^item/, /item (do )?orcamento/]),
    id:     ach([/^id$/, /^id /, /codigo (do )?lancamento/, /^codigo$/, /identificador/]),
    status: ach([/status/, /situa/]),
    tipo:   ach([/^tipo/, /natureza/, /operacao/])
  };
}

function numero_(v) {
  if (typeof v === 'number') return v;
  let s = String(v == null ? '' : v).trim().replace(/\s|R\$/g, '');
  if (!s) return 0;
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

function slug_(s) { return norm_(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'sem-nome'; }

function hash_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('').slice(0, 16);
}

/* ======================= PROCESSAMENTO ======================= */

function processar_(csv, dataRef, lidoEm) {
  const t = lerCsv_(csv), M = mapear_(t.cabN), avisos = [];
  const cel = (r, k) => (M[k] >= 0 ? String(r[M[k]] == null ? '' : r[M[k]]).trim() : '');
  if (M.obra < 0) avisos.push('Coluna de obra não encontrada: todos os lançamentos foram agrupados em "SEM OBRA".');
  if (M.etapa < 0) avisos.push('Coluna de etapa não encontrada: entraram todos os lançamentos, não só Mão de obra.');
  if (M.valor < 0 || (M.data < 0 && M.dataAlt < 0)) throw new Error('CSV sem coluna de data ou valor. Rode diagnostico() e mande as colunas.');

  const porObra = {}, vistos = {};
  let lidas = 0, aceitas = 0;
  t.linhas.forEach(r => {
    lidas++;
    if (M.tipo >= 0 && /receita|entrada|credito|recebimento/.test(norm_(cel(r, 'tipo')))) return;
    if (M.status >= 0 && /aberto|a pagar|pendente|previst|cancel|agendad/.test(norm_(cel(r, 'status')))) return;
    if (M.etapa >= 0 && !ETAPA_RE.test(norm_(cel(r, 'etapa')))) return;
    const data = dataIso_(cel(r, 'data')) || dataIso_(cel(r, 'dataAlt'));
    const valor = Math.round(Math.abs(numero_(cel(r, 'valor'))) * 100) / 100;
    if (!data || !valor) return;
    const obra = cel(r, 'obra') || 'SEM OBRA';
    const row = { data, valor, pagoA: cel(r, 'pagoA'), desc: cel(r, 'desc'), doc: cel(r, 'doc'), cat: cel(r, 'cat'), cond: cel(r, 'cond'), etapa: cel(r, 'etapa') };
    let id = cel(r, 'id');
    if (!id) { // sem id no CSV: chave estável pelo conteúdo (+ nº da repetição)
      const base = [obra, data, valor.toFixed(2), row.pagoA, row.desc, row.doc].join('|');
      vistos[base] = (vistos[base] || 0) + 1;
      id = hash_(base + '|' + vistos[base]);
    }
    row.id = id;
    (porObra[obra] = porObra[obra] || []).push(row);
    aceitas++;
  });

  const writes = Object.keys(porObra).map(obra => {
    let rows = porObra[obra].sort((a, b) => a.data < b.data ? -1 : 1), json = JSON.stringify(rows);
    while (json.length > 900000 && rows.length > 1) { rows = rows.slice(Math.ceil(rows.length * 0.1)); json = JSON.stringify(rows); }
    if (rows.length < porObra[obra].length) avisos.push(obra + ': histórico cortado por tamanho (ficaram os mais recentes).');
    return docWrite_(slug_(obra), { obra: { stringValue: obra }, rows: { stringValue: json }, syncedAt: { integerValue: String(lidoEm) }, dataRef: { stringValue: dataRef } });
  });
  for (let i = 0; i < writes.length; i += 400) commit_(writes.slice(i, i + 400));

  const meta = { tabela: TABELA, colunas: t.cab, mapa: M, linhasLidas: lidas, linhasMaoDeObra: aceitas, obras: Object.keys(porObra).length, avisos, dataRef, em: lidoEm };
  gravarMeta_(meta);
  Logger.log('OK: %s linhas lidas, %s de Mão de obra, %s obras gravadas em %s. Dados do ERP até %s.', lidas, aceitas, writes.length, COLECAO, dataRef);
  avisos.forEach(a => Logger.log('AVISO: ' + a));
}

/* ======================= FIRESTORE (REST) ======================= */
// Usa o login Google de quem instalou o script (dono do projeto Firebase). Não precisa de chave.

function docWrite_(id, fields) {
  return { update: { name: 'projects/' + PROJETO_FIREBASE + '/databases/(default)/documents/' + COLECAO + '/' + id, fields } };
}

function commit_(writes) {
  if (!writes.length) return;
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROJETO_FIREBASE + '/databases/(default)/documents:commit';
  const r = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ writes })
  });
  if (r.getResponseCode() !== 200) throw new Error('Firestore ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 400));
}

function gravarMeta_(meta) {
  commit_([docWrite_('_meta', { json: { stringValue: JSON.stringify(meta) }, em: { integerValue: String(meta.em || Date.now()) } })]);
}
