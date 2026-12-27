param(
    [Parameter(Mandatory)][ValidateRange(1024, 65535)][int]$Port,
    [Parameter(Mandatory)][ValidatePattern('^Vulkan[0-9]+$')][string]$Device
)

$ErrorActionPreference = 'Stop'
if (-not $env:LLAMA_API_KEY) { throw 'Missing local session key.' }
$directory = Join-Path $env:USERPROFILE '.codex/local-data/RESERVE/preview-runtime/qwen3.5-4b'
$binary = Join-Path $directory 'llama-b13368/llama-server.exe'
$model = Join-Path $directory 'Qwen3.5-4B-Q4_K_M.gguf'
$launch = @('--offline', '--host', '127.0.0.1', '--port', $Port, '--no-webui', '--no-slots',
    '--log-disable', '--no-mmproj', '--parallel', '1', '--cache-ram', '0', '--no-cache-prompt',
    '--device', $Device, '-ngl', 'all', '-c', '2048', '-t', '3',
    '--reasoning', 'auto', '--reasoning-budget', '256', '--reasoning-format', 'deepseek',
    '--alias', 'reserve-qwen35-4b', '-m', ('"{0}"' -f $model))
$server = Start-Process -FilePath $binary -WorkingDirectory $directory -ArgumentList $launch -WindowStyle Hidden -PassThru
try {
    # 이 실행에서 연 루프백 포트만 사용해요. JVM이 강제 종료돼도 파이프가 닫혀 모델을 정리해요.
    $closed = [Console]::OpenStandardInput().ReadAsync([byte[]]::new(1), 0, 1)
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    while (-not $server.HasExited -and -not $closed.IsCompleted -and [DateTime]::UtcNow -lt $deadline) {
        if (Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort $Port -OwningProcess $server.Id -ErrorAction SilentlyContinue) {
            [Console]::WriteLine('ready')
            while (-not $closed.IsCompleted -and -not $server.WaitForExit(500)) {}
            break
        }
        Start-Sleep -Milliseconds 300
    }
} finally {
    if (-not $server.HasExited) { Stop-Process -InputObject $server -ErrorAction SilentlyContinue }
}
