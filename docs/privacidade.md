# Tratamento de dados

## Processamento

O PDF é processado no ambiente em que a aplicação está executando. O fluxo de importação não envia o documento a serviços externos e não persiste o PDF ou sua senha na biblioteca.

A biblioteca contém os dados financeiros extraídos, a auditoria de origem e os registros de classificação e revisão. Embora o PDF não seja retido, esses registros podem conter descrições e valores sensíveis e devem receber o mesmo cuidado de acesso.

## Demonstração pública

A demo utiliza seis faturas e 48 compras geradas a partir de dados fictícios. O servidor de demonstração consulta esse conjunto e não oferece acesso à biblioteca pessoal. As screenshots deste repositório são dessa demonstração.

O endereço da área pessoal é representado por `example.invalid` nesta versão do código. A configuração da infraestrutura hospedada é mantida separadamente.

## Dados de teste

Os PDFs em [`tests/fixtures/synthetic`](../tests/fixtures/synthetic) são gerados por código e incluem senhas públicas de teste. Os geradores usam valores esperados definidos independentemente do parser, permitindo verificar extração e interpretação sem documentos pessoais.

O `.gitignore` exclui ambientes, credenciais, biblioteca local, backups e saídas financeiras. PDFs são ignorados por padrão, com exceção das fixtures sintéticas de teste.

## Armazenamento e backup

Os registros financeiros em JSON e os pacotes de backup local são legíveis por quem tem acesso aos arquivos. Autenticação da interface não equivale a criptografia desses dados no disco. Uma cópia mantida no mesmo disco também não protege contra a perda desse disco.
