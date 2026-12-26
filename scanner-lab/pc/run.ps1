# Windows 11, one command from the repository folder:  powershell -ExecutionPolicy Bypass -File scanner-lab\pc\run.ps1 [bench|train]
param([string]$Mode = "bench", [string]$Distro = "Ubuntu-24.04")
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path -replace '\\', '/'
$wsl = (wsl -d $Distro wslpath -a "$repo")
if ($LASTEXITCODE -ne 0) { Write-Error "WSL '$Distro' nao encontrado. Veja: wsl -l"; exit 1 }
$wsl = $wsl.Trim()
# a Windows checkout may have given the script CRLF line ends: a clean copy runs, on this same repository
wsl -d $Distro -- bash -lc "tr -d '\r' < '$wsl/scanner-lab/pc/run.sh' > /tmp/inkwell-scanner-run.sh && INKWELL_REPO='$wsl' bash /tmp/inkwell-scanner-run.sh $Mode"
exit $LASTEXITCODE
