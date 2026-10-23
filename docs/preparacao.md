# Preparação da apresentação pública

Preparada em 22/10/2026 como uma seleção independente do projeto pessoal, para leitura de código e apresentação em portfólio. O diretório de origem foi somente lido; a aplicação não foi iniciada.

## Verificações

- Comparação SHA-256 dos arquivos importados com a origem; diferenças limitadas ao README técnico do parser, ao `.gitignore` e à substituição do endereço da área pessoal no HTML, constante de redirecionamento e teste da demo.
- Comparação byte a byte por SHA-256 das duas capturas com os arquivos selecionados da demonstração pública.
- Inspeção visual das capturas desktop/mobile: interface identificada como fictícia, estabelecimentos de exemplo e seis meses de compras inventadas.
- Verificação dos hashes dos PDFs e JSONs sintéticos contra os arquivos `SHA256SUMS` preservados.
- Verificação dos destinos de links locais na documentação.
- Busca por padrões de chaves privadas, tokens conhecidos, caminhos pessoais e endereço operacional da área pessoal.
- Revisão dos nomes dos arquivos selecionados e da proteção do `.gitignore` para ambientes, dados privados e infraestrutura.

Essas verificações são restritas à seleção e à apresentação. A busca por padrões não representa uma garantia de detecção universal de segredos. Os arquivos de teste e suas constantes fictícias fazem parte intencionalmente da seleção.

Resultado: 142 arquivos importados, sendo 137 idênticos à origem e cinco adaptados conforme documentado; quatro hashes de fixtures conferidos; 15 links locais válidos; nenhuma correspondência nos padrões de segredos verificados e nenhum arquivo proibido encontrado. As cinco sondas de caminhos privados e operacionais foram bloqueadas pelo `.gitignore`.

## Execução e testes

Dependências não foram instaladas, a aplicação não foi executada e as suítes Vitest/Playwright não foram rodadas nesta cópia. A entrega não exige runtime funcional ou deploy. Os testes originais foram preservados para leitura técnica, sem atribuir a esta cópia os resultados históricos do projeto pessoal.

## Git

Repositório independente inicializado em `main`, sem copiar o histórico do projeto pessoal. Após revisar a preparação, o autor autorizou expressamente o commit inicial e a publicação como repositório público `JoaoVitor-Mendes/fatulio-portfolio`.

A autenticação do GitHub CLI foi concluída antes da publicação. Nenhuma credencial foi copiada para este diretório. O objetivo do repositório é apresentar código e screenshots; esta publicação não instala nem hospeda a aplicação.
