# Fixture de layout Itaú

Conjunto 100% sintético para testar interpretação de um documento com múltiplas páginas, colunas e componentes financeiros. A fixture não comprova compatibilidade com faturas reais; os cenários e suas hipóteses estão definidos em `data.mjs` e `expected.json`.

## Arquivos

- `itau-like-invoice.pdf`: PDF de quatro páginas, protegido com AES-128 e security handler R4.
- `data.mjs`: conteúdo, posições e resultados esperados.
- `build.mjs` e `pdf-crypto.mjs`: construção determinística do documento.
- `generate.mjs`: geração do PDF e da referência JSON.
- `expected.json`: referência independente do parser.
- `SHA256SUMS`: hashes dos arquivos gerados.

Senha pública de teste: `senha-ficticia-itau-like-02`.

## Layout

1. Resumo da fatura no bloco direito.
2. Pagamentos e compras no bloco esquerdo; compras independentes na coluna direita, com coordenadas verticais sobrepostas. Inclui uma linha incompleta e outra não reconhecida.
3. Continuação das compras, movimentos internacionais, totais e início das parcelas futuras.
4. Parcelas futuras, projeção, limites de crédito e encargos.

## Verificações financeiras

Os componentes esperados incluem lançamentos atuais de R$ 2.396,36, parcelas futuras de R$ 1.750,00 e encargos de R$ 10,97.

O total impresso de R$ 2.608,33 diverge intencionalmente do valor calculado de R$ 2.607,33. O teste deve preservar essa diferença de 100 centavos, sem ajustar os movimentos. Linhas incompletas ou não reconhecidas permanecem pendentes e fora dos totais.

A identificação do cartão está fora do escopo do fluxo Itaú nesta fixture: `cardLastFour` permanece nulo e sua ausência, isoladamente, não exige revisão. O movimento `UNKNOWN` exige revisão por `UNKNOWN_TYPE`.

## Reprodução

Na raiz do repositório:

```sh
node tests/fixtures/synthetic/itau-like/generate.mjs
```

```text
a1593711953d8aee3e388b37003b584af0881fd3b5abda1343b20f73bc8fa9d1  itau-like-invoice.pdf
7ccfbbdb57932ec81cde02ae4a40e59e28a8aeb766b9e7121161c228cfaf4bd3  expected.json
```

Os testes conferem os hashes e a reprodução byte a byte. O gerador usa criptografia determinística apenas para os dados sintéticos de teste.
