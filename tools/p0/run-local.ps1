$ErrorActionPreference = 'Stop'
$downloads = Join-Path $env:USERPROFILE 'Downloads'
$matchups = Join-Path $downloads 'inkwell-p0-matchups.json'
if (!(Test-Path $matchups)) { throw "Falta $matchups" }
Push-Location $PSScriptRoot
try {
    $dir = wsl.exe -d Ubuntu-24.04 --cd $downloads --exec /bin/pwd -P
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($dir)) { throw "Downloads inacessivel no WSL: $downloads" }
    $dir = $dir.Trim()
    # Optional: Linux paths (":"-separated) where native replays were found before.
    $extra = if ($env:INKWELL_REPLAY_ROOTS) { $env:INKWELL_REPLAY_ROOTS } else { '' }
    wsl.exe -d Ubuntu-24.04 --exec env "INKWELL_DOWNLOADS=$dir" "INKWELL_MATCHUPS=$dir/inkwell-p0-matchups.json" "INKWELL_REPLAY_ROOTS=$extra" sh homologate.sh
    if ($LASTEXITCODE) { throw "Homologação interrompida. Veja a primeira falha acima." }
    $snippet = 'import pathlib,zipfile; p=pathlib.Path.home()/".local/share/inkwell-ai-lab/p0-private-export/latest-run"; import os; z=zipfile.ZipFile(pathlib.Path(os.environ["OUT"])/"inkwell-p0-resultado.zip","w",zipfile.ZIP_DEFLATED); [z.write(p/f,f) for f in ("report.json","observed-losses.json")]; z.close()'
    $snippet | wsl.exe -d Ubuntu-24.04 --exec env "OUT=$dir" python3 -
    if ($LASTEXITCODE) { throw "Falha ao copiar resultado" }
    Write-Host "$downloads\inkwell-p0-resultado.zip"
} finally { Pop-Location }
