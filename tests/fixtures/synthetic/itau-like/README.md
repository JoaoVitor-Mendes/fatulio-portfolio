# Fixture sintética itau-like (FAT-005)

**synthetic-only. 100% sintético. Estruturalmente equivalente a hipóteses; hipóteses documentadas
(`expected.json` > `hypotheses` e abaixo); não comprova compatibilidade com faturas reais.**
O layout **NÃO representa suporte ao Itaú real**: nomes, estabelecimentos, datas e valores são inventados
(`LOJA EXEMPLO 01` etc.) e nenhum dado vem de fatura de pessoa real.

- `itau-like-invoice.pdf`: PDF de 4 páginas protegido por senha (AES-128, handler padrão R4), texto em
  Courier/WinAnsi com posições absolutas (x/y).
- Senha **exclusivamente fictícia de teste**, diferente da fixture `../`: `senha-ficticia-itau-like-02`.
- `expected.json`: referência **manual**, escrita em `data.mjs`; nunca produzida por parser.
- `data.mjs` (dados e layout), `build.mjs`, `pdf-crypto.mjs` (lógica copiada de `../build.mjs`, que não
  foi alterado), `generate.mjs`: gerador determinístico (só `node:crypto`; não importa pdfjs nem `src/`).
  Regerar: `node tests/fixtures/synthetic/itau-like/generate.mjs`.
- `.gitattributes`: `-text` para os hashes não mudarem com conversão de fim de linha.
- Metadados: Keywords `synthetic-only`.

## Estrutura por página (hipóteses)

1. Resumo da fatura em um bloco à direita (x=365–590).
2. Pagamentos no bloco esquerdo, seguidos por compras à esquerda; compras independentes na coluna direita com
   coordenadas y sobrepostas. Uma linha **incompleta** e uma **não reconhecida** permanecem pendentes.
3. Continuação de compras; lançamentos internacionais em bloco separado na coluna direita; totais e início das
   parcelas futuras.
4. Continuação de parcelas futuras, resumo da projeção, limites e encargos (juros, mora, multa).

## Totais: o que bate e o que NÃO bate

Batem (VERIFIED): total dos pagamentos, saldo financiado, total transações inter., total lançamentos inter.,
total dos lançamentos atuais (2.396,36), parcelas futuras (1.750,00), limites e encargos (10,97).
**Não bate de propósito (DIFFERENCE):** *Total desta fatura* impresso 2.608,33 vs. computado 2.607,33
(saldo financiado + lançamentos atuais + encargos): diferença de -100 centavos, sem explicação. A linha incompleta
e a não reconhecida ficam fora dos totais. Todas as linhas de lançamento ficam sem cartão (``cardLastFour`` nulo): **cartão está fora do escopo do fluxo Itaú (Emenda 1 do ADR-003)**, então a ausência não gera ``CARD_NOT_IDENTIFIED`` nem ``requiresReview``. Só o ajuste ``UNKNOWN`` exige revisão (``UNKNOWN_TYPE``); a linha incompleta e a não reconhecida são pendências de extração.

## SHA-256 (também em `SHA256SUMS`)

```
a1593711953d8aee3e388b37003b584af0881fd3b5abda1343b20f73bc8fa9d1  itau-like-invoice.pdf
7ccfbbdb57932ec81cde02ae4a40e59e28a8aeb766b9e7121161c228cfaf4bd3  expected.json
```

Se o gerador mudar, regere e atualize este bloco; o teste compara os hashes com `SHA256SUMS` e com este arquivo.