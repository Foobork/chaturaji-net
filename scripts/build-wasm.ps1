param(
    [string]$FlutterajiEngine = "..\flutteraji\engine",
    [string]$NnueFile = "..\flutteraji\nnue\checkpoints\gen16.nnue",
    [string]$OutDir = "apps\web\public\engine"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$EngineDir = Resolve-Path (Join-Path $Root $FlutterajiEngine)
$TargetDir = Join-Path $Root $OutDir
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$Empp = Get-Command em++ -ErrorAction SilentlyContinue
if (-not $Empp) {
    throw "em++ not found in PATH. Activate emsdk first (e.g. C:\Users\$env:USERNAME\emsdk\emsdk_env.ps1)."
}

$ExportedFns = @(
    "_engine_create",
    "_engine_destroy",
    "_engine_load_nnue",
    "_engine_set_position",
    "_engine_search",
    "_engine_get_best_move",
    "_engine_get_eval",
    "_engine_is_game_over",
    "_malloc",
    "_free"
) -join ","

Write-Host "Compiling Flutteraji engine from $EngineDir -> $TargetDir\chaturaji.mjs + chaturaji.wasm..."
& em++ `
    -O3 -std=c++17 -msimd128 `
    -I "$EngineDir" `
    "$EngineDir\board.cpp" `
    "$EngineDir\nnue.cpp" `
    "$EngineDir\api.cpp" `
    -s MODULARIZE=1 `
    -s EXPORT_ES6=1 `
    -s ENVIRONMENT=worker,web,node `
    -s ALLOW_MEMORY_GROWTH=1 `
    -s INITIAL_MEMORY=67108864 `
    -s STACK_SIZE=4194304 `
    -s EXPORTED_FUNCTIONS="[$ExportedFns]" `
    -s EXPORTED_RUNTIME_METHODS="['ccall','cwrap','FS']" `
    -o "$TargetDir\chaturaji.mjs"

if ($LASTEXITCODE -ne 0) {
    throw "em++ failed with exit code $LASTEXITCODE"
}

$NnuePath = Join-Path $Root $NnueFile
if (Test-Path $NnuePath) {
    Copy-Item $NnuePath (Join-Path $TargetDir "gen16.nnue") -Force
    Write-Host "Copied $(Split-Path $NnuePath -Leaf) to $TargetDir\gen16.nnue"
}

Write-Host "WASM build complete!"
