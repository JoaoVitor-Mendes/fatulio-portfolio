# Fixture de extração de PDF

PDF sintético de uma página para testar desbloqueio, extração e representação de movimentos financeiros. O layout é genérico e não representa uma fatura bancária real.

## Arquivos

- `synthetic-invoice.pdf`: documento protegido por senha, com AES-128 e security handler R4.
- `build.mjs`: dados de referência e construção do PDF.
- `generate.mjs`: geração dos arquivos versionados.
- `expected.json`: resultados esperados, definidos independentemente do parser.
- `SHA256SUMS`: hashes do PDF e da referência JSON.

Senha pública de teste: `senha-ficticia-teste`.

## Cenários

A fixture contém dois cartões fictícios (finais 1111 e 2222), compras, uma parcela, estorno, pagamento, valores em centavos e um lançamento sem identificação de cartão. O resumo soma compras e estornos; pagamentos são separados do consumo.

## Reprodução

Na raiz do repositório:

```sh
node tests/fixtures/synthetic/generate.mjs
```

O gerador é determinístico e não depende do extrator ou do parser. A configuração `.gitattributes` preserva os bytes dos arquivos usados na reprodução.

```text
582dcd96fc6131a452e93bedd5fd46a2276a9725dbcdbc9874576f44928f5ca2  synthetic-invoice.pdf
d16f9867665dee7ff26fccf42f122937732084611665134cf732a38e7d1bc76c  expected.json
```

## Criptografia de teste

O gerador usa IVs determinísticos para reproduzir o mesmo PDF. Essa implementação serve exclusivamente à fixture e não deve ser usada para proteger documentos reais.
