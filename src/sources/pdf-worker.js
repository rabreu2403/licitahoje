'use strict';
// Thread que lê o texto de um PDF (ver ./pdf-texto.js). Recebe os bytes por mensagem e devolve { ok, texto } ou { ok: false, erro }.
const { parentPort, workerData } = require('worker_threads');
// Com workerData.separar, devolve { temTexto, avisos } (os avisos já separados) em vez do texto inteiro.
const { textoDoPdfAqui, separarAqui } = require('./pdf-texto');

parentPort.once('message', async (dados) => {
  try {
    const { opcoes = {}, separar = null } = workerData || {};
    const texto = textoDoPdfAqui(dados, opcoes);
    const resultado = separar ? await separarAqui(texto, separar.base) : await texto;
    parentPort.postMessage({ ok: true, resultado });
  } catch (e) {
    parentPort.postMessage({ ok: false, erro: String((e && e.message) || e) });
  }
});
