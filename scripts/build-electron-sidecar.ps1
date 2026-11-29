$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $root 'electron/sidecar/ShiftHardwareHost.csproj'
$publish = Join-Path $root 'electron/sidecar/publish'
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { throw 'Install the .NET 8 SDK and ensure NuGet package sources are reachable.' }
if (Test-Path $publish) { Remove-Item -Recurse -Force $publish }
New-Item -ItemType Directory -Force -Path $publish | Out-Null
dotnet publish $project -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o $publish
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed.' }
$exe = Join-Path $publish 'shift-hardware-host.exe'
if (-not (Test-Path $exe -PathType Leaf)) { throw "Expected self-contained sidecar was not produced: $exe" }
Write-Host "Built $exe"
Write-Host 'Optional: place a reviewed PresentMon.exe at assets/bin/PresentMon.exe before building the installer.'
