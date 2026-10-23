# Privacidade e origem dos arquivos

Esta apresentação foi preparada em 22/10/2026 por seleção explícita de arquivos do projeto Fatulio, sem copiar seu diretório `.git` ou o histórico anterior.

## Conteúdo incluído

- Código em `src/`, testes em `tests/` e fixtures identificadas como sintéticas.
- Manifesto e lockfile de dependências, configurações de TypeScript e dos testes.
- `scripts/package-runtime.ts`, referenciado pelos testes preservados.
- Duas capturas existentes da demonstração pública, inspecionadas visualmente antes da inclusão.
- Documentação própria para a apresentação pública.

As senhas nas fixtures e nos testes são constantes fictícias e públicas. Não permitem acesso ao ambiente pessoal.

## Conteúdo excluído

Faturas reais, biblioteca privada, resultados de processamento, backups, ambientes locais, chaves, credenciais, dependências instaladas, arquivos gerados, diretório de deploy e registros internos de operação não fazem parte da seleção. A documentação histórica e as configurações de agentes do original também não foram copiadas.

O endereço da área pessoal foi substituído por `https://example.invalid/area-pessoal/` no HTML da demo, na constante de redirecionamento do servidor e na expectativa do teste correspondente. O domínio `.invalid` é um marcador sem destino utilizável. As demais fontes e testes foram preservados; o README técnico do parser foi reescrito e o `.gitignore` foi reforçado para esta apresentação.

## Screenshots

`dashboard-desktop.png` e `dashboard-mobile.png` são cópias das capturas `fat033-public-1440.png` e `fat033-public-390.png` da demonstração sintética. Mostram estabelecimentos inventados e os mesmos totais do conjunto de seis meses produzido pelo gerador público. Nenhuma captura da biblioteca pessoal foi incluída.

## Manutenção

Atualizações devem repetir a seleção e revisão, sem copiar a pasta inteira do projeto pessoal. O `.gitignore` é proteção adicional: ele não substitui a revisão nem apaga informações já commitadas.

O [manifesto de integridade](integridade.json) registra SHA-256 dos arquivos importados, com nomes relativos da apresentação, sem caminhos locais ou metadados de produção.
