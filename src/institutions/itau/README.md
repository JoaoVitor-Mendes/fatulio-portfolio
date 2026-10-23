# Parser de faturas Itaú

Este módulo interpreta texto e geometria extraídos por `src/pdf`. A cobertura é sustentada por fixtures sintéticas e cenários investigados no projeto original; não implica suporte universal a layouts Itaú.

## Responsabilidades

- Reconhecer cabeçalhos, seções e âncoras de coluna.
- Interpretar datas, valores, cartões e movimentos financeiros.
- Preservar vínculos com página, posição e texto de origem para auditoria.
- Identificar diferenças, campos incertos e linhas que exigem revisão.

`parse.ts` coordena a interpretação. `geometry.ts`, `lines.ts` e `sections.ts` estruturam a entrada. `component-checks.ts` verifica componentes financeiros. `audit.ts` produz a trilha de auditoria; `diagnose.ts` e `diagnostics.ts` apoiam o diagnóstico de cobertura.

## Comportamento conservador

Palavras isoladas em nomes de estabelecimentos não bastam para transformar compras em encargos ou créditos. Movimentos sem identificação suficiente permanecem pendentes. Pagamentos não entram no consumo, parcelas contam pelo valor do ciclo e totais não são ajustados para esconder divergências.

Normalizações de espaços em PDFs antigos mantêm o texto original na auditoria. Campos inferidos continuam identificados como sujeitos a revisão. Igualdade entre números não comprova completude quando há pendências de interpretação.

## Evidência sintética

Consulte `tests/itau/`, `tests/unit/` e `tests/fixtures/synthetic/itau-like/` a partir da raiz do repositório. Os PDFs, geradores e valores esperados dessas fixtures são fictícios. Documentos reais e relatórios privados não integram esta apresentação.
