param(
    [string]$JarPath = '',
    [string]$JavaPath = '',
    [ValidateRange(1024, 65535)][int]$Port = 8080,
    [switch]$StartupCheck,
    [switch]$DisableBackgroundJobs,
    [switch]$EnableTestSettlement,
    [switch]$EnableUnpaidExpiry,
    [switch]$AllowOneAdminMfaReset,
    [switch]$RequireAdminMfa,
    [ValidateRange(0, [long]::MaxValue)][long]$BusinessPlanTestMemberId = 0,
    [switch]$EnableMockPlanRenewal,
    [switch]$EnableLocalAi,
    [switch]$EnableOfflineAi,
    [switch]$EnableLocalBulkMail,
    [switch]$EnableLocalAiTerra,
    [DateTimeOffset]$AiFreeCreditsUntil,
    [ValidateRange(1, [long]::MaxValue)][long]$UnpaidExpiryReservationId,
    [ValidateRange(1, 15)][int]$UnpaidExpiryMinutes
)

$ErrorActionPreference = 'Stop'
if ($EnableLocalBulkMail -and (-not $DisableBackgroundJobs -or $StartupCheck)) {
    throw 'Bulk mail simulation requires -DisableBackgroundJobs and cannot run during StartupCheck.'
}
if ($EnableTestSettlement -and (-not $DisableBackgroundJobs -or $StartupCheck)) {
    throw 'TEST settlement requires -DisableBackgroundJobs and cannot run during StartupCheck.'
}
$hasExpiryTarget = $PSBoundParameters.ContainsKey('UnpaidExpiryReservationId')
$hasExpiryLimit = $PSBoundParameters.ContainsKey('UnpaidExpiryMinutes')
if ($EnableUnpaidExpiry) {
    if (-not $DisableBackgroundJobs -or $StartupCheck) {
        throw 'Unpaid expiry requires -DisableBackgroundJobs and cannot run during StartupCheck.'
    }
    if (-not $hasExpiryTarget -or -not $hasExpiryLimit) {
        throw 'Unpaid expiry requires -UnpaidExpiryReservationId and -UnpaidExpiryMinutes (1 to 15).'
    }
} elseif ($hasExpiryTarget -or $hasExpiryLimit) {
    throw 'Unpaid expiry options require -EnableUnpaidExpiry.'
}
if ($AllowOneAdminMfaReset -and (-not $DisableBackgroundJobs -or $StartupCheck)) {
    throw 'One-time admin MFA reset requires -DisableBackgroundJobs and cannot run during StartupCheck.'
}
if ($BusinessPlanTestMemberId -ne 0 -and (-not $DisableBackgroundJobs -or $StartupCheck)) {
    throw 'TEST plan checkout requires -DisableBackgroundJobs and cannot run during StartupCheck.'
}
if ($EnableMockPlanRenewal -and $BusinessPlanTestMemberId -eq 0) {
    throw 'Mock renewal requires -BusinessPlanTestMemberId.'
}
if ($EnableOfflineAi -and ($EnableLocalAi -or $EnableLocalAiTerra -or $StartupCheck -or $PSBoundParameters.ContainsKey('AiFreeCreditsUntil'))) {
    throw 'Offline AI cannot be combined with provider options or StartupCheck.'
}
if ($EnableLocalAi -and ($StartupCheck -or $AiFreeCreditsUntil -le [DateTimeOffset]::UtcNow)) {
    throw 'Local AI requires -AiFreeCreditsUntil with the verified free-credit deadline and cannot run during StartupCheck.'
}
if ($EnableLocalAiTerra -and -not $EnableLocalAi) {
    throw '-EnableLocalAiTerra requires -EnableLocalAi.'
}
$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not $PSBoundParameters.ContainsKey('JavaPath')) {
    $JavaPath = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cache/reserve-java/v21.0.13/jdk21.0.13_0/bin/java.exe'
}
if (-not $JarPath) {
    $buildFile = Get-Content -LiteralPath (Join-Path $repoRoot 'backend/build.gradle') -Raw
    $versionMatch = [regex]::Match($buildFile, "(?m)^version\s*=\s*'([^']+)'")
    if (-not $versionMatch.Success) { throw 'Cannot determine the current backend version. Supply -JarPath.' }
    $JarPath = Join-Path $repoRoot ('backend/build/libs/reserve-{0}.jar' -f $versionMatch.Groups[1].Value)
}
$sourceJar = (Resolve-Path -LiteralPath $JarPath).Path
$buildRoot = [IO.Path]::GetFullPath((Join-Path $repoRoot 'backend/build/libs')) + [IO.Path]::DirectorySeparatorChar
if (-not $sourceJar.StartsWith($buildRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The preview JAR must be an existing build from this checkout.'
}
if ([string]::IsNullOrWhiteSpace($JavaPath) -or -not (Test-Path -LiteralPath $JavaPath -PathType Leaf)) {
    throw 'The selected Java executable is unavailable. Prepare the verified Corretto 21.0.13 preview cache or select an installed runtime explicitly with -JavaPath; no fallback runtime was selected.'
}
if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
    throw "Port $Port is already in use. Stop the intended local preview before starting another one."
}

