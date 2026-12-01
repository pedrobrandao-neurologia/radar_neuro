# radar_neuro
Agregador de periódicos de alto impacto de neurologia, separado por especialidade.

Aplicativo estático (PWA) hospedado no GitHub Pages.

## De onde vêm os dados
1. **Retrato gerado no servidor (caminho principal).** O workflow `.github/workflows/update-feed.yml` roda a cada 6 horas no GitHub Actions, executa `scripts/build-feed.js` (consulta o PubMed, classifica os artigos) e publica `feed.json` no ramo `data`. O app lê esse arquivo — de `raw.githubusercontent.com`, da cópia `data/feed.json` publicada junto com o site, ou do jsDelivr. Assim o app **não depende de o navegador alcançar o NCBI**, que é bloqueado em várias redes (hospitais, alguns provedores, extensões).
2. **Sincronização direta (reserva).** Se não houver retrato ou ele tiver mais de 36 h, o app consulta o NCBI E-utilities direto do navegador, com limitador de taxa, novas tentativas e proxies CORS de reserva.

O retrato cobre 180 dias, com até 60 artigos mais recentes por periódico; as janelas de 30/60/90 dias são filtradas no aparelho pela data de entrada no PubMed, sem nova consulta.

Para rodar o gerador manualmente: aba **Actions → Atualizar feed → Run workflow**, ou localmente `node scripts/build-feed.js`. Um segredo `NCBI_API_KEY` no repositório é opcional (acelera a geração).

## Arquivos
- `index.html` — interface; `core.js` — periódicos, taxonomia, classificação e acesso ao NCBI (compartilhado com o gerador);
- `scripts/build-feed.js` — gerador do retrato; `data/feed.json` — cópia de reserva (atualizada semanalmente);
- `sw.js`, `manifest.webmanifest`, ícones — PWA.

## Classificação
Dois níveis (subespecialidade → grupo de doenças), a partir do efetch em formato MEDLINE: título (peso maior), MeSH/palavras-chave e menções no resumo, mais o periódico de origem. Errata são descartadas.

## Palavras-chave da taxonomia (`CHANNELS` em `core.js`)
- `termo` → palavra inteira, sem diferenciar maiúsculas, aceitando plural (`seizure` casa com *seizures*; `neuropathy` com *neuropathies*);
- `termo*` → radical (`epilep*` = epilepsy, epileptic…); `*termo` → sufixo (`*gepant` = atogepant, rimegepant);
- `SIGLA` em maiúsculas → só casa em maiúsculas e como palavra isolada (`SMA` não casa com *small*).
