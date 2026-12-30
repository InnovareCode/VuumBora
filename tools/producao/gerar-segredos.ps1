# Gera os tres segredos do vuumbora-backend NA SUA MAQUINA e copia um por vez para a area de transferencia,
# para colar direto no Easypanel. Os valores nunca passam pela conversa com a equipe nem ficam gravados em arquivo.
#
# Como rodar (PowerShell, na pasta do projeto):
#   powershell -ExecutionPolicy Bypass -File tools\producao\gerar-segredos.ps1
# Para gerar um so: acrescente  -So AUTH_PEPPER
#
# Gerador criptografico do sistema (RandomNumberGenerator), base64:
#   AUTH_PEPPER e AUTH_JWT_SECRET: 48 bytes cada (a API exige 32 caracteres ou mais)
#   ADMIN_TOTP_ENCRYPTION_KEY: 32 bytes (a API exige exatamente 32 bytes em base64)
#
# Guarde os tres num gerenciador de senhas. ADMIN_TOTP_ENCRYPTION_KEY em especial: trocar ou perder
# depois invalida o 2FA dos administradores e a senha do SMTP salva no painel.

param([ValidateSet('', 'AUTH_PEPPER', 'AUTH_JWT_SECRET', 'ADMIN_TOTP_ENCRYPTION_KEY')][string]$So = '')

function New-SegredoBase64([int]$bytes) {
    $b = New-Object byte[] $bytes
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($b)
    $rng.Dispose()
    return [Convert]::ToBase64String($b)
}

$segredos = [ordered]@{
    'AUTH_PEPPER'               = New-SegredoBase64 48
    'AUTH_JWT_SECRET'           = New-SegredoBase64 48
    'ADMIN_TOTP_ENCRYPTION_KEY' = New-SegredoBase64 32
}

if ($So) {
    foreach ($outro in @($segredos.Keys)) { if ($outro -ne $So) { $segredos.Remove($outro) } }
}

Write-Host ''
Write-Host 'Segredos gerados agora, so nesta janela. Cada linha vai para a area de transferencia, uma por vez.' -ForegroundColor Cyan
Write-Host 'No Easypanel (vuumbora-backend > Ambiente), para cada um:'
Write-Host '  1. ache a linha que comeca com o nome mostrado e clique no FIM dela;'
Write-Host '  2. aperte Shift+Home (seleciona a linha) e Ctrl+V (troca pela nova);'
Write-Host '  3. cole tambem no seu gerenciador de senhas.'
Write-Host ''

$total = $segredos.Count
$n = 0
foreach ($nome in $segredos.Keys) {
    $n++
    # Copia so depois do Enter: antes disso a area de transferencia continua livre para outro uso.
    [void](Read-Host ("[{0} de {1}] Aperte Enter para copiar {2}" -f $n, $total, $nome))
    Set-Clipboard -Value ("{0}={1}" -f $nome, $segredos[$nome])
    Write-Host ("  Copiado: {0}. Cole no Easypanel e no gerenciador de senhas." -f $nome) -ForegroundColor Green
}

[void](Read-Host 'Colou tudo? Aperte Enter para limpar a area de transferencia')
Set-Clipboard -Value ' '
Write-Host 'Pronto. No Easypanel: Guardar uma vez e depois Implantar.' -ForegroundColor Cyan
