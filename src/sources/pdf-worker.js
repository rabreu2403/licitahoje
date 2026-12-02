'use strict';
// Thread que lê o texto de um PDF (ver ./pdf-texto.js). Recebe os bytes por mensagem e devolve { ok, texto } ou { ok: false, erro }.
const { parentPort, workerData } = require('worker_threads');
const { textoDoPdfAqui } = require('./pdf-texto');

parentPort.once('message', async (dados) => {
  try {
    const texto = await textoDoPdfAqui(dados, (workerData && workerData.opcoes) || {});
    parentPort.postMessage({ ok: true, texto });
  } catch (e) {
    parentPort.postMessage({ ok: false, erro: String((e && e.message) || e) });
  }
});
