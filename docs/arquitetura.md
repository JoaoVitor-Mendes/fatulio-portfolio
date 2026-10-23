# Arquitetura

O Fatulio é um monólito modular em TypeScript. CLI e aplicação web compartilham extração de PDF, interpretação financeira e validação. O servidor Node.js também entrega os arquivos estáticos da interface.

## Processamento de uma fatura

1. A importação recebe o PDF e, quando necessária, a senha para desbloqueio.
2. O PDF.js extrai texto e coordenadas dos elementos de cada página.
3. O parser Itaú identifica seções e colunas, interpreta movimentos e registra linhas pendentes.
4. Schemas Zod validam o relatório financeiro e a auditoria.
5. A biblioteca armazena o resultado processado, identificado pelo hash do PDF.
6. Categorias e revisões são associadas aos lançamentos sem substituir o resultado da importação.
7. O dashboard consulta essa biblioteca e calcula os indicadores sobre as compras selecionadas.

## Extração e interpretação

[`src/pdf`](../src/pdf) lida com a estrutura do arquivo: desbloqueio, leitura, cancelamento e limites de processamento. [`src/institutions/itau`](../src/institutions/itau) concentra o conhecimento do layout bancário.

A posição do texto importa porque uma página pode conter colunas independentes. A ordenação visual e as âncoras de seção ajudam a distinguir lançamentos de resumos, limites e projeções. Linhas ambíguas permanecem pendentes em vez de serem descartadas.

As regras são determinísticas. Um novo layout exige exemplos representativos e testes; nomes de estabelecimentos ou palavras isoladas não bastam para classificar um movimento financeiro.

## Domínio financeiro

[`src/money`](../src/money) interpreta valores em centavos inteiros. [`src/schemas`](../src/schemas) define os contratos dos movimentos e documentos. [`src/analytics`](../src/analytics) usa a mesma seleção de compras para calcular contagens, rankings e distribuições, com somas em `bigint` e validação do intervalo numérico.

As regras distinguem consumo de pagamento, crédito e projeção. Uma compra parcelada contribui com o valor cobrado no ciclo. O mês do dashboard é o mês do vencimento da fatura, não necessariamente o mês em que a compra ocorreu.

A conciliação compara os componentes interpretados com os totais do documento. Diferenças e componentes desconhecidos impedem uma conclusão de completude, mesmo quando parte dos valores coincide.

## Persistência

[`InvoiceLibrary`](../src/local/library.ts) armazena bundles de relatório e auditoria em JSON. O hash dos bytes do PDF identifica a importação e permite reconhecer o mesmo arquivo sem eliminar compras distintas por coincidência de data, descrição e valor.

A publicação de um bundle usa um diretório temporário seguido de `rename`. Revisões ficam em eventos separados. Validações de schema, integridade e referências são aplicadas na leitura dos registros.

Essa abordagem reduz dependências operacionais para uma biblioteca pessoal. Não oferece os recursos de consulta, transação e concorrência de um banco de dados. Expansão para múltiplos usuários exigiria revisar essa escolha e o modelo de isolamento.

## Interface e acesso

[`src/local/web`](../src/local/web) contém a interface em HTML, CSS e JavaScript. O servidor expõe as operações de importação, consulta, classificação e backup. A autenticação pessoal usa credenciais derivadas com `scrypt` e sessões controladas no servidor.

A demonstração pública tem um servidor de consulta próprio e um conjunto sintético gerado por [`demo-seed.ts`](../src/local/demo-seed.ts). Ela não expõe importação, classificação ou restauração da biblioteca pessoal.

## Estratégia de testes

- **Regras financeiras:** interpretação de valores, parcelas, tipos de movimento e conciliação.
- **Parser:** layouts, coordenadas, texto fragmentado, linhas ambíguas e auditoria.
- **Fixtures:** PDFs gerados a partir de dados fictícios, referências independentes do parser e hashes de reprodução.
- **Serviços e HTTP:** biblioteca, categorias, indicadores, autenticação, backup e validação de entradas.
- **Navegador:** importação, histórico, filtros, responsividade e demonstração pública.

As suítes ficam em [`tests`](../tests), com testes adicionais de schemas em [`src/schemas`](../src/schemas). Os testes de interface usam bibliotecas sintéticas temporárias.
