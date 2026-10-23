# Fatulio

**De faturas em PDF a um histórico de gastos que dá para entender e conferir.**

Projeto de organização e análise de faturas de cartão de crédito, desenvolvido em TypeScript. Reúne importação de PDFs protegidos, interpretação de lançamentos, classificação por categoria e um dashboard com filtros e rastreabilidade até a origem de cada compra.

[Ver demonstração pública](https://fatulio.jmendesdev.com.br/) · [Arquitetura e decisões](docs/arquitetura.md) · [Código do parser](src/institutions/itau) · [Testes](tests)

Este repositório é uma apresentação técnica para portfólio: código, testes sintéticos, documentação e screenshots. A avaliação pode ser feita diretamente pelo GitHub, sem instalar ou executar a aplicação. A disponibilidade da demonstração hospedada é independente deste repositório.

## Uma visão do produto

![Dashboard do Fatulio em desktop, com dados inteiramente fictícios](docs/screenshots/dashboard-desktop.png)

<details>
<summary>Ver a interface no celular</summary>

<img src="docs/screenshots/dashboard-mobile.png" alt="Dashboard responsivo com dados fictícios em uma tela de 390 pixels" width="390">

</details>

As capturas representam a demonstração pública: seis meses e 48 compras inventadas. Os valores e estabelecimentos são fictícios. São registros da interface, não imagens geradas por IA.

## O problema

Faturas concentram compras, parcelas, pagamentos, estornos e encargos em um documento pensado para cobrança. Comparar meses e identificar gastos exige separar esses movimentos, preservar a origem e reconhecer quando a leitura está incompleta.

O Fatulio transforma essa informação em um histórico consultável, com indicadores e avisos explícitos sobre pendências. O processamento usa regras determinísticas; não depende de IA ou envio de documentos a serviços externos.

## Funcionalidades implementadas

- Importação de PDFs protegidos por senha, incluindo seleção de vários arquivos e tratamento de falhas por documento.
- Parser voltado aos layouts Itaú investigados, com auditoria de página, posição e regra aplicada.
- Biblioteca de faturas, conferência de lançamentos e categorias manuais, inclusive em lote.
- Dashboard por mês do vencimento e categoria, evolução mensal, rankings e detalhe das compras.
- Autenticação de uso pessoal e cópias de segurança manuais no projeto original.
- Demonstração pública de consulta com dados sintéticos, separada da biblioteca pessoal.

## Escolhas de engenharia

**Valores monetários em centavos inteiros.** Compras, pagamentos e créditos mantêm tipos distintos. Uma parcela conta pelo valor cobrado naquele ciclo.

**Rastreabilidade antes de aproximações.** O parser preserva a origem dos lançamentos. Campos incertos e diferenças de conciliação permanecem visíveis; o sistema não ajusta números para forçar um resultado.

**Monólito modular.** Extração, interpretação, domínio financeiro, armazenamento e apresentação têm responsabilidades separadas, reutilizadas entre CLI e interface web.

**Validação nas fronteiras.** Schemas Zod validam estruturas de entrada e persistência. Testes cobrem regras financeiras, PDFs sintéticos, serviços, HTTP e navegação.

## Tecnologias

TypeScript, Node.js, PDF.js (`pdfjs-dist`), Zod, HTML, CSS e JavaScript no navegador. Vitest para testes automatizados, Playwright para testes da interface e pnpm para dependências. A biblioteca de faturas usa arquivos JSON; não há banco de dados nesta versão.

## Por onde começar a leitura

- [Extração de PDF](src/pdf/extract.ts): leitura e desbloqueio, cancelamento e limites de processamento.
- [Parser Itaú](src/institutions/itau/parse.ts): identificação e interpretação dos componentes da fatura.
- [Biblioteca](src/local/library.ts): armazenamento e acesso aos documentos processados.
- [Indicadores](src/analytics/dashboard.ts): agregação de compras e filtros do dashboard.
- [Demonstração sintética](src/local/demo-seed.ts): construção explícita dos dados fictícios.
- [Fixtures sintéticas](tests/fixtures/synthetic/README.md): PDFs de teste, geradores e valores esperados.

## Escopo e limites

O projeto chegou ao MVP de uso pessoal e demonstração pública. Não oferece cadastro público ou operação SaaS multiusuário. O parser cobre os cenários e layouts investigados; não há garantia de compatibilidade com qualquer fatura Itaú ou outros bancos. OCR não faz parte desta entrega.

Os indicadores de compras não equivalem automaticamente ao total conciliado da fatura. Avisos de leitura parcial, metadados a conferir e diferenças fazem parte do comportamento do produto.

Esta é uma cópia de apresentação com histórico Git independente. Não distribui infraestrutura de produção, dados pessoais, configurações de acesso ou procedimentos operacionais. Os arquivos de dependências e de testes foram mantidos para contextualizar o código; instalação, execução e deploy não são requisitos desta entrega.

[Privacidade e origem dos arquivos](docs/privacidade.md) · [Preparação e verificações](docs/preparacao.md)
