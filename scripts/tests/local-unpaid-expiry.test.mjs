import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('../start-local-preview-backend.ps1', import.meta.url));
const jar = path.resolve(path.dirname(launcher), '../backend/build/libs/expiry-contract-test.jar');
const scoped = { DisableBackgroundJobs: true, EnableUnpaidExpiry: true, UnpaidExpiryReservationId: 41, UnpaidExpiryMinutes: 5 };

test('preview launches only the explicitly scoped expiry worker', () => {
    const cases = [
        {}, { StartupCheck: true }, scoped,
        { ...scoped, StartupCheck: true }, { ...scoped, DisableBackgroundJobs: false },
        { ...scoped, EnableUnpaidExpiry: false }, { EnableUnpaidExpiry: true, DisableBackgroundJobs: true },
        { ...scoped, UnpaidExpiryReservationId: 0 }, { ...scoped, UnpaidExpiryMinutes: 16 },
        { DisableBackgroundJobs: true, EnableUnpaidExpiry: true, UnpaidExpiryReservationId: 41 },
        { DisableBackgroundJobs: true, EnableUnpaidExpiry: true, UnpaidExpiryMinutes: 5 },
    ];
    // 기동 인수만 캡처하고 실제 설정·JAR·네트워크·다른 프로세스에는 접근하지 않는다.
    const harness = `
        $ErrorActionPreference = 'Stop'
        function Resolve-Path { param($LiteralPath) [pscustomobject]@{ Path = $env:RESERVE_TEST_JAR } }
        function Test-Path { param($LiteralPath, $PathType) return $LiteralPath -eq 'synthetic-java' }
        function New-Item { param($ItemType, $Path, [switch]$Force) }
        function Copy-Item { param($LiteralPath, $Destination) }
        function Get-Item { param($LiteralPath) [pscustomobject]@{ IsReadOnly = $false } }
        function Get-Content { throw 'The synthetic launch must not read real settings' }
        function Get-NetTCPConnection { param($State, $LocalPort, $ErrorAction) }
        function Get-FileHash { param($LiteralPath, $Algorithm) [pscustomobject]@{ Hash = ('0' * 64) } }
        function Start-Process {
            param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, $RedirectStandardOutput, $RedirectStandardError, [switch]$PassThru)
            $global:expiryArguments = @($ArgumentList | Where-Object { $_ -like '--reserve.preview.*unpaid-expiry*' })
            [pscustomobject]@{ Id = 1 }
        }
        $results = foreach ($case in ($env:RESERVE_TEST_CASES | ConvertFrom-Json)) {
            $settings = @{ JarPath = $env:RESERVE_TEST_JAR; JavaPath = 'synthetic-java' }
            foreach ($option in $case.PSObject.Properties) { $settings[$option.Name] = $option.Value }
            $global:expiryArguments = $null
            try {
                & $env:RESERVE_TEST_LAUNCHER @settings | Out-Null
                [pscustomobject]@{ accepted = $true; arguments = $global:expiryArguments }
            } catch {
                [pscustomobject]@{ accepted = $false; arguments = $global:expiryArguments }
            }
        }
        $results | ConvertTo-Json -Depth 3 -Compress
    `;
    const result = spawnSync(process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
        ['-NoProfile', '-NonInteractive', '-Command', harness], {
            encoding: 'utf8',
            timeout: 30_000,
            env: { ...process.env, RESERVE_TEST_LAUNCHER: launcher, RESERVE_TEST_JAR: jar, RESERVE_TEST_CASES: JSON.stringify(cases) },
        });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const [normal, diagnostic, scopedLaunch, ...invalid] = JSON.parse(result.stdout);
    const disabled = ['--reserve.preview.unpaid-expiry-enabled=false', '--reserve.preview.scoped-unpaid-expiry-enabled=false'];
    for (const launch of [normal, diagnostic]) {
        assert.equal(launch.accepted, true);
        assert.deepEqual(launch.arguments, disabled);
    }
    assert.equal(scopedLaunch.accepted, true);
    assert.deepEqual(scopedLaunch.arguments, [
        '--reserve.preview.unpaid-expiry-enabled=false', '--reserve.preview.scoped-unpaid-expiry-enabled=true',
        '--reserve.preview.unpaid-expiry-reservation-id=41', '--reserve.preview.unpaid-expiry-minutes=5',
    ]);
    for (const launch of invalid) {
        assert.equal(launch.accepted, false);
        assert.equal(launch.arguments, null);
    }
});
