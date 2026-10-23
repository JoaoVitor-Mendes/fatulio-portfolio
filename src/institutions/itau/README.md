# Parser Itaú

Interpreta o texto e as coordenadas extraídos de faturas para produzir movimentos financeiros, verificações de componentes e uma trilha de auditoria.

## Organização

- `parse.ts`: coordenação da interpretação e construção do resultado.
- `geometry.ts`, `lines.ts` e `sections.ts`: organização dos elementos por posição, linha e seção.
- `layout-match.ts`: reconhecimento das condições de layout.
- `component-checks.ts`: verificação de componentes e subtotais.
- `audit.ts`: vínculo entre linhas de origem, regras aplicadas e movimentos.
- `diagnose.ts` e `diagnostics.ts`: diagnóstico estrutural e de cobertura.

## Regras de interpretação

A classificação considera o contexto da seção, o formato do valor e rótulos reconhecidos. Uma palavra no nome de um estabelecimento não transforma uma compra em pagamento ou encargo.

Normalizações de espaços preservam o texto original na auditoria. Campos inferidos são identificados como sujeitos a revisão. Linhas incompletas ou não reconhecidas permanecem explícitas no resultado.

Pagamentos são separados do consumo, parcelas contam pelo valor do ciclo e créditos mantêm seu tipo. A verificação de totais não altera os movimentos para compensar uma diferença.

## Cobertura e testes

O módulo atende aos layouts investigados; não há garantia de compatibilidade com qualquer fatura Itaú. A cobertura automatizada inclui PDFs sintéticos, texto fragmentado, múltiplas colunas, movimentos internacionais, parcelas futuras e divergências intencionais.

Consulte os [testes do parser](../../../tests/itau), os [contratos financeiros](../../../tests/unit) e a [fixture de layout](../../../tests/fixtures/synthetic/itau-like/README.md).
