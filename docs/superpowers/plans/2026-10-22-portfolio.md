# Plano de preparação do portfólio Fatulio

**Objetivo:** preparar uma cópia pública para leitura de código e apresentação visual, sem exigir execução.

**Abordagem:** selecionar fontes e testes sintéticos, documentar o produto e preservar a separação do projeto pessoal. Execução sequencial por um único agente.

**Tecnologias preservadas:** TypeScript, Node.js, PDF.js, Zod, Vitest e Playwright.

## Restrições

- Nenhum histórico Git ou arquivo financeiro pessoal deve ser copiado.
- Somente capturas da demonstração sintética podem ser incluídas.
- Não alterar o projeto de origem, executar a aplicação ou publicar infraestrutura.
- Não instalar dependências nem prometer runtime validado nesta cópia.

## Etapas

- [x] Ler o chat de referência, README, regras e estrutura do projeto.
- [x] Selecionar fontes, testes, manifestos, configurações e o script de empacotamento referenciado pelos testes.
- [x] Inspecionar e copiar capturas desktop/mobile da demo pública.
- [x] Substituir o endereço operacional da área pessoal por um exemplo no HTML, redirecionamento e teste correspondente.
- [x] Escrever README público, arquitetura, privacidade e documentação do parser.
- [x] Verificar integridade das cópias, links locais e padrões de segredos e dados privados.
- [x] Inicializar um repositório Git independente e conferir os arquivos publicáveis.

## Validação

Comparar hashes com a origem, permitindo apenas as alterações documentadas. Conferir hashes das fixtures com seus SHA256SUMS. Resolver links Markdown locais e procurar padrões de credenciais, endereços operacionais e documentos financeiros fora das fixtures sintéticas. Registrar que a aplicação e suas suítes não foram executadas.

## Publicação

A criação do remoto depende de autenticação válida no GitHub. Concluir a preparação local mesmo com autenticação indisponível. Não registrar tokens nem comandos contendo credenciais.
