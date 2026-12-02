# Fatulio

Aplicação para organizar faturas de cartão de crédito e acompanhar gastos por mês e categoria. Importa PDFs protegidos por senha, interpreta os lançamentos e mantém uma trilha de auditoria entre cada compra e sua posição no documento.

[Demo](https://fatulio.jmendesdev.com.br/) · [Arquitetura](docs/arquitetura.md) · [Parser Itaú](src/institutions/itau/README.md)

## Visão geral

Faturas misturam compras, parcelas, estornos, pagamentos e projeções. O Fatulio separa esses movimentos para permitir a consulta do histórico sem perder a referência ao documento original. Leituras incompletas e divergências de valores permanecem sinalizadas na interface.

![Dashboard do Fatulio com filtros, evolução mensal e distribuição de gastos](docs/screenshots/dashboard-desktop.png)

<details>
<summary>Interface mobile</summary>

<img src="docs/screenshots/dashboard-mobile.png" alt="Dashboard do Fatulio em uma tela de 390 pixels" width="390">

</details>

A demo e as capturas usam exclusivamente dados fictícios.

## Funcionalidades

- Importação de faturas em PDF, com suporte a senha e processamento de vários arquivos.
- Histórico de compras com categorias, classificação em lote e conferência de lançamentos.
- Filtros por fatura, mês do vencimento e categoria.
- Evolução mensal, rankings de gastos e consulta à origem de cada compra.
- Acesso pessoal autenticado e backup manual da biblioteca.
- Recuperação de senha pelo navegador com código pessoal de uso único.
- Demonstração pública de consulta, isolada dos dados pessoais.

## Stack

- **Backend:** TypeScript, Node.js, PDF.js e Zod.
- **Interface:** HTML, CSS e JavaScript, sem framework de frontend.
- **Persistência:** arquivos JSON, com importações e revisões armazenadas separadamente.
- **Testes:** Vitest, Playwright e fixtures de PDF sintéticas.

## Decisões técnicas

**Parser separado da extração.** O PDF.js fornece texto e coordenadas; o módulo Itaú interpreta seções, colunas e movimentos. Essa separação permite testar regras de layout sem acoplá-las à leitura do arquivo.

**Valores em centavos inteiros.** Pagamentos não contam como consumo, parcelas representam o valor do ciclo e créditos mantêm seu tipo. Os agregados usam `bigint` e verificam limites antes da conversão para `number`.

**Auditoria por lançamento.** Página, posição e regra de interpretação acompanham o resultado. As revisões manuais são registros separados, preservando o conteúdo importado.

**Persistência adequada ao uso individual.** Arquivos JSON reduzem a infraestrutura necessária. Essa escolha atende ao escopo pessoal; concorrência entre usuários e consultas em grande volume exigiriam reavaliar o armazenamento.

## Organização do código

- [`src/pdf`](src/pdf): extração de texto e geometria, desbloqueio e limites de leitura.
- [`src/institutions/itau`](src/institutions/itau): reconhecimento de layout, interpretação e auditoria.
- [`src/local`](src/local): importação, biblioteca, servidor HTTP e interface web.
- [`src/analytics`](src/analytics): filtros e agregação dos indicadores.
- [`src/categories`](src/categories): categorias e histórico de classificações.
- [`src/auth`](src/auth) e [`src/backup`](src/backup): autenticação e cópias de segurança.
- [`tests`](tests): regras financeiras, contratos HTTP, fixtures e fluxos no navegador.

## Escopo

O Fatulio é um projeto de uso pessoal, com demonstração pública. Este repositório reúne o código e a documentação técnica; a infraestrutura da aplicação hospedada é mantida separadamente.

O parser atende aos layouts Itaú investigados. Não há suporte geral a outros bancos, OCR ou cadastro multiusuário. Indicadores de compras não equivalem ao total conciliado da fatura quando existem encargos, créditos ou pendências de leitura.

Consulte os detalhes de [arquitetura](docs/arquitetura.md) e [tratamento de dados](docs/privacidade.md).

Para preparar e usar o código pessoal, consulte [recuperação de acesso](docs/recuperacao-acesso.md).
