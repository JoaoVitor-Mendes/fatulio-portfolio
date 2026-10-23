# Arquitetura e decisões técnicas

O Fatulio é um monólito modular em TypeScript. A CLI e a aplicação web reutilizam a extração, o parser, os schemas e as regras financeiras. O frontend usa HTML, CSS e JavaScript, servido pelo próprio Node.js.

## Fluxo de informação

1. O usuário seleciona um PDF e fornece a senha quando necessária.
2. `src/pdf` extrai texto e posições dos elementos com PDF.js.
3. `src/institutions/itau` reconhece seções e movimentos, registra origem e sinaliza ambiguidades.
4. `src/schemas` valida a representação financeira; `src/money` interpreta valores monetários em unidades inteiras.
5. `src/local` mantém bundles de importação e auditoria em uma biblioteca JSON.
6. `src/categories` registra classificações e `src/analytics` calcula indicadores.
7. `src/local/web` apresenta histórico, conferência e dashboard no navegador.

## Fronteiras relevantes

O parser específico da instituição fica separado do extrator genérico. A auditoria preserva a relação entre o resultado e o documento de origem. A revisão manual registra anotações sem reescrever silenciosamente o resultado financeiro extraído.

`src/auth` implementa credenciais e sessões de acesso pessoal. `src/backup` implementa pacotes de backup e sua validação. A cópia pública contém o código desses módulos, sem credenciais, sessões ou bibliotecas reais.

`src/local/demo-seed.ts` produz seis faturas fictícias, com oito compras por mês. `src/local/demo.ts` serve a consulta pública desse conjunto. O dataset da demonstração é distinto da biblioteca pessoal; a interface pública não oferece importação ou edição.

## Regras do domínio

- Somar valores em centavos inteiros e verificar limites numéricos.
- Distinguir compras, pagamentos, créditos e encargos.
- Contabilizar parcelas pelo valor do ciclo.
- Não eliminar compras por coincidência de data, descrição e valor.
- Não deduzir o responsável pelo cartão a partir de seu tipo físico ou virtual.
- Expor pendências de interpretação e conciliação em vez de inventar dados.

## Evidências no código

`tests/money`, `tests/itau` e `tests/unit` exercitam interpretação e regras financeiras. `tests/local`, `tests/categories` e `tests/analytics` cobrem biblioteca, classificação e indicadores. `tests/auth`, `tests/backup` e `tests/runtime` registram contratos dos serviços e do runtime. `tests/e2e` cobre fluxos no navegador e responsividade.

Os testes foram preservados como evidência técnica. Resultados históricos do original não são apresentados como uma nova execução nesta cópia; consulte as verificações realizadas em [preparação](preparacao.md).
