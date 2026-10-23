# Fixture sintética de fatura (FAT-003)

**synthetic-only.** Todos os dados são fictícios. O layout **NÃO representa o Itaú real** nem indica
suporte a nenhum layout real; é apenas um PDF mínimo para exercitar desbloqueio e extração.

- `synthetic-invoice.pdf`: PDF de 1 página, protegido por senha (AES-128, security handler padrão R4).
- Senha **exclusivamente fictícia de teste**: `senha-ficticia-teste` (exportada de `build.mjs`).
- `expected.json`: valores de referência escritos à mão em `build.mjs`; nunca produzidos por parser.
- `build.mjs` / `generate.mjs`: gerador determinístico (somente `node:crypto`, sem rede, sem ferramenta
  externa, senha nunca passada por argumento de processo). Regerar: `node tests/fixtures/synthetic/generate.mjs`.
- `.gitattributes`: `-text` para que os hashes não mudem com conversão de fim de linha.
- Metadados do PDF: Keywords `synthetic-only`.

## Conteúdo coberto

Dois cartões (finais 1111 e 2222), compras, parcela (3/10, valor do ciclo), estorno, pagamento, centavos
(inclui 1 centavo), uma linha **sem identificador de cartão** (permanece sem cartão) e um resumo.
O resumo do PDF é fictício: total = compras + estornos; pagamentos são listados e não contam como consumo.

## SHA-256 (também em `SHA256SUMS`)

```
582dcd96fc6131a452e93bedd5fd46a2276a9725dbcdbc9874576f44928f5ca2  synthetic-invoice.pdf
d16f9867665dee7ff26fccf42f122937732084611665134cf732a38e7d1bc76c  expected.json
```

Se o gerador mudar, regere e atualize este bloco; o teste compara os hashes com `SHA256SUMS`.
## Ressalva de segurança

O gerador implementa a criptografia PDF (AES-128, R4) com 
`node:crypto` e IVs determinísticos para reprodutibilidade. Isso é aceitável somente para esta fixture sintética: nunca use este código para proteger dados reais.