$jarHash = (Get-FileHash -LiteralPath $sourceJar -Algorithm SHA256).Hash.ToLowerInvariant()
$localProperties = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.codex/local-data/RESERVE/local.properties'
$logDir = Join-Path $repoRoot 'backend/build'
$logName = if ($Port -eq 8080) { 'reserve' } else { "reserve-$Port" }

function Read-AiProjectKey {
    if (-not ('ReserveLocalPreview.WindowsCredential' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace ReserveLocalPreview {
    public static class WindowsCredential {
        [StructLayout(LayoutKind.Sequential)]
        private struct Credential {
            public uint Flags, Type;
            public IntPtr TargetName, Comment;
            public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
            public uint BlobSize;
            public IntPtr Blob;
            public uint Persist, AttributeCount;
            public IntPtr Attributes, TargetAlias, UserName;
        }

        [DllImport("Advapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);

        [DllImport("Advapi32.dll", ExactSpelling = true)]
        private static extern void CredFree(IntPtr credential);

        public static string Read(string target) {
            IntPtr pointer;
            if (!CredReadW(target, 1, 0, out pointer)) {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            try {
                var credential = Marshal.PtrToStructure<Credential>(pointer);
                if (credential.Blob == IntPtr.Zero || credential.BlobSize == 0 || credential.BlobSize % 2 != 0) {
                    throw new InvalidOperationException("The generic credential has no Unicode password.");
                }
                return Marshal.PtrToStringUni(credential.Blob, checked((int)(credential.BlobSize / 2)));
            } finally {
                CredFree(pointer);
            }
        }
    }
}
'@
    }
    $key = [ReserveLocalPreview.WindowsCredential]::Read('RESERVE/openai-api-key')
    if ($key -cnotmatch '^sk-(?:proj|svcacct)-[A-Za-z0-9_-]+\z') {
        throw 'The RESERVE AI credential must contain an OpenAI project or service account API key.'
    }
    return $key
}

# IDE 파일을 수정하거나 비밀값을 출력하지 않고 기존 로컬 설정을 읽는다.
$environmentBefore = @{}
$allowedNames = @('AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'CHAT_IMAGE_ENCRYPTION_KEY',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'HOLIDAY_API_KEY', 'JWT_SECRET_KEY',
    'KAKAO_CLIENT_ID', 'KAKAO_CLIENT_SECRET', 'KAKAO_REST_API_KEY', 'MAIL_WEBHOOK_SECRET',
    'NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET', 'RESEND_API_KEY', 'TOURISM_API_SERVICE_KEY')
$workspacePath = Join-Path $repoRoot 'backend/.idea/workspace.xml'
try {
    if (Test-Path -LiteralPath $workspacePath) {
        [xml]$workspace = Get-Content -LiteralPath $workspacePath -Raw -Encoding UTF8
        $configuration = $workspace.SelectSingleNode("//component[@name='RunManager']/configuration[@name='ReserveApplication'][envs/env]")
        foreach ($entry in $configuration.envs.env) {
            if ($entry.name -notin $allowedNames) { continue }
            $environmentBefore[$entry.name] = [Environment]::GetEnvironmentVariable($entry.name, 'Process')
            [Environment]::SetEnvironmentVariable($entry.name, $entry.value, 'Process')
        }
    }
    $stdout = Join-Path $logDir "$logName.out.log"
    $stderr = Join-Path $logDir "$logName.err.log"
    $launchArguments = @('-jar', ('"{0}"' -f $sourceJar),
        '--spring.profiles.active=local', '--spring.jpa.hibernate.ddl-auto=validate',
        '--spring.devtools.restart.enabled=false', '--server.address=127.0.0.1', "--server.port=$Port")
    $trust = if (Test-Path -LiteralPath $localProperties -PathType Leaf) {
        Select-String -LiteralPath $localProperties -Pattern '^\s*reserve\.receipt-signing\.java-trust-store\s*=\s*(.+)$' |
            Select-Object -Last 1
    }
    if ($trust) {
        $receiptTrust = (Resolve-Path -LiteralPath $trust.Matches[0].Groups[1].Value.Trim()).Path
        $launchArguments = @(('"-Djavax.net.ssl.trustStore={0}"' -f $receiptTrust),
            '-Djavax.net.ssl.trustStoreType=PKCS12', '-Djavax.net.ssl.trustStorePassword=changeit') + $launchArguments
    }
    if ($StartupCheck -or $DisableBackgroundJobs) {
        $launchArguments += @('--reserve.scheduling.enabled=false', '--reservation.code-backfill.enabled=false',
            '--reserve.reservation-retention.enabled=false', '--reserve.reservation-retention.purge-enabled=false',
            '--reserve.reservation-consent.enabled=false')
    }
    # 이전 JAR나 로컬 설정에 남은 전체 예약 조회를 명령줄에서 차단한다.
    $launchArguments += '--reserve.preview.unpaid-expiry-enabled=false'
    if ($EnableLocalBulkMail) {
        $launchArguments += '--reserve.mail.bulk.enabled=true'
    }
    if ($EnableUnpaidExpiry) {
        $launchArguments += @('--reserve.preview.scoped-unpaid-expiry-enabled=true',
            "--reserve.preview.unpaid-expiry-reservation-id=$UnpaidExpiryReservationId",
            "--reserve.preview.unpaid-expiry-minutes=$UnpaidExpiryMinutes")
    } else {
        $launchArguments += '--reserve.preview.scoped-unpaid-expiry-enabled=false'
    }
    if ($EnableTestSettlement) {
        $launchArguments += '--reserve.settlement.test-enabled=true'
    }
    if ($AllowOneAdminMfaReset) {
        $launchArguments += '--reserve.preview.admin-mfa-reset-once=true'
    }
    if ($AllowOneAdminMfaReset -or $RequireAdminMfa) {
        $launchArguments += '--reserve.mfa.enabled=true'
    }
    if ($BusinessPlanTestMemberId -ne 0) {
        $launchArguments += "--reserve.business-plan.test-member-id=$BusinessPlanTestMemberId"
        if ($EnableMockPlanRenewal) {
            $launchArguments += '--reserve.business-plan.mock-renewal-enabled=true'
        }
    }
    if ($EnableOfflineAi) {
        $environmentBefore['OPENAI_API_KEY'] = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY', 'Process')
        [Environment]::SetEnvironmentVariable('OPENAI_API_KEY', $null, 'Process')
        $launchArguments += @('--reserve.ai.enabled=true', '--reserve.ai.offline-only=true', '--reserve.rag.faq-local=true',
            '--reserve.rag.store-local=true', '--reserve.rag.enabled=false', '--reserve.rag.reindex=false',
            '--reserve.ai.terra-enabled=false', '--reserve.ai.free-credit-until=1970-01-01T00:00:00Z')
        if (-not $StartupCheck) {
            $watchDirectory = Join-Path (Split-Path -Parent $localProperties) "preview-runtime/watch-events-$Port"
            $launchArguments += ('"--reserve.ai.watch-publication-directory={0}"' -f $watchDirectory)
        }
    } elseif ($EnableLocalAi) {
        $environmentBefore['OPENAI_API_KEY'] = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY', 'Process')
        [Environment]::SetEnvironmentVariable('OPENAI_API_KEY', (Read-AiProjectKey), 'Process')
        # 결제 수단이 없는 무료 크레딧 상태에서 확인한 기한만 로컬 미리보기에 전달한다.
        $cutoff = $AiFreeCreditsUntil.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture)
        $launchArguments += @('--reserve.ai.enabled=true', "--reserve.ai.free-credit-until=$cutoff")
        if ($EnableLocalAiTerra) {
            $launchArguments += '--reserve.ai.terra-enabled=true'
        }
    }
    if ($StartupCheck) {
        # 진단 기동은 데이터 보정·예약·환불 작업을 실행하지 않는다.
        $launchArguments += @('--spring.datasource.hikari.read-only=true', '--reserve.redis.enabled=false',
            '--reserve.admission.enabled=false', '--reserve.service-admission.enabled=false', '--feed.media.local-enabled=false')
    }
    if ($BusinessPlanTestMemberId -ne 0 -or $EnableLocalAi -or $EnableOfflineAi -or $StartupCheck) {
        # 여러 미리보기 옵션을 함께 쓰면 빈 값이 쉼표로 합쳐지므로 한 번만 전달한다.
        $launchArguments += '--sentry.dsn='
    }
    $process = Start-Process -FilePath $JavaPath -ArgumentList $launchArguments `
        -WorkingDirectory (Join-Path $repoRoot 'backend') -WindowStyle Hidden `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    [pscustomobject]@{ ProcessId = $process.Id; Port = $Port; JarSha256 = $jarHash; RuntimeJar = $sourceJar;
        StandardOutput = $stdout; StandardError = $stderr }
} finally {
    foreach ($name in $environmentBefore.Keys) {
        [Environment]::SetEnvironmentVariable($name, $environmentBefore[$name], 'Process')
    }
}
