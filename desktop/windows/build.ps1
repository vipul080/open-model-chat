# Builds desktop\build\Open-Model-Chat-Setup.exe. Needs Inno Setup 6, Visual Studio's build tools (for Microsoft's runtime files) and Python 3.12 or later.
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\..\.."
$version = (Get-Content web\package.json -Raw | ConvertFrom-Json).version
$out = "$PWD\desktop\build"; $parts = "$out\windows-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
python desktop\parts.py windows-x64 $parts
if ($LASTEXITCODE) { exit 1 }
# the engine needs Microsoft's C++ runtime, which not every computer has; it may be passed on together with an app
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath
$crt = Get-ChildItem "$vs\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT" -Directory | Sort-Object FullName | Select-Object -Last 1
if (-not $crt) { throw "Microsoft's C++ runtime files weren't found" }
Copy-Item "$crt\*.dll" "$parts\app\engine\"
Write-Host "Runtime files from $crt"
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" /Q "/DVersion=$version" "/DParts=$parts" "/DOut=$out" desktop\windows\setup.iss
if ($LASTEXITCODE) { exit 1 }
Get-Item "$out\Open-Model-Chat-Setup.exe" | ForEach-Object { "BUILT $($_.FullName), $([math]::Round($_.Length / 1MB)) MB" }
