'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { avaliar, dica, FALHA_LOG } = require('../src/saude-fontes');

const H = 3600 * 1000;
const agora = Date.UTC(2026, 11, 1, 18, 0);
const em = (h) => new Date(agora - h * H).toISOString();
const op = { agora, intervaloMin: 60 };
const fonte = (x = {}) => ({ slug: 'pncp', nome: 'PNCP', tipo: 'pncp', ativo: true, config: {}, created_at: em(24 * 30), ...x });
const run = (h, status, recebidos = 10, mensagem = null) => ({ status, started_at: em(h), finished_at: em(h - 0.1), recebidos, mensagem });

test('fonte coletando normalmente não tem problema', () => {
  assert.strictEqual(avaliar(fonte({ ult_com_itens: em(1) }), [run(1, 'ok'), run(2, 'ok')], op), null);
});

test('fonte desativada e tipo plataforma ficam de fora', () => {
  assert.strictEqual(avaliar(fonte({ ativo: false }), [run(1, 'erro', 0, 'HTTP 500')], op), null);
  assert.strictEqual(avaliar(fonte({ tipo: 'plataforma' }), [], op), null);
});

test('última coleta com erro acende o aviso e conta as falhas seguidas', () => {
  const p = avaliar(fonte({ tipo: 'dou', ult_com_itens: em(5) }), [
    run(1, 'erro', 0, 'login no INLABS falhou (HTTP 401); confira INLABS_EMAIL e INLABS_SENHA'),
    run(2, 'interrompida', 0),
    run(3, 'erro', 0, 'login no INLABS falhou (HTTP 401)'),
    run(5, 'ok'),
  ], op);
  assert.strictEqual(p.nivel, 'erro');
  assert.strictEqual(p.titulo, 'Falhou nas últimas 2 coletas');
  assert.match(p.dica, /INLABS_EMAIL/);
});

test('coleta ok sem nada e com falhas no caminho é problema', () => {
  const p = avaliar(fonte({ ult_com_itens: em(2) }), [run(1, 'ok', 0, '[pncp] modalidade 6 falhou: HTTP 503')], op);
  assert.strictEqual(p.nivel, 'erro');
  assert.match(p.dica, /fora do ar/);
});

test('tempo demais sem licitações', () => {
  const runs = [run(1, 'ok', 0), run(2, 'ok', 0)];
  assert.strictEqual(avaliar(fonte({ ult_com_itens: em(20) }), runs, op), null);
  assert.strictEqual(avaliar(fonte({ ult_com_itens: em(30) }), runs, op).titulo, 'Sem licitações novas');
  // diários têm folga para fim de semana e feriado
  assert.strictEqual(avaliar(fonte({ tipo: 'doe', ult_com_itens: em(60) }), runs, op), null);
  // limite ajustável pela configuração da fonte
  assert.ok(avaliar(fonte({ tipo: 'doe', config: { alerta_horas: 48 }, ult_com_itens: em(60) }), runs, op));
});

test('fonte que nunca trouxe licitações', () => {
  const runs = [run(1, 'ok', 0)];
  assert.strictEqual(avaliar(fonte({ primeira_coleta: em(10) }), runs, op), null);
  assert.strictEqual(avaliar(fonte({ primeira_coleta: em(30) }), runs, op).titulo, 'Nunca trouxe licitações');
});

test('coleta parada ou travada', () => {
  assert.strictEqual(avaliar(fonte({ ult_com_itens: em(5) }), [run(5, 'ok')], op).titulo, 'Coleta parada');
  assert.strictEqual(avaliar(fonte({ ult_com_itens: em(5) }), [run(5, 'ok')], { agora, intervaloMin: 0 }), null);
  assert.strictEqual(avaliar(fonte({ ult_com_itens: em(5) }), [{ status: 'running', started_at: em(4) }, run(5, 'ok')], op).titulo, 'Coleta travada');
  assert.strictEqual(avaliar(fonte({ created_at: em(1) }), [], op), null);
});

test('dicas e falhas parciais do log', () => {
  assert.match(dica('HTTP 403 The requested URL was rejected'), /bloqueio/);
  assert.match(dica('INLABS sem credenciais: defina INLABS_EMAIL e INLABS_SENHA nos Secrets'), /Secrets/);
  assert.ok(FALHA_LOG.test('  [dou] 2026-12-01-DO3.zip falhou: HTTP 503'));
  assert.ok(FALHA_LOG.test('  [dou] INLABS_EMAIL/INLABS_SENHA não definidos; tentando a busca'));
  assert.ok(!FALHA_LOG.test('  [doe-sp] 700 publicações lidas, 100 avisos de licitação'));
});
