# Recuperação de acesso

A recuperação pelo navegador usa um código pessoal de uso único. Prepare o código enquanto você ainda tem acesso à conta.

## Guardar um código

1. Entre na área pessoal e abra **Segurança da conta**.
2. Confirme sua senha atual e selecione **Gerar código de recuperação**.
3. Guarde o código em seu gerenciador de senhas antes de fechar a janela. Ele não poderá ser consultado novamente.

Gerar outro código invalida o anterior. A geração não modifica a senha nem encerra as sessões existentes.

## Redefinir a senha

1. Na tela de login, selecione **Esqueceu a senha?**.
2. Informe o código guardado, a nova senha e a confirmação.
3. Entre com a nova senha e gere um novo código em **Segurança da conta**.

A redefinição encerra as sessões anteriores e consome o código. A senha deve ter entre 12 e 256 caracteres.

## Proteção e limites

O código contém 192 bits de aleatoriedade. Somente seu hash SHA-256 é armazenado junto ao verificador da senha, fora dos backups financeiros. A troca de senha e o consumo do código são gravados na mesma atualização atômica da credencial.

A geração exige uma sessão autenticada e a confirmação da senha atual. Confirmações incorretas têm limite de cinco tentativas em 15 minutos por sessão, independente do login; uma geração bem-sucedida limpa esse contador.

A recuperação pública não acumula tentativas em um bloqueio global que terceiros possam esgotar. O hash do código de 192 bits é verificado antes de adquirir o lock de escrita ou derivar a nova senha. O código é verificado novamente sob o lock para preservar o uso único em requisições concorrentes. Os limites de tamanho e tempo de requisição continuam aplicados; isso não substitui proteção de tráfego na infraestrutura.

Requisições de outros sites são recusadas e as respostas não podem ser armazenadas em cache.

Contas existentes continuam usando sua senha atual após a atualização. O código não é criado automaticamente: cada titular precisa gerar e guardar o seu. Sem a senha e sem um código válido, a recuperação exige intervenção administrativa; não existe senha padrão ou redefinição anônima sem verificação.
