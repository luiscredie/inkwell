# Inkwell: cria a chave de envio do Android (Google Play) neste computador e ajuda a guardar no GitHub.
# Como usar: botao direito neste arquivo > "Executar com o PowerShell".
# A chave e a senha ficam so nesta pasta e nos segredos do GitHub. Nao mande nenhuma das duas por mensagem.
param([string]$Pasta = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Inkwell-Google-Play'), [switch]$SemGitHub)
$ErrorActionPreference = 'Stop'
$arq = Join-Path $Pasta 'inkwell-upload.p12'; $sen = Join-Path $Pasta 'senha.txt'
if (Test-Path $arq) { Write-Host "Ja existe uma chave em $Pasta. Nada foi mudado; ela sera reaproveitada." }
else {
  New-Item -ItemType Directory -Force -Path $Pasta | Out-Null
  $b = New-Object byte[] 24; $r = [Security.Cryptography.RandomNumberGenerator]::Create(); $r.GetBytes($b)
  $senha = ([Convert]::ToBase64String($b)) -replace '[+/=]', 'x'
  $rsa = [Security.Cryptography.RSA]::Create(); $rsa.KeySize = 4096
  $req = New-Object Security.Cryptography.X509Certificates.CertificateRequest('CN=Inkwell, C=BR', $rsa, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $agora = [DateTimeOffset]::UtcNow
  $cert = $req.CreateSelfSigned($agora.AddDays(-1), $agora.AddYears(30))
  [IO.File]::WriteAllBytes($arq, $cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $senha))
  [IO.File]::WriteAllText($sen, $senha)
  Write-Host "Chave criada em $Pasta"
}
if ($SemGitHub) { return }
$url = 'https://github.com/luiscredie/inkwell/settings/secrets/actions/new'
Write-Host ''; Write-Host '1) Vai abrir o GitHub. Em "Name" escreva:  ANDROID_UPLOAD_KEY_B64'
Write-Host '   Em "Secret" cole com Ctrl+V (ja esta copiado) e clique em "Add secret".'
Set-Clipboard ([Convert]::ToBase64String([IO.File]::ReadAllBytes($arq))); Start-Process $url
Read-Host '   Feito? Aperte Enter' | Out-Null
Write-Host '2) De novo, em "Name" escreva:  ANDROID_UPLOAD_KEY_PASSWORD'
Write-Host '   Em "Secret" cole com Ctrl+V e clique em "Add secret".'
Set-Clipboard ([IO.File]::ReadAllText($sen)); Start-Process $url
Read-Host '   Feito? Aperte Enter' | Out-Null
Set-Clipboard ' '
Write-Host ''; Write-Host "Pronto. Guarde uma copia da pasta $Pasta em lugar seguro (pen drive ou gerenciador de senhas)."
Read-Host 'Aperte Enter para fechar' | Out-Null
