#!/usr/bin/env node
/* Gera data/feed.json: retrato do feed (janela de 180 dias) já classificado.
   Roda no GitHub Actions (ver .github/workflows/update-feed.yml), de modo que o
   aplicativo não dependa de o navegador do usuário conseguir alcançar o NCBI.
   Uso: node scripts/build-feed.js [saida.json]      (NCBI_API_KEY é opcional) */
"use strict";
const fs = require("fs");
const path = require("path");
const core = require("../core.js");

const OUT = process.argv[2] || path.join(__dirname, "..", "data", "feed.json");
const DAYS = 180;          // maior janela oferecida pelo app; ele filtra as menores
const RETMAX = 60;         // artigos mais recentes por periódico
const MIN_JOURNALS = Math.ceil(core.JOURNALS.length * 0.8);
const MIN_ARTICLES = 300;

(async () => {
  const t0 = Date.now();
  let last = "";
  const res = await core.syncFeed(DAYS, null, {
    status: t => { const k = t.replace(/\d+\/\d+.*/, ""); if(k !== last){ last = k; console.log(t); } },
    progress: () => {},
    partial: () => {},
  }, {retmax: RETMAX});

  console.log(`${res.articles.length} artigos, ${res.loaded}/${res.total} periódicos, ` +
              `${res.lost} perdidos, ${res.titleOnly} só título, ${Math.round((Date.now()-t0)/1000)} s`);
  if(res.failed.length) console.log("Periódicos sem resposta: " + res.failed.join(", "));
  // Um retrato ruim não substitui um bom: melhor manter o anterior.
  if(res.loaded < MIN_JOURNALS || res.articles.length < MIN_ARTICLES){
    console.error("Retrato incompleto — não publicado.");
    process.exit(1);
  }
  const payload = {
    schema: 1, v: core.DATA_VERSION, ts: Date.now(), days: DAYS,
    loaded: res.loaded, total: res.total, failed: res.failed,
    articles: res.articles,
  };
  fs.mkdirSync(path.dirname(OUT), {recursive: true});
  fs.writeFileSync(OUT, JSON.stringify(payload));
  console.log(`Gravado ${OUT} (${Math.round(fs.statSync(OUT).size/1024)} kB)`);
})().catch(e => { console.error("Falhou:", e && e.message || e); process.exit(1); });
