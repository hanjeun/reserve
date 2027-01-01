import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const read = path => fs.readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const workflow = require('js-yaml').load(read('.github/workflows/CI.yml'));
const backend = workflow.jobs['build-backend'];
const frontend = workflow.jobs['build-frontend'];
const cd = require('js-yaml').load(read('.github/workflows/CD.yml'));
const deployment = cd.jobs['deploy-backend'];
const backendTests = workflow.jobs['test-backend'];
const frontendTests = workflow.jobs['test-frontend'];
const frontendCoreTests = workflow.jobs['test-frontend-core'];
const prepareFrontendTests = workflow.jobs['prepare-frontend-tests'];
const frontendBrowserTests = workflow.jobs['test-frontend-browser'];
const staging = cd.jobs['stage-release'];
const detectionScript = read('scripts/detect-active-upstream.sh');
const step = (job, id) => job.steps.find(entry => entry.id === id);

test('the assistant pilot keeps its key in production secrets and validates its limits before launch', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const flag = 'RESERVE_AI_PILOT_ENABLED';
    const apiKey = 'RESERVE_AI_PILOT_API_KEY';
    const members = 'RESERVE_AI_PILOT_MEMBER_IDS';
    const requestLimit = 'RESERVE_AI_PILOT_MAX_REQUESTS';
    const creditExpiry = 'RESERVE_AI_PILOT_FREE_CREDIT_UNTIL';
    const verifiedExpiry = 'RESERVE_AI_PILOT_VERIFIED_UNTIL';
    const names = [flag, apiKey, members, requestLimit, creditExpiry, verifiedExpiry];
    assert.match(launch.env[flag], /vars\.RESERVE_AI_PILOT_ENABLED \|\| 'false'/);
    assert.match(launch.env[apiKey], /vars\.RESERVE_AI_PILOT_ENABLED == 'true' && secrets\.RESERVE_AI_PILOT_API_KEY/);
    for (const name of names) {
        assert.ok(launch.with.envs.split(',').includes(name), name);
        for (const color of ['blue', 'green']) {
            const compose = read('infra/compose/docker-compose-' + color + '.yml');
            assert.ok(compose.includes('- ' + name + '=$' + '{' + name + ':-'), name);
        }
    }
    const script = launch.with.script;
    const start = script.indexOf('case "$RESERVE_AI_PILOT_ENABLED" in');
    const end = script.indexOf('\nesac', start);
    assert.ok(start >= 0 && end > start && end < script.indexOf('sudo -E docker compose'));
    const guard = script.slice(start, end + '\nesac'.length);
    const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
    const disabled = { [flag]: 'false', [apiKey]: '', [members]: '', [requestLimit]: '', [creditExpiry]: '', [verifiedExpiry]: '' };
    const enabled = { [flag]: 'true', [apiKey]: 'fixture-pilot-key', [members]: '7,8', [requestLimit]: '25',
        [creditExpiry]: '2026-12-13T15:00:00Z', [verifiedExpiry]: '2026-12-13T14:59:00Z' };
    const run = env => spawnSync(bash, ['-c', 'set -eu\n' + guard], {
        encoding: 'utf8', timeout: 5000, env: { ...process.env, ...env },
    });
    assert.equal(run(disabled).status, 0);
    assert.equal(run(enabled).status, 0);
    for (const [name, value] of [[flag, 'unexpected'], [apiKey, ''], [members, '*'], [requestLimit, '301'], [verifiedExpiry, 'tomorrow']]) {
        const failed = run({ ...enabled, [name]: value });
        assert.equal(failed.status, 1);
        assert.doesNotMatch(failed.stdout + failed.stderr, /fixture-pilot-key/);
    }
});

test('candidate and recovery must be able to use the existing application log before startup', () => {
    const transfer = deployment.steps.find(entry => entry.name === 'Deploy deployment guards to EC2');
    assert.ok(transfer.with.source.split(',').includes('scripts/check-release-log-access.sh'));
    const start = deployment.steps.find(entry => entry.name === 'Docker compose up (target)').with.script;
    const call = 'sudo bash /home/ubuntu/scripts/check-release-log-access.sh "$RESERVE_IMAGE_REFERENCE" "$CURRENT_IMAGE"';
    assert.ok(start.indexOf(call) > start.indexOf('sudo docker pull "$RESERVE_IMAGE_REFERENCE"'));
    assert.ok(start.indexOf(call) < start.indexOf('sudo -E docker compose'));
    const guard = read('scripts/check-release-log-access.sh').replaceAll('\r\n', '\n');
    const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
    const images = ['sha256:' + 'a'.repeat(64), 'sha256:' + 'b'.repeat(64)];
    const mock = [
        'docker() {',
        '  [[ "$*" == *"--pull=never --network none --read-only --cap-drop ALL"* && "$*" == *"--security-opt no-new-privileges"* ]] || return 92',
        '  [[ "$*" == *"--mount type=bind,src=/var/log/reserve,dst=/var/log/reserve"* && "$*" == *"--entrypoint sh"* ]] || return 93',
        '  [[ "$*" != *"--user"* && "$*" != *"$DENIED"* ]] || return 94',
        '  echo inspected',
        '}',
    ].join('\n');
    const run = (references, denied = 'unmatched-digest') => spawnSync(bash, ['-c', mock + '\n' + guard, '_', ...references], {
        encoding: 'utf8', timeout: 5000, env: { ...process.env, DENIED: denied },
    });
    const ok = run(images);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout.trim(), 'inspected\ninspected');
    for (const denied of images) assert.notEqual(run(images, denied).status, 0);
    for (const refs of [[], [images[0]], [images[0], 'reserve:latest']]) {
        const invalid = run(refs);
        assert.equal(invalid.status, 2);
        assert.equal(invalid.stdout, '');
    }
});

test('actual JAR review and profile compatibility is mandatory in image build, CI and both deployment boundaries', () => {
    const dockerfile = read('backend/Dockerfile');
    assert.match(dockerfile, /COPY --chown=appuser:appgroup tools\/VerifyReleaseCompatibility\.java/);
    assert.match(dockerfile, /javac -d \/opt\/reserve\/compat/);
    assert.match(dockerfile, /java -Xmx96m -cp \/opt\/reserve\/compat VerifyReleaseCompatibility \/app\.jar/);
    assert.ok(dockerfile.indexOf('LABEL reserve.compat-loader="nested-jar-v1"') > dockerfile.indexOf('VerifyReleaseCompatibility /app.jar'));
    assert.ok(read('backend/.dockerignore').includes('!tools/VerifyReleaseCompatibility.java'));
    const build = backend.steps.findIndex(entry => entry.name === 'Build Docker image');
    const probe = backend.steps.findIndex(entry => entry.name === 'Verify actual backend JAR compatibility');
    const scan = backend.steps.findIndex(entry => entry.name === 'Scan backend image vulnerabilities');
    assert.ok(build >= 0 && probe > build && scan > probe);
    assert.match(backend.steps[probe].run, /IMAGE_ID=\$\(docker image inspect --format '\{\{\.Id\}\}'/);
    assert.match(backend.steps[probe].run, /bash scripts\/check-release-compatibility-image\.sh "\$IMAGE_ID"/);
    assert.equal(backend.steps[probe]['continue-on-error'], undefined);
    const toolTests = backendTests.steps.find(entry => entry.name === 'Test actual JAR compatibility verifier');
    assert.equal(toolTests.run, 'node --test scripts/tests/release-compatibility.test.mjs');
    assert.equal(toolTests.if, "steps.evidence.outputs.reused != 'true'");
    assert.match(detectionScript, /cat "\$\(dirname "\$0"\)\/check-release-compatibility-image\.sh"/);
    assert.ok(detectionScript.indexOf('check_release_compatibility_image "$ACTIVE_IMAGE"') < detectionScript.indexOf('echo "DETECTED_UPSTREAM='));
    const transfer = deployment.steps.find(entry => entry.name === 'Deploy deployment guards to EC2');
    assert.ok(transfer.with.source.split(',').includes('scripts/check-release-compatibility-image.sh'));
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const check = 'sudo bash /home/ubuntu/scripts/check-release-compatibility-image.sh';
    assert.ok(launch.with.script.indexOf(check) > launch.with.script.indexOf('sudo docker pull'));
    assert.ok(launch.with.script.indexOf(check) < launch.with.script.indexOf('sudo -E docker compose'));
    assert.ok(launch.with.script.includes(check + ' "$RESERVE_IMAGE_REFERENCE" "$CURRENT_IMAGE"'));
    const cutover = deployment.steps.find(entry => entry.name === 'Cut over frontend and backend');
    assert.ok(cutover.with.script.includes(check + ' "$COMPATIBLE_IMAGE"'));
    assert.ok(cutover.with.script.indexOf(check) < cutover.with.script.indexOf('trap rollback_cutover'));
    for (const entry of [launch, cutover]) assert.equal(entry['continue-on-error'], undefined);
});


test('optional store policy and profile controls check both actual JARs independently of the default-off deployment', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const cutover = deployment.steps.find(entry => entry.name === 'Cut over frontend and backend');
    const build = backend.steps.find(entry => entry.name === 'Verify actual backend JAR compatibility');
    const flags = ['RESERVE_BUSINESS_PLAN_ENABLED', 'RESERVE_PROFILE_ACTIVITY_CONTROLS_ENABLED',
        'RESERVE_MAIL_DELIVERY_LEDGER_ENABLED', 'RESERVE_CHAT_ANNOUNCEMENTS_ENABLED', 'RESERVE_AD_PAYMENT_CHECKOUT_TERMS_ENABLED'];
    for (const flag of flags) {
        assert.equal(launch.env[flag], "${{ vars." + flag + " || 'false' }}");
        assert.ok(launch.with.envs.split(',').includes(flag));
        for (const color of ['blue', 'green']) {
            assert.ok(read('infra/compose/docker-compose-' + color + '.yml').includes(flag + '=${' + flag + ':-false}'));
        }
    }
    for (const suffix of ['GATEWAY_TEST_ENABLED', 'TEST_MEMBER_ID', 'TEST_CARD_CHANNEL_KEY', 'TEST_NAVERPAY_CHANNEL_KEY', 'TEST_KCP_EASY_PAY_PROVIDERS']) {
        const name = 'RESERVE_BUSINESS_PLAN_' + suffix;
        assert.ok(launch.env[name]);
        assert.ok(launch.with.envs.split(',').includes(name));
        for (const color of ['blue', 'green']) {
            assert.ok(read('infra/compose/docker-compose-' + color + '.yml').includes(name + '=$' + '{' + name + ':-'));
        }
    }
    for (const [index, option] of ['business-plan', 'profile-controls'].entries()) {
        const flag = flags[index];
        assert.equal(cutover.env[flag], launch.env[flag]);
        assert.ok(cutover.with.envs.split(',').includes(flag));
        const expected = '"--' + option + '=$' + flag + '"';
        for (const step of [launch, cutover]) {
            const command = step.with.script.split('\n').find(line => line.includes('scripts/check-release-compatibility-image.sh'));
            assert.ok(command.includes(expected));
        }
        const selector = index === 0 ? 'store/BusinessPlanIntegrationTest.java' : 'chat/DirectChatAccessTest.java';
        assert.ok(build.run.split('\n').some(line => line.includes(selector) && line.includes('--' + option + '=true')));
    }
    assert.ok(build.run.includes('"$IMAGE_ID" "${contracts[@]}"'));
});

test('shared authentication activation refuses an unsupported recovery image before startup and again at cutover', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const transfer = deployment.steps.find(entry => entry.name === 'Deploy deployment guards to EC2');
    const check = 'sudo bash /home/ubuntu/scripts/check-auth-limits-image.sh';
    assert.ok(transfer.with.source.split(',').includes('scripts/check-auth-limits-image.sh'));
    const preflight = launch.with.script.indexOf(check);
    assert.ok(preflight > launch.with.script.indexOf('sudo docker pull'));
    assert.ok(preflight < launch.with.script.indexOf('sudo -E docker compose'));
    assert.match(launch.with.script.slice(preflight).split('\n')[0], /"\$RESERVE_IMAGE_REFERENCE" "\$CURRENT_IMAGE"/);
    const cutover = deployment.steps.find(entry => entry.with?.script?.includes('RESERVE_CUTOVER'));
    assert.match(cutover.env.RESERVE_SECURITY_AUTH_LIMITS_ENABLED, /false/);
    assert.ok(cutover.with.envs.split(',').includes('RESERVE_SECURITY_AUTH_LIMITS_ENABLED'));
    assert.ok(cutover.with.script.includes(check + ' "$RESERVE_SECURITY_AUTH_LIMITS_ENABLED" "$COMPATIBLE_IMAGE"'));
    assert.match(read('backend/Dockerfile'), /LABEL reserve\.auth-compat="browser-sensitive-shared-limits-v1"/);
    for (const required of ['BrowserCookies.class', 'RedisAuthRateLimiter.class', 'redis/auth-rate-limit.lua', 'redis/ip-protection.lua'])
        assert.ok(read('backend/Dockerfile').includes(required));
    const image = 'sha256:' + 'a'.repeat(64);
    const recovery = 'sha256:' + 'b'.repeat(64);
    const script = read('scripts/check-auth-limits-image.sh');
    const run = (flag, first, second, references = [image, recovery]) => spawnSync(
        process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-c', `docker() { case "\${!#}" in "$TASK_IMAGE") printf '%s' "$TASK_FIRST" ;; "$TASK_RECOVERY") printf '%s' "$TASK_SECOND" ;; *) return 9 ;; esac; }
${script}`, '_', flag, ...references],
        { encoding: 'utf8', timeout: 5000, env: { ...process.env, TASK_IMAGE: image, TASK_RECOVERY: recovery, TASK_FIRST: first, TASK_SECOND: second } });
    const compatible = 'browser-sensitive-shared-limits-v1';
    assert.equal(run('false', '', '', ['invalid']).status, 0);
    assert.equal(run('true', compatible, compatible).status, 0);
    for (const [flag, first, second, references] of [
        ['true', compatible, '<no value>'], ['true', '', compatible], ['true', compatible, 'legacy'],
        ['maybe', compatible, compatible], ['true', compatible, compatible, ['mutable:latest']],
        ['true', compatible, compatible, []], ['true', compatible, compatible, ['sha256:' + 'c'.repeat(64)]],
    ]) {
        const result = run(flag, first, second, references);
        assert.ifError(result.error);
        assert.notEqual(result.status, 0, result.stderr + result.stdout);
    }
});

test('shared authentication activation requires Redis key epoch and a completed recovery wait before startup', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const names = ['RESERVE_SECURITY_AUTH_LIMITS_ENABLED', 'RESERVE_SECURITY_AUTH_LIMITS_FINGERPRINT_KEY', 'RESERVE_SECURITY_AUTH_LIMITS_EPOCH'];
    assert.match(launch.env[names[0]], /false/);
    for (const name of names) {
        assert.ok(launch.with.envs.split(',').includes(name));
        for (const color of ['blue', 'green']) assert.ok(read('infra/compose/docker-compose-' + color + '.yml').includes(name + '='));
    }
    const source = launch.with.script;
    const beginning = source.indexOf('case "${RESERVE_SECURITY_AUTH_LIMITS_ENABLED:-false}"');
    const end = source.indexOf('case "$RESERVE_SECURITY_IP_PROTECTION_ENABLED"', beginning);
    assert.ok(beginning >= 0 && end > beginning && end < source.indexOf('sudo docker pull'));
    const run = overrides => spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-c', 'set -eu\n' + source.slice(beginning, end)], { encoding: 'utf8', timeout: 5000,
            env: { ...process.env, RESERVE_SECURITY_AUTH_LIMITS_ENABLED: 'false', RESERVE_REDIS_ENABLED: 'false',
                RESERVE_SECURITY_AUTH_LIMITS_FINGERPRINT_KEY: '', RESERVE_SECURITY_AUTH_LIMITS_EPOCH: '', ...overrides } });
    assert.equal(run({}).status, 0);
    assert.notEqual(run({ RESERVE_SECURITY_AUTH_LIMITS_ENABLED: 'invalid' }).status, 0);
    const enabled = { RESERVE_SECURITY_AUTH_LIMITS_ENABLED: 'true', RESERVE_REDIS_ENABLED: 'true',
        RESERVE_SECURITY_AUTH_LIMITS_FINGERPRINT_KEY: 'synthetic-private-key', RESERVE_SECURITY_AUTH_LIMITS_EPOCH: 'synthetic-v1' };
    assert.equal(run(enabled).status, 0);
    for (const [name, value] of [[names[1], ''], [names[2], ''], ['RESERVE_REDIS_ENABLED', 'false']])
        assert.notEqual(run({ ...enabled, [name]: value }).status, 0);
    const ready = source.indexOf('prepare-ip-protection.py check-auth-limits');
    assert.ok(ready > 0 && ready < source.indexOf('check-deployment-memory.sh'));
    assert.ok(ready < source.indexOf('sudo -E docker compose'));
});

test('production forwards reservation protection settings and validates them before starting the target', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const prefix = 'RESERVE_RESERVATION_TURNSTILE_';
    const shared = 'RESERVE_RESERVATION_SHARED_LIMITS_ENABLED';
    const flags = [shared, prefix + 'ENABLED'];
    const names = [...flags, prefix + 'SITE_KEY', prefix + 'SECRET_KEY', prefix + 'HOSTNAME'];
    for (const name of flags) assert.ok(launch.env[name].includes('vars.' + name + " || 'false'"));
    assert.ok(launch.env[prefix + 'SECRET_KEY'].includes('secrets.' + prefix + 'SECRET_KEY'));
    for (const name of names) {
        assert.ok(launch.with.envs.split(',').includes(name));
        for (const side of ['blue', 'green']) {
            const compose = read('infra/compose/docker-compose-' + side + '.yml');
            const fallback = flags.includes(name) ? 'false' : '';
            assert.ok(compose.includes(name + '=${' + name + ':-' + fallback + '}'));
        }
    }

    const script = launch.with.script;
    const start = script.indexOf('case "$RESERVE_RESERVATION_SHARED_LIMITS_ENABLED"');
    const end = script.indexOf('case "$RESERVE_IMAGE_REFERENCE"', start);
    assert.ok(start >= 0 && end > start && end < script.indexOf('sudo docker pull'));
    assert.match(script, /check-network\s+sudo [^\n]+ check-redis/);
    const defaults = { [shared]: 'false', [prefix + 'ENABLED']: 'false', RESERVE_REDIS_ENABLED: 'false',
        RESERVE_REDIS_USERNAME: '', APP_FRONTEND_URL: 'https://app.reserve.it.kr',
        [prefix + 'SITE_KEY']: '', [prefix + 'SECRET_KEY']: '', [prefix + 'HOSTNAME']: '' };
    const run = settings => spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-eu', '-c', script.slice(start, end)], { encoding: 'utf8', timeout: 5000,
            env: { ...process.env, ...defaults, ...settings } });
    const enabled = { [shared]: 'true', [prefix + 'ENABLED']: 'true', RESERVE_REDIS_ENABLED: 'true',
        RESERVE_REDIS_USERNAME: 'reserve_app', [prefix + 'SITE_KEY']: 'fixture-site', [prefix + 'SECRET_KEY']: 'fixture-private',
        [prefix + 'HOSTNAME']: 'app.reserve.it.kr' };
    assert.equal(run({}).status, 0);
    assert.equal(run(enabled).status, 0);
    for (const [name, value] of [[shared, 'invalid'], [prefix + 'ENABLED', 'invalid'], ['RESERVE_REDIS_ENABLED', 'false'],
        ['RESERVE_REDIS_USERNAME', 'default'], [prefix + 'HOSTNAME', 'reserve.it.kr'], [prefix + 'SITE_KEY', ''],
        [prefix + 'SECRET_KEY', ''], [prefix + 'SITE_KEY', '1x' + '0'.repeat(20) + 'AA'],
        [prefix + 'SECRET_KEY', '1x' + '0'.repeat(31) + 'AA']]) {
        const failure = run({ ...enabled, [name]: value });
        assert.ifError(failure.error);
        assert.notEqual(failure.status, 0);
        assert.doesNotMatch(failure.stderr + failure.stdout, /fixture-private/);
    }
});

test('production keeps Resend receiving off by default and requires all inbound settings to enable it', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const flag = 'RESEND_INBOUND_ENABLED';
    const address = 'RESEND_INBOUND_ADDRESS';
    const secrets = ['RESEND_INBOUND_WEBHOOK_SECRET', 'RESEND_INBOUND_API_KEY'];
    const names = [flag, address, ...secrets];
    assert.ok(launch.env[flag].includes("vars.RESEND_INBOUND_ENABLED || 'false'"));
    assert.ok(launch.env[address].includes('vars.' + address));
    for (const secret of secrets) {
        assert.ok(launch.env[secret].includes("vars.RESEND_INBOUND_ENABLED == 'true' && secrets." + secret));
    }
    for (const name of names) {
        assert.ok(launch.with.envs.split(',').includes(name));
        const fallback = name === flag ? 'false' : '';
        for (const color of ['blue', 'green']) {
            assert.ok(read('infra/compose/docker-compose-' + color + '.yml').includes(name + '=${' + name + ':-' + fallback + '}'));
        }
    }

    const script = launch.with.script;
    const start = script.indexOf('case "$RESEND_INBOUND_ENABLED"');
    const end = script.indexOf('case "$RESERVE_RESERVATION_SHARED_LIMITS_ENABLED"', start);
    assert.ok(start >= 0 && end > start && end < script.indexOf('sudo docker pull'));
    const run = settings => spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-eu', '-c', script.slice(start, end)], { encoding: 'utf8', timeout: 5000,
            env: { ...process.env, [flag]: 'false', [address]: '', [secrets[0]]: '', [secrets[1]]: '', ...settings } });
    assert.equal(run({}).status, 0);
    const enabled = { [flag]: 'true', [address]: 'support@example.test',
        [secrets[0]]: 'fixture-signing-secret', [secrets[1]]: 'fixture-api-key' };
    assert.equal(run(enabled).status, 0);
    for (const [name, value] of [[flag, 'invalid'], [address, ''], ...secrets.map(secret => [secret, ''])]) {
        const failure = run({ ...enabled, [name]: value });
        assert.ifError(failure.error);
        assert.notEqual(failure.status, 0);
        assert.doesNotMatch(failure.stderr + failure.stdout, /fixture-(?:signing-secret|api-key)/);
    }
});

test('target app creation checks physical RAM immediately before compose and never ignores a rejection', () => {
    const validation = frontendCoreTests.steps.find(entry => entry.name === 'Validate operations scripts');
    assert.match(validation.run, /node --test[^\n]*scripts\/tests\/deployment-memory\.test\.mjs/);
    assert.match(validation.run, /bash -n scripts\/check-deployment-memory\.sh/);
    const transfer = deployment.steps.find(entry => entry.name === 'Deploy deployment guards to EC2');
    assert.ok(transfer.with.source.split(',').includes('scripts/check-deployment-memory.sh'));
    const start = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const script = start.with.script;
    const guard = 'sudo bash /home/ubuntu/scripts/check-deployment-memory.sh "${{ env.CURRENT_UPSTREAM }}" "${{ env.TARGET_UPSTREAM }}"';
    assert.ok(script.indexOf(guard) > script.indexOf('sudo docker pull'));
    const afterGuard = script.slice(script.indexOf(guard) + guard.length).trimStart();
    assert.ok(afterGuard.startsWith('sudo -E docker compose'));
    assert.doesNotMatch(script, /check-deployment-memory\.sh[^\n]*(?:\|\|\s*true|;)/);
    assert.equal(start['continue-on-error'], undefined);
});


test('IP protection deployment keeps activation explicit and rejects missing prerequisites before pull', () => {
    const start = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const names = ['RESERVE_SECURITY_IP_PROTECTION_ENABLED',
        'RESERVE_SECURITY_IP_PROTECTION_FINGERPRINT_KEY', 'RESERVE_SECURITY_IP_PROTECTION_TRUSTED_PROXIES'];
    assert.match(start.env[names[0]], /vars\.RESERVE_SECURITY_IP_PROTECTION_ENABLED \|\| 'false'/);
    assert.match(start.env[names[1]], /secrets\.RESERVE_SECURITY_IP_PROTECTION_FINGERPRINT_KEY/);
    assert.match(start.env[names[2]], /vars\.RESERVE_SECURITY_IP_PROTECTION_TRUSTED_PROXIES/);
    for (const name of names) {
        assert.ok(start.with.envs.split(',').includes(name));
        for (const side of ['blue', 'green']) {
            assert.ok(read(`infra/compose/docker-compose-${side}.yml`).includes(`${name}=\${${name}:-`));
        }
    }
    const source = start.with.script;
    const beginning = source.indexOf('case "$RESERVE_SECURITY_IP_PROTECTION_ENABLED"');
    const ending = source.indexOf('case "$OAUTH_PROVIDER_TOKEN_ENCRYPTION_ENABLED"', beginning);
    assert.ok(beginning >= 0 && ending > beginning && ending < source.indexOf('sudo docker pull'));
    const run = overrides => spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-c', 'set -eu\n' + source.slice(beginning, ending)], { encoding: 'utf8', timeout: 5000,
            env: { ...process.env, RESERVE_SECURITY_IP_PROTECTION_ENABLED: 'false', RESERVE_REDIS_ENABLED: 'false',
                RESERVE_SECURITY_IP_PROTECTION_FINGERPRINT_KEY: '', RESERVE_SECURITY_IP_PROTECTION_TRUSTED_PROXIES: '', ...overrides } });
    assert.equal(run({}).status, 0);
    assert.notEqual(run({ RESERVE_SECURITY_IP_PROTECTION_ENABLED: 'unknown' }).status, 0);
    const enabled = { RESERVE_SECURITY_IP_PROTECTION_ENABLED: 'true', RESERVE_REDIS_ENABLED: 'true', RESERVE_REDIS_USERNAME: 'reserve_app',
        RESERVE_SECURITY_IP_PROTECTION_FINGERPRINT_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        RESERVE_SECURITY_IP_PROTECTION_TRUSTED_PROXIES: '172.30.30.2/32' };
    assert.equal(run(enabled).status, 0);
    for (const [name, value] of [[names[1], ''], [names[2], ''], [names[2], '172.30.30.0/29'],
        ['RESERVE_REDIS_ENABLED', 'false'], ['RESERVE_REDIS_USERNAME', 'default']]) {
        assert.notEqual(run({ ...enabled, [name]: value }).status, 0);
    }
});

test('production payment checks require shared Redis before target startup', () => {
    const script = deployment.steps.find(entry => entry.name === 'Docker compose up (target)').with.script;
    const error = script.indexOf('Automatic payment checks require');
    const start = script.lastIndexOf('[ "$RESERVE_REDIS_ENABLED" = true ]', error);
    const end = script.indexOf('\n', script.indexOf('A dedicated Redis password is required for automatic payment checks', error));
    assert.ok(start >= 0 && start < error && error < end && end < script.indexOf('sudo docker pull'));
    const run = (enabled, username, password) => spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-eu', '-c', script.slice(start, end)], { encoding: 'utf8', timeout: 5000, env: {
            ...process.env, RESERVE_REDIS_ENABLED: enabled, RESERVE_REDIS_USERNAME: username, RESERVE_REDIS_PASSWORD: password,
        } });
    assert.equal(run('true', 'reserve_app', 'fixture').status, 0);
    assert.notEqual(run('false', 'reserve_app', 'fixture').status, 0);
    assert.notEqual(run('true', 'default', 'fixture').status, 0);
    assert.notEqual(run('true', 'reserve_app', '').status, 0);
});

test('proxy boundary and Redis readiness run before target startup without replacing the memory guard', () => {
    const step = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    for (const action of ['check-network', 'check-redis']) {
        const check = step.with.script.indexOf('prepare-ip-protection.py ' + action);
        assert.ok(check > 0 && check < step.with.script.indexOf('check-deployment-memory.sh'));
    }
    for (const side of ['blue', 'green']) {
        const compose = require('js-yaml').load(read(`infra/compose/docker-compose-${side}.yml`));
        const port = side === 'blue' ? 8080 : 8081;
        assert.deepEqual(compose.services[side].ports, [`127.0.0.1:${port}:${port}`]);
        assert.equal(compose.networks['reserve-ingress'].external, true);
        assert.deepEqual(compose.services[side].networks['reserve-ingress'].aliases, [`reserve-${side}-ingress`]);
        assert.match(read('nginx/default.conf'), new RegExp(`server reserve-${side}-ingress:${port} resolve;`));
    }
    const nginx = read('nginx/default.conf');
    assert.match(nginx, /resolver 127\.0\.0\.11 valid=5s ipv6=off;/);
    assert.doesNotMatch(nginx, /server PRIVATE_IP/);
    const redis = require('js-yaml').load(read('infra/compose/docker-compose-redis.yml')).services.redis;
    assert.ok(redis.command.includes('--aclfile'));
    assert.ok(redis.volumes.some(volume => volume.target === '/usr/local/etc/redis/users.acl' && volume.read_only));
    const boundary = deployment.steps.findIndex(entry => entry.name === 'Verify target network boundary');
    assert.ok(boundary > deployment.steps.indexOf(step));
    assert.ok(boundary < deployment.steps.findIndex(entry => entry.name === 'Health check (new server)'));
    assert.match(deployment.steps[boundary].with.script, /check-target --target/);
    assert.equal(deployment.steps[boundary]['continue-on-error'], undefined);
});

test('v11 deployment forwards disabled feature flags and requires a dedicated MFA recovery key', () => {
    const start = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    for (const name of ['RESERVE_QR_LOGIN_ENABLED', 'RESERVE_MFA_ENABLED', 'RESERVE_MFA_RP_ID', 'RESERVE_MFA_ORIGINS', 'RESERVE_MFA_ENCRYPTION_KEY',
        'RESERVE_RESERVATION_AUTO_COMPLETION_ENABLED', 'RESERVE_SETTLEMENT_TEST_ENABLED',
        'RESERVE_RESERVATION_RETENTION_ENABLED', 'RESERVE_RESERVATION_RETENTION_PURGE_ENABLED',
        'RESERVE_RESERVATION_CONSENT_ENABLED', 'RESERVE_RESERVATION_CONSENT_RECIPIENT_RETENTION']) {
        assert.ok(start.with.envs.split(',').includes(name));
        for (const side of ['blue', 'green']) assert.ok(read('infra/compose/docker-compose-' + side + '.yml').includes(name + '='));
    }
    const source = start.with.script;
    const beginning = source.indexOf(': "${RESERVE_MFA_ENCRYPTION_KEY:');
    const ending = source.indexOf('# 빈 Actions', beginning);
    assert.ok(beginning >= 0 && ending > beginning);
    const guard = source.slice(beginning, ending);
    const run = overrides => spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-c', 'set -e\n' + guard], { encoding: 'utf8',
            env: { ...process.env, RESERVE_MFA_ENCRYPTION_KEY: 'fixture-key', RESERVE_MFA_ENABLED: 'false',
                RESERVE_QR_LOGIN_ENABLED: 'false', RESERVE_REDIS_ENABLED: 'false', RESERVE_REDIS_USERNAME: '',
                RESERVE_RESERVATION_AUTO_COMPLETION_ENABLED: 'false', RESERVE_SETTLEMENT_TEST_ENABLED: 'false',
                RESERVE_RESERVATION_RETENTION_ENABLED: 'false', RESERVE_RESERVATION_RETENTION_PURGE_ENABLED: 'false',
                RESERVE_RESERVATION_CONSENT_ENABLED: 'false', RESERVE_RESERVATION_CONSENT_RECIPIENT_RETENTION: '', ...overrides } });
    assert.equal(run({}).status, 0);
    assert.notEqual(run({ RESERVE_MFA_ENCRYPTION_KEY: '' }).status, 0);
    assert.match(start.env.RESERVE_QR_LOGIN_ENABLED, /vars\.RESERVE_QR_LOGIN_ENABLED \|\| 'false'/);
    assert.match(read('backend/src/main/resources/application-common.yml'), /qr-login:\s+enabled: \$\{RESERVE_QR_LOGIN_ENABLED:false\}/);
    assert.ok(start.with.envs.split(',').includes('RESERVE_REDIS_USERNAME'));
    const qr = { RESERVE_QR_LOGIN_ENABLED: 'true', RESERVE_REDIS_ENABLED: 'true', RESERVE_REDIS_USERNAME: 'reserve_app' };
    assert.equal(run(qr).status, 0);
    for (const invalid of [{ RESERVE_QR_LOGIN_ENABLED: 'invalid' }, { RESERVE_REDIS_ENABLED: 'false' }, { RESERVE_REDIS_USERNAME: 'default' }]) {
        assert.notEqual(run({ ...qr, ...invalid }).status, 0);
    }
    for (const name of ['RESERVE_MFA_ENABLED','RESERVE_RESERVATION_AUTO_COMPLETION_ENABLED','RESERVE_SETTLEMENT_TEST_ENABLED',
        'RESERVE_RESERVATION_RETENTION_ENABLED','RESERVE_RESERVATION_RETENTION_PURGE_ENABLED','RESERVE_RESERVATION_CONSENT_ENABLED']) {
        assert.notEqual(run({[name]:'unknown'}).status, 0);
        assert.match(start.env[name], /false/);
    }
    assert.notEqual(run({ RESERVE_RESERVATION_RETENTION_PURGE_ENABLED: 'true' }).status, 0);
    assert.notEqual(run({ RESERVE_RESERVATION_CONSENT_ENABLED: 'true',
        RESERVE_RESERVATION_CONSENT_RECIPIENT_RETENTION: 'fixture-approved-retention' }).status, 0);
    assert.notEqual(run({ RESERVE_RESERVATION_RETENTION_ENABLED: 'true', RESERVE_RESERVATION_CONSENT_ENABLED: 'true' }).status, 0);
    assert.equal(run({ RESERVE_RESERVATION_RETENTION_ENABLED: 'true', RESERVE_RESERVATION_CONSENT_ENABLED: 'true',
        RESERVE_RESERVATION_CONSENT_RECIPIENT_RETENTION: 'fixture-approved-retention' }).status, 0);
    assert.equal(run({ RESERVE_RESERVATION_RETENTION_ENABLED: 'true', RESERVE_RESERVATION_RETENTION_PURGE_ENABLED: 'true' }).status, 0);
    const common = require('js-yaml').load(read('backend/src/main/resources/application-common.yml')).reserve;
    assert.equal(common['reservation-consent'].enabled, '${RESERVE_RESERVATION_CONSENT_ENABLED:false}');
    assert.equal(common['reservation-consent']['recipient-retention'], '${RESERVE_RESERVATION_CONSENT_RECIPIENT_RETENTION:}');
});

const bashPath = value => process.platform === 'win32'
    ? value.replaceAll('\\', '/').replace(/^([a-z]):/i, (_match, drive) => `/${drive.toLowerCase()}`) : value;
const runDetection = overrides => {
    const parent = os.tmpdir();
    const fixture = fs.mkdtempSync(path.join(parent, 'reserve-upstream-test-'));
    const bin = path.join(fixture, 'bin');
    fs.mkdirSync(bin);
    const mocks = {
        'ssh-keyscan': 'printf "reserve.test ssh-ed25519 test-key\\n"',
        'ssh-keygen': 'printf "256 SHA256:fixture fixture (ED25519)\\n"',
        ssh: `printf 'called' > "$TASK_SSH_CALLED"
if [[ "$MOCK_REMOTE_FAILURE" != 0 ]]; then echo 'recovery guard rejected'; exit "$MOCK_REMOTE_FAILURE"; fi
if [[ "$MOCK_AMBIGUOUS" == true ]]; then printf 'DETECTED_UPSTREAM=blue\\nDETECTED_UPSTREAM=green\\n'; exit 0; fi
exec bash -se`,
        curl: `if [[ "$*" == *8080* ]]; then printf '%s' "$MOCK_BLUE"; else printf '%s' "$MOCK_GREEN"; fi`,
        sudo: `case "$*" in
  'docker exec nginxserver cat /etc/nginx/conf.d/service-env.inc') printf 'set $service_url blue;\\n' ;;
  'docker inspect --format '* ) printf 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\n' ;;
  'docker run '* ) exit "$MOCK_CAPABILITY_FAILURE" ;;
  *reserve.compat-loader*) printf '\\n' ;;
  *reserve.schema-compat*) printf '%s\\n' "$MOCK_SCHEMA" ;;
  *reserve.feature-compat*) printf '%s\\n' "$MOCK_FEATURE" ;;
  *) exit 91 ;;
esac`,
    };
    for (const [name, body] of Object.entries(mocks)) fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    const output = path.join(fixture, 'github-output');
    const called = path.join(fixture, 'ssh-called');
    fs.writeFileSync(output, '');
    try {
        const result = spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
            ['-c', 'export PATH="$TASK_MOCK_BIN:$PATH"; exec bash "$TASK_DETECTION_SCRIPT"'], {
                encoding: 'utf8', timeout: 15000,
                env: { ...process.env, TASK_MOCK_BIN: bashPath(bin),
                    TASK_DETECTION_SCRIPT: bashPath(fileURLToPath(new URL('../detect-active-upstream.sh', import.meta.url))),
                    GITHUB_OUTPUT: bashPath(output), TASK_SSH_CALLED: bashPath(called),
                    RESERVE_SERVER_IP: 'reserve.test', EC2_SSH_KEY: 'fixture-key', RESERVE_SSH_FINGERPRINT: 'SHA256:fixture',
                    MOCK_BLUE: '200', MOCK_GREEN: '000', MOCK_SCHEMA: 'v280-mfa-completion-settlement-v1', MOCK_FEATURE: 'waiting-signup-hidden-feed-oauth-login-session-admission-mfa-completion-test-settlement-v11',
                    MOCK_REMOTE_FAILURE: '0', MOCK_CAPABILITY_FAILURE: '0', MOCK_AMBIGUOUS: 'false', ...overrides },
            });
        assert.ifError(result.error);
        return { ...result, output: fs.readFileSync(output, 'utf8'), sshCalled: fs.existsSync(called) };
    } finally {
        assert.equal(path.dirname(path.resolve(fixture)), path.resolve(parent));
        assert.ok(path.basename(fixture).startsWith('reserve-upstream-test-'));
        fs.rmSync(fixture, { recursive: true, force: true });
    }
};

test('service admission deployment forwards opt-in settings and refuses an unusable Redis or epoch', () => {
    const start = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const settings = { ENABLED: 'false', AUTOMATIC_ENABLED: 'false', CAPACITY: '20', SESSION_SECONDS: '900', MAX_SESSION_SECONDS: '7200',
        HEARTBEAT_TIMEOUT_SECONDS: '90', MAX_WAITING: '1000' };
    for (const [suffix, fallback] of Object.entries(settings)) {
        const key = `RESERVE_SERVICE_ADMISSION_${suffix}`;
        assert.equal(start.env[key], `\${{ vars.${key} || '${fallback}' }}`);
        assert.ok(start.with.envs.split(',').includes(key));
    }
    assert.equal(start.env.RESERVE_SERVICE_ADMISSION_EPOCH, '${{ vars.RESERVE_SERVICE_ADMISSION_EPOCH }}');
    assert.ok(start.with.envs.split(',').includes('RESERVE_SERVICE_ADMISSION_EPOCH'));
    const validation = start.with.script.slice(start.with.script.indexOf('case "$RESERVE_SERVICE_ADMISSION_ENABLED"'),
        start.with.script.indexOf('case "$FEED_ENABLED"'));
    assert.ok(validation.includes('Invalid service admission epoch'));
    for (const [enabled, redis, epoch, passes] of [
        ['false', 'false', '', true], ['true', 'true', 'release-entry-generation-01', true],
        ['true', 'false', 'release-entry-generation-01', false], ['maybe', 'true', '', false],
        ['true', 'true', '', false], ['true', 'true', 'short', false],
        ['true', 'true', 'a'.repeat(65), false], ['true', 'true', 'invalid generation value', false],
    ]) {
        const result = spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
            ['-c', `set -e\n${validation}`], { encoding: 'utf8', timeout: 5000, env: { ...process.env,
                RESERVE_SERVICE_ADMISSION_ENABLED: enabled, RESERVE_REDIS_ENABLED: redis,
                RESERVE_SERVICE_ADMISSION_AUTOMATIC_ENABLED: 'false',
                RESERVE_SERVICE_ADMISSION_EPOCH: epoch } });
        assert.ifError(result.error);
        assert.equal(result.status === 0, passes, result.stderr + result.stdout);
    }
});

test('automatic service admission deployment is opt-in and cannot bypass the base admission switch', () => {
    const start = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const validation = start.with.script.slice(start.with.script.indexOf('case "$RESERVE_SERVICE_ADMISSION_AUTOMATIC_ENABLED"'),
        start.with.script.indexOf('case "$FEED_ENABLED"'));
    for (const [enabled, automatic, passes] of [
        ['false', 'false', true], ['true', 'true', true], ['false', 'true', false], ['true', 'invalid', false],
    ]) {
        const result = spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
            ['-c', `set -e\n${validation}`], { encoding: 'utf8', timeout: 5000, env: { ...process.env,
                RESERVE_SERVICE_ADMISSION_ENABLED: enabled, RESERVE_SERVICE_ADMISSION_AUTOMATIC_ENABLED: automatic } });
        assert.ifError(result.error);
        assert.equal(result.status === 0, passes, result.stderr + result.stdout);
    }
});

test('deployment memory preflight ships with compose and must succeed immediately before target startup', () => {
    const transfer = deployment.steps.find(entry => entry.name === 'Deploy deployment guards to EC2');
    assert.ok(transfer.with.source.split(',').includes('scripts/check-deployment-memory.sh'));
    const start = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const script = start.with.script;
    const guard = 'sudo bash /home/ubuntu/scripts/check-deployment-memory.sh "${{ env.CURRENT_UPSTREAM }}" "${{ env.TARGET_UPSTREAM }}"';
    assert.ok(script.trimStart().startsWith('set -e'));
    assert.ok(script.indexOf(guard) > script.indexOf('sudo docker pull'));
    const afterGuard = script.slice(script.indexOf(guard) + guard.length).trimStart();
    assert.ok(afterGuard.startsWith('sudo -E docker compose'));
    assert.doesNotMatch(script, /check-deployment-memory\.sh[^\n]*(?:\|\|\s*true|;)/);
    assert.equal(start['continue-on-error'], undefined);
});

test('upstream detection publishes a single GitHub output only after the real shell guards succeed', () => {
    const result = runDetection({});
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(result.output, 'current_upstream=blue\n');
    assert.ok(result.sshCalled);
});

test('SSH failure propagates its exit code without leaving a partial EOF output', () => {
    const result = runDetection({ MOCK_REMOTE_FAILURE: '41' });
    assert.equal(result.status, 41);
    assert.equal(result.output, '');
});

for (const [description, overrides] of [
    ['wrong host fingerprint', { RESERVE_SSH_FINGERPRINT: 'SHA256:wrong' }],
    ['unsupported recovery features', { MOCK_FEATURE: 'waiting-signup-v1' }],
    ['recovery without feed and store-news retention', { MOCK_FEATURE: 'waiting-signup-hidden-v2' }],
    ['recovery without benefit approval isolation', { MOCK_FEATURE: 'waiting-signup-hidden-feed-v3' }],
    ['recovery without provider-token and security-event support', { MOCK_FEATURE: 'waiting-signup-hidden-feed-v6' }],
    ['recovery without managed login methods', { MOCK_FEATURE: 'waiting-signup-hidden-feed-oauth-v7' }],
    ['recovery without automatic service admission', { MOCK_FEATURE: 'waiting-signup-hidden-feed-oauth-login-session-admission-v9' }],
    ['unsupported refund schema', { MOCK_SCHEMA: 'old' }],
    ['a v11 image without the executable review/profile contract', { MOCK_CAPABILITY_FAILURE: '42' }],
    ['unhealthy live upstream', { MOCK_BLUE: '503' }],
    ['ambiguous upstream marker', { MOCK_AMBIGUOUS: 'true' }],
]) test(`upstream detection refuses ${description} without publishing deployment output`, () => {
    const result = runDetection(overrides);
    assert.notEqual(result.status, 0);
    assert.equal(result.output, '');
    if (description === 'wrong host fingerprint') assert.equal(result.sshCalled, false);
});

test('production deployment requires the restricted app account and cannot fall back to root or DDL update', () => {
    for (const color of ['blue', 'green']) {
        const compose = require('js-yaml').load(read(`infra/compose/docker-compose-${color}.yml`));
        const environment = compose.services[color].environment;
        assert.ok(environment.includes('DB_USERNAME=reserve_app'));
        assert.ok(environment.includes('SPRING_JPA_HIBERNATE_DDL_AUTO=validate'));
        assert.ok(environment.includes('WAITING_CUSTOMER_RETENTION_NOTICE_PUBLISHED_AT=${WAITING_CUSTOMER_RETENTION_NOTICE_PUBLISHED_AT:-}'));
        assert.ok(environment.includes('FEED_ENABLED=${FEED_ENABLED:-false}'));
        assert.ok(environment.includes('FEED_IMAGE_ENCRYPTION_KEY=${FEED_IMAGE_ENCRYPTION_KEY:-}'));
        assert.ok(environment.includes('DB_PASSWORD=${DB_APP_PASSWORD:?DB_APP_PASSWORD is required for deployment}'));
        assert.ok(!environment.some(value => /DB_USERNAME=.*root|DDL_AUTO=.*update|DB_PASSWORD.*\$\{DB_PASSWORD/.test(value)));
    }
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    assert.ok(launch);
    assert.equal(launch.env.DB_APP_PASSWORD, '${{ secrets.DB_APP_PASSWORD }}');
    assert.equal(launch.env.DB_PASSWORD, undefined);
    assert.ok(!launch.with.envs.split(',').includes('DB_PASSWORD'));
    assert.equal(launch.env.FEED_ENABLED, "${{ vars.FEED_ENABLED || 'false' }}");
    assert.equal(launch.env.FEED_IMAGE_ENCRYPTION_KEY, '${{ secrets.FEED_IMAGE_ENCRYPTION_KEY }}');
    for (const name of ['FEED_ENABLED', 'FEED_IMAGE_ENCRYPTION_KEY']) assert.ok(launch.with.envs.split(',').includes(name));
    assert.ok(launch.with.script.indexOf('case "$FEED_ENABLED"') < launch.with.script.indexOf('sudo docker pull'));
    assert.match(launch.with.script, /FEED_IMAGE_ENCRYPTION_KEY:\?A dedicated feed image key is required/);
    const guard = ': "${DB_APP_PASSWORD:?DB_APP_PASSWORD is required for deployment}"';
    assert.ok(launch.with.script.includes(guard));
    assert.ok(launch.with.script.indexOf(guard) < launch.with.script.indexOf('sudo docker pull'));
});

test('provider security remains opt-in and forwards dedicated keys through the protected deployment boundary', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const flags = ['OAUTH_PROVIDER_TOKEN_ENCRYPTION_ENABLED', 'OAUTH_SECURITY_EVENTS_GOOGLE_ENABLED', 'OAUTH_SECURITY_EVENTS_KAKAO_ENABLED', 'OAUTH_SECURITY_EVENTS_NAVER_ENABLED'];
    const keys = ['OAUTH_UNLINK_ENCRYPTION_KEY', 'OAUTH_PROVIDER_TOKEN_ENCRYPTION_KEY'];
    for (const name of flags) assert.equal(launch.env[name], `\${{ vars.${name} || 'false' }}`);
    for (const name of keys) assert.equal(launch.env[name], `\${{ secrets.${name} }}`);
    for (const name of [...flags, ...keys, 'KAKAO_APP_ID']) assert.ok(launch.with.envs.split(',').includes(name));
    for (const color of ['blue', 'green']) {
        const environment = require('js-yaml').load(read(`infra/compose/docker-compose-${color}.yml`)).services[color].environment;
        for (const name of flags) assert.ok(environment.includes(`${name}=\${${name}:-false}`));
        for (const name of [...keys, 'KAKAO_APP_ID']) assert.ok(environment.includes(`${name}=\${${name}:-}`));
    }
    for (const guard of ['case "$OAUTH_PROVIDER_TOKEN_ENCRYPTION_ENABLED"', 'for OAUTH_EVENTS_FLAG', 'unset OAUTH_UNLINK_ENCRYPTION_KEY']) {
        assert.ok(launch.with.script.indexOf(guard) >= 0);
        assert.ok(launch.with.script.indexOf(guard) < launch.with.script.indexOf('sudo docker pull'));
    }
    assert.match(launch.with.script, /OAUTH_PROVIDER_TOKEN_ENCRYPTION_KEY:\?A dedicated provider-token encryption key is required/);
    assert.match(launch.with.script, /KAKAO_APP_ID:\?Kakao app ID is required/);
});



test('CodeQL skips duplicate dev pushes without removing PR, main or scheduled security scans', () => {
    const scan = require('js-yaml').load(read('.github/workflows/codeql.yml'));
    assert.deepEqual(scan.on.push.branches, ['main']);
    assert.deepEqual(scan.on.pull_request.branches, ['main', 'dev']);
    assert.ok(scan.on.schedule.length > 0);
    assert.deepEqual(scan.jobs.analyze.strategy.matrix.include.map(entry => entry.language), ['java-kotlin', 'javascript-typescript']);
    assert.equal(scan.jobs.analyze['continue-on-error'], undefined);
    const init = scan.jobs.analyze.steps.find(entry => entry.name === 'Initialize CodeQL');
    assert.equal(init.env.CODEQL_OVERLAY_DATABASE_MODE, "${{ github.event_name == 'pull_request' && matrix.language == 'javascript-typescript' && 'none' || '' }}");
});

test('Cache Cleanup previews and deletes only verified closed PR merge caches', async () => {
    const cleanup = require('js-yaml').load(read('.github/workflows/cache-cleanup.yml'));
    assert.deepEqual(Object.keys(cleanup.on).sort(), ['schedule', 'workflow_dispatch']);
    assert.equal(cleanup.on.workflow_dispatch.inputs.apply.default, false);
    assert.deepEqual(cleanup.permissions, {});
    assert.match(cleanup.jobs.cleanup.if, /github\.event\.repository\.default_branch/);
    assert.deepEqual(cleanup.jobs.cleanup.permissions, { actions: 'write', 'pull-requests': 'read' });
    const [step] = cleanup.jobs.cleanup.steps;
    assert.match(step.uses, /^actions\/github-script@[a-f0-9]{40}$/);

    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const run = new AsyncFunction('github', 'context', 'core', step.with.script);
    const caches = [
        { id: 10, ref: 'refs/heads/dev', size_in_bytes: 700 },
        { id: 11, ref: 'refs/pull/101/merge', size_in_bytes: 100 },
        { id: 12, ref: 'refs/pull/101/merge', size_in_bytes: 200 },
        { id: 13, ref: 'refs/pull/102/merge', size_in_bytes: 300 },
        { id: 14, ref: 'refs/pull/103/head', size_in_bytes: 400 },
        { id: 15, ref: 'refs/pull/104/merge', size_in_bytes: 500 },
        { id: 16, ref: 'refs/tags/v2.21.4', size_in_bytes: 600 },
    ];
    const repo = { owner: 'example', repo: 'reserve' };

    async function exercise(eventName, inputs) {
        const lookedUp = [];
        const deleted = [];
        const logs = [];
        const github = {
            paginate: async (route, options) => {
                assert.equal(route, 'GET /repos/{owner}/{repo}/actions/caches');
                assert.deepEqual(options, { ...repo, per_page: 100 });
                return caches;
            },
            rest: {
                pulls: {
                    get: async ({ pull_number }) => {
                        lookedUp.push(pull_number);
                        if (pull_number === 104) throw Object.assign(new Error('Missing PR'), { status: 404 });
                        return { data: { state: pull_number === 101 ? 'closed' : 'open' } };
                    },
                },
                actions: {
                    deleteActionsCacheById: async ({ cache_id }) => {
                        deleted.push(cache_id);
                        if (cache_id === 11) throw Object.assign(new Error('Evicted cache'), { status: 404 });
                    },
                },
            },
        };
        await run(github, { repo, eventName, payload: { inputs } }, {
            info: message => logs.push(message),
            warning: message => logs.push(message),
        });
        assert.deepEqual(lookedUp, [101, 102, 104]);
        assert.ok(logs.includes('Eligible caches: 2 (300 bytes)'));
        return deleted;
    }

    assert.deepEqual(await exercise('workflow_dispatch', { apply: 'false' }), []);
    assert.deepEqual(await exercise('workflow_dispatch', { apply: 'true' }), [11, 12]);
    assert.deepEqual(await exercise('schedule'), [11, 12]);
});

test('PR labels share existing CI events without metadata-only runs or weaker build checks', () => {
    assert.equal(fs.existsSync(new URL('../../.github/workflows/pr-labels.yml', import.meta.url)), false);
    assert.deepEqual(workflow.on.pull_request.types, ['opened', 'synchronize', 'reopened']);
    assert.equal(workflow.on.pull_request_target, undefined);
    assert.equal(workflow.on.workflow_run, undefined);
    assert.deepEqual(workflow.permissions, { contents: 'read' });
    const labels = workflow.jobs['label-pr'];
    assert.match(labels.if, /github\.event_name == 'pull_request'/);
    assert.match(labels.if, /head\.repo\.full_name == github\.repository/);
    assert.match(labels.if, /user\.login != 'dependabot\[bot\]'/);
    assert.deepEqual(labels.permissions, { 'pull-requests': 'write', issues: 'write' });
    assert.equal(labels.steps.length, 1);
    assert.match(labels.steps[0].uses, /^actions\/github-script@[a-f0-9]{40}$/);
    assert.equal(labels.steps[0].env, undefined);
    assert.doesNotMatch(labels.steps[0].with.script, /\$\{\{|(?:^|[^\w.])(?:require|exec|fetch)\(/);
    assert.equal(labels.concurrency.group, 'pr-labels-${{ github.event.pull_request.number }}');
    for (const job of [backend, frontend, backendTests, frontendTests, prepareFrontendTests, frontendCoreTests, frontendBrowserTests]) {
        assert.ok(!Object.hasOwn(job.permissions || {}, 'issues'));
        assert.equal(job.permissions?.['pull-requests'], job === prepareFrontendTests ? 'read' : undefined);
        assert.ok(![].concat(job.needs || []).includes('label-pr'));
    }
});

const runLabels = async ({ title = 'fix: current title', author = 'member', repo = 'hanjeun/reserve',
    labels = ['feat', 'frontend', 'bug', 'needs-review'], missing = false } = {}) => {
    const calls = [];
    const record = name => async args => { calls.push([name, args]); return {}; };
    const github = { rest: {
        pulls: { get: async () => ({ data: { number: 7, title, user: { login: author }, head: { repo: { full_name: repo } } } }) },
        issues: { getLabel: async () => { if (missing) throw Object.assign(new Error('synthetic'), { status: 404 }); },
            createLabel: record('create'), listLabelsOnIssue: () => {}, removeLabel: record('remove'), addLabels: record('add') },
    }, paginate: async () => labels.map(name => ({ name })) };
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    await new AsyncFunction('github', 'context', workflow.jobs['label-pr'].steps[0].with.script)(github, {
        repo: { owner: 'hanjeun', repo: 'reserve' }, payload: { pull_request: { number: 7, title: 'feat: stale event title' } },
    });
    return calls;
};

test('labeling reads the current PR title and preserves manual status labels', async () => {
    const calls = await runLabels();
    assert.deepEqual(calls.filter(([name]) => name === 'remove').map(([, value]) => value.name), ['feat', 'frontend', 'bug']);
    assert.deepEqual(calls.filter(([name]) => name === 'add').map(([, value]) => value.labels), [['fix']]);
    assert.ok(calls.every(([, value]) => value.name !== 'needs-review'));
});

test('labeling creates a missing type once and does not add an existing type twice', async () => {
    const created = await runLabels({ missing: true });
    assert.equal(created.filter(([name]) => name === 'create').length, 1);
    assert.deepEqual(await runLabels({ labels: ['fix', 'needs-review'] }), []);
});

test('forks, Dependabot and unrecognized titles do not perform label writes', async () => {
    for (const values of [{ repo: 'fork/reserve' }, { author: 'dependabot[bot]' }, { title: 'unknown title' },
        { title: 'constructor: unknown type' }, { title: '__proto__: unknown type' },
        { title: '${{ secrets.ANYTHING }}; process.exit(1)' }]) {
        assert.deepEqual(await runLabels(values), []);
    }
});

test('required CI checks remain present and independent deployment requires verified main CI', () => {
    assert.ok(backend && frontend && deployment && backendTests && frontendTests);
    assert.equal(backendTests.if, undefined);
    assert.equal(frontendCoreTests.if, undefined);
    assert.equal(frontendTests.if, '${{ always() && !cancelled() }}');
    assert.deepEqual(backend.needs, ['test-backend', 'build-frontend']);
    assert.equal(frontend.needs, 'test-frontend');
    assert.equal(workflow.jobs.cd, undefined);
    assert.deepEqual(Object.keys(cd.on), ['workflow_dispatch']);
    assert.deepEqual(deployment.needs, ['verify-source', 'stage-release']);
    assert.deepEqual(staging.needs, ['verify-source']);
    assert.equal(staging.if, deployment.if);
    assert.equal(staging.if, undefined);
    assert.equal(staging.environment, undefined);
    assert.deepEqual(deployment.environment, { name: 'production', url: "${{ vars.RESERVE_DOMAIN_SPLIT == 'true' && 'https://app.reserve.it.kr' || 'https://reserve.it.kr' }}" });
    assert.ok(!deployment.steps.some(entry => /Create GitHub deployment|Mark deployment/.test(entry.name ?? '')));
    for (const job of [backend, frontend]) {
        assert.equal(job.if, '${{ always() && !cancelled() }}');
        assert.match(job.steps[0].run, /test "\$TEST_RESULT" = success/);
        assert.equal(job.steps[0]['continue-on-error'], undefined);
    }
    assert.match(backend.steps[0].run, /test "\$FRONTEND_RESULT" = success/);
    const shell = backend.steps.find(entry => entry.name === 'Download frontend HTML from this run');
    assert.match(shell.run, /GITHUB_RUN_ID/);
    assert.match(shell.run, /frontend-release-\$GITHUB_SHA/);
    assert.ok(backend.steps.indexOf(shell) < backend.steps.indexOf(step(backend, 'backend_package')));
    assert.match(cd.jobs['verify-source'].if, /github\.ref == 'refs\/heads\/main'/);
    assert.match(cd.jobs['verify-source'].if, /github\.sha == inputs\.source_sha/);
    assert.equal(workflow.concurrency['cancel-in-progress'], "${{ github.event_name == 'pull_request' }}");
});

test('CD dispatch accepts verified browser reuse only after all four direct checks succeed on a main push', () => {
    const dispatch = workflow.jobs['dispatch-cd'];
    const jobs = ['test-backend', 'test-frontend', 'build-backend', 'build-frontend'];
    assert.deepEqual(dispatch.needs, jobs);
    const conditions = dispatch.if.split(/\s*&&\s*/);
    assert.ok(conditions.includes('always()'));
    const mainPush = { repository: 'hanjeun/reserve', event_name: 'push', ref: 'refs/heads/main' };
    const passed = Object.fromEntries(jobs.map(job => [job, 'success']));
    const allows = ({ github = mainPush, results = passed, cancelled = false, browserSkipped = false } = {}) => {
        const satisfied = new Set([
            'always()',
            ...Object.entries(github).map(([key, value]) => `github.${key} == '${value}'`),
            ...Object.entries(results).map(([job, result]) => `needs.${job}.result == '${result}'`),
        ]);
        if (!cancelled) satisfied.add('!cancelled()');
        if (!cancelled && !browserSkipped && Object.values(results).every(value => value === 'success')) {
            satisfied.add('success()');
        }
        return conditions.every(condition => satisfied.has(condition));
    };
    assert.equal(allows(), true);
    assert.equal(allows({ browserSkipped: true }), true);
    assert.equal(allows({ cancelled: true }), false);
    for (const [field, value] of [
        ['repository', 'fork/reserve'], ['event_name', 'pull_request'], ['event_name', 'workflow_dispatch'],
        ['ref', 'refs/heads/dev'], ['ref', 'refs/tags/v1.0.0'],
    ]) {
        assert.equal(allows({ github: { ...mainPush, [field]: value } }), false, `${field}=${value}`);
    }
    for (const job of jobs) {
        for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
            assert.equal(allows({ results: { ...passed, [job]: result } }), false, `${job}=${result}`);
        }
    }
});

test('backend tests are explicit, required, and run before packaging', () => {
    const tests = step(backendTests, 'backend_tests');
    const packaging = step(backend, 'backend_package');
    assert.ok(tests && packaging);
    assert.equal(tests.run, 'bash scripts/test-backend-isolated.sh');
    const runner = read('scripts/test-backend-isolated.sh');
    assert.match(runner, /gradlew test --rerun --no-daemon --console=plain/);
    for (const gate of ['RESERVE_MYSQL_LOGIN_TEST_ISOLATED', 'RESERVE_ADMISSION_MYSQL_TEST',
        'RESERVE_CAPACITY_MYSQL_TEST', 'RESERVE_MYSQL_OAUTH_TEST_ISOLATED', 'RESERVE_ADMISSION_REDIS_TEST',
        'RESERVE_SERVICE_ADMISSION_HELPER_REDIS_TEST', 'RESERVE_MYSQL_REVIEW_TEST_ISOLATED',
        'RESERVE_MYSQL_FINANCIAL_TEST_ISOLATED', 'RESERVE_MYSQL_AUTH_STATE_TEST_ISOLATED',
        'RESERVE_MYSQL_FEED_STATE_TEST_ISOLATED']) {
        assert.match(runner, new RegExp('(?:export )?' + gate + '=1'));
    }
    assert.doesNotMatch(runner, /--exclude-task|(?:^|\s)-x\s+test/);
    assert.match(packaging.run, /\.\/gradlew bootJar --console=plain/);
    assert.equal(step(backend, 'backend_tests'), undefined);
    assert.equal(tests['continue-on-error'], undefined);
    assert.doesNotMatch(tests.run + packaging.run, /-x\s+test|--exclude-task[=\s]+test/);
});

test('backend packaging can restore Java compilation from the same CI attempt', () => {
    const tests = step(backendTests, 'backend_tests');
    const compile = backendTests.steps.find(entry => entry.name === 'Compile backend Java when test evidence is reused');
    const upload = backendTests.steps.find(entry => entry.name === 'Upload Java compilation cache');
    const restore = step(backend, 'java_cache');
    const packaging = step(backend, 'backend_package');
    const directory = '${{ runner.temp }}/reserve-ci-java-cache';
    assert.equal(tests.env.RESERVE_CI_JAVA_CACHE_DIR, directory);
    assert.equal(compile.env.RESERVE_CI_JAVA_CACHE_DIR, directory);
    assert.equal(compile.if, "steps.evidence.outputs.reused == 'true'");
    assert.match(compile.run, /gradlew compileJava .*--build-cache/);
    assert.equal(upload.with.path, directory + '/');
    assert.equal(upload.with.name, 'backend-java-cache-${{ github.sha }}-${{ github.run_attempt }}');
    assert.ok(backendTests.steps.indexOf(upload) > backendTests.steps.indexOf(compile));
    assert.match(restore.run, /backend-java-cache-\$GITHUB_SHA-\$GITHUB_RUN_ATTEMPT/);
    assert.match(restore.run, /if gh run download "\$GITHUB_RUN_ID".*; then\n\s+printf 'directory=/);
    assert.equal(packaging.env.RESERVE_CI_JAVA_CACHE_DIR, '${{ steps.java_cache.outputs.directory }}');
    assert.match(packaging.run, /cache_option=--no-build-cache/);
    assert.ok(backend.steps.indexOf(restore) < backend.steps.indexOf(packaging));
});

test('snapshot verification installs a scoped Git byte guard without changing the baseline', () => {
    const baseline = frontendCoreTests.steps.find(entry => entry.name === 'Load published baseline for preservation checks');
    assert.equal(baseline.run, 'git fetch --no-tags --depth=1 origin c20ce59c4aec1cfc727fe1cba12960b0e7c78e74');
    const snapshot = frontendCoreTests.steps.find(entry => entry.name === 'Verify immutable design-system snapshot');
    assert.equal(snapshot.run, './scripts/design-system-snapshot.ps1 -Stage Verify -InstallGitGuard');
    assert.match(read('.gitattributes'), /^docs\/design-system\/snapshots\/\*\* -text -eol$/m);
    assert.match(read('scripts/design-system-snapshot.ps1'), /rev-parse --git-path info\/attributes/);
    assert.match(read('scripts/design-system-snapshot.ps1'), /Get-Item -LiteralPath \$saved -Force/);
    assert.match(read('scripts/design-system-snapshot.ps1'), /Get-ChildItem -LiteralPath \$snapshotRoot -Recurse -File -Force/);
});

test('untrusted PR builds omit secrets and preserve the payment checks for deployable builds', () => {
    const isolated = frontend.steps.find(entry => entry.name === 'Create isolated PR build environment');
    const configured = frontend.steps.find(entry => entry.name === 'Create .env.production');
    assert.equal(isolated.if, "github.event_name == 'pull_request' && (github.event.pull_request.user.login == 'dependabot[bot]' || github.event.pull_request.head.repo.full_name != github.repository)");
    assert.equal(configured.if, '${{ !(' + isolated.if + ') }}');
    assert.doesNotMatch(JSON.stringify(isolated), /secrets\.|VITE_PORTONE|VITE_KAKAO_JS_KEY|VITE_SENTRY_DSN/);
    assert.match(isolated.run, /VITE_API_VERSION=v1/);
    assert.match(configured.run, /\[\[ "\$VITE_PORTONE_KCP_TEST_CHANNEL_KEY" =~ .* \]\] \|\| exit 1/);
    for (const name of ['Check secret publication boundaries', 'Build React app', 'Verify built frontend asset manifest']) {
        const check = frontend.steps.find(entry => entry.name === name);
        assert.equal(check.if, undefined);
        assert.ok(frontend.steps.indexOf(check) > frontend.steps.indexOf(configured));
    }
});

test('dedicated Toss Pay and all other live methods must match the server without reusing test channels', () => {
    const configured = frontend.steps.find(entry => entry.name === 'Create .env.production');
    assert.match(configured.env.VITE_PORTONE_TOSSPAY_CHANNEL_KEY, /secrets\.VITE_PORTONE_TOSSPAY_CHANNEL_KEY/);
    assert.match(configured.env.PORTONE_LIVE_CHECKOUT_METHODS, /secrets\.PORTONE_LIVE_CHECKOUT_METHODS/);
    const runtime = deployment.steps.find(entry => entry.env?.PORTONE_STORE_ID);
    assert.equal(runtime.env.PORTONE_LIVE_CHECKOUT_METHODS, configured.env.PORTONE_LIVE_CHECKOUT_METHODS);
    assert.ok(runtime.with.envs.split(',').includes('PORTONE_LIVE_CHECKOUT_METHODS'));
    for (const color of ['blue', 'green']) {
        assert.ok(read(`infra/compose/docker-compose-${color}.yml`).includes('PORTONE_LIVE_CHECKOUT_METHODS=${PORTONE_LIVE_CHECKOUT_METHODS:-}'));
    }
    const validator = fileURLToPath(new URL('../../frontend/scripts/verify-checkout-channels.mjs', import.meta.url));
    assert.ok(configured.run.includes('node scripts/verify-checkout-channels.mjs'));
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'RESERVE-channel-'));
    const file = path.join(cwd, '.env.production');
    const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
    const direct = 'channel-key-abcdef12-3456-4000-8000-111111111111';
    const card = 'channel-key-11111111-1111-4111-8111-111111111111';
    const run = env => spawnSync(bash, ['--noprofile', '--norc', '-e', '-c',
        configured.run.replace('scripts/verify-checkout-channels.mjs', '"$VALIDATOR"')], {
        cwd, encoding: 'utf8', timeout: 10_000,
        env: { PATH: process.env.PATH, ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
            RESERVE_DOMAIN_SPLIT: 'true', VALIDATOR: validator, VITE_PORTONE_TOSS_CHANNEL_KEY: card,
            PORTONE_LIVE_CHECKOUT_METHODS: 'CARD=' + card + ',TOSSPAY=' + direct,
            VITE_PORTONE_TOSSPAY_CHANNEL_KEY: direct, ...env },
    });
    try {
        for (const value of ['', 'malformed', card]) {
            assert.equal(run({ VITE_PORTONE_TOSSPAY_CHANNEL_KEY: value }).status, 1);
        }
        for (const name of ['VITE_PORTONE_KCP_TEST_CHANNEL_KEY', 'VITE_PORTONE_NAVERPAY_TEST_CHANNEL_KEY']) {
            assert.equal(run({ [name]: direct.toUpperCase() }).status, 1);
        }
        assert.equal(fs.existsSync(file), false);
        assert.equal(run({ PORTONE_LIVE_CHECKOUT_METHODS: '' }).status, 1);
        assert.equal(run({ VITE_PORTONE_TOSS_EASY_PAY_PROVIDERS: 'APPLEPAY' }).status, 1);
        assert.equal(run({ VITE_PORTONE_TOSS_CHANNEL_KEY: '', VITE_PORTONE_TOSSPAY_CHANNEL_KEY: '',
            PORTONE_LIVE_CHECKOUT_METHODS: '', VITE_PORTONE_CHANNEL_KEY: direct }).status, 0);
        assert.match(fs.readFileSync(file, 'utf8'), /^VITE_PORTONE_TOSSPAY_CHANNEL_KEY=$/m);
        assert.equal(run({ VITE_PORTONE_TOSS_EASY_PAY_PROVIDERS: 'KAKAOPAY,NAVERPAY,APPLEPAY,SAMSUNGPAY,TOSSPAY',
            PORTONE_LIVE_CHECKOUT_METHODS: ['CARD', 'KAKAOPAY', 'NAVERPAY', 'APPLEPAY', 'SAMSUNGPAY']
                .map(brand => brand + '=' + card).concat('TOSSPAY=' + direct).join(',') }).status, 0);
        const result = fs.readFileSync(file, 'utf8');
        assert.ok(!result.includes('PORTONE_LIVE_CHECKOUT_METHODS'));
        assert.ok(result.includes('VITE_PORTONE_TOSSPAY_CHANNEL_KEY=' + direct));
        assert.ok(result.includes('VITE_PORTONE_TOSS_CHANNEL_KEY=' + card));
    } finally {
        fs.rmSync(file, { force: true });
        fs.rmdirSync(cwd);
    }
});

test('PR builds run the real environment step without payment credentials for both domain layouts', () => {
    const isolated = frontend.steps.find(entry => entry.name === 'Create isolated PR build environment');
    const configured = frontend.steps.find(entry => entry.name === 'Create .env.production');
    const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'RESERVE-ci-'));
    const file = path.join(cwd, '.env.production');
    const run = (entry, split) => spawnSync(bash, ['--noprofile', '--norc', '-e', '-c', entry.run], {
        cwd, encoding: 'utf8', timeout: 10_000,
        env: { PATH: process.env.PATH, ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
            RESERVE_DOMAIN_SPLIT: split, VITE_PORTONE_PAYMENT_ENV: 'TEST' },
    });
    try {
        for (const [split, host] of [['true', 'app.reserve.it.kr'], ['false', 'reserve.it.kr']]) {
            assert.equal(run(configured, split).status, 1);
            assert.equal(fs.existsSync(file), false);
            assert.equal(run(isolated, split).status, 0);
            assert.deepEqual(fs.readFileSync(file, 'utf8').trim().split(/\r?\n/), [
                'VITE_API_BASE_URL=', 'VITE_API_VERSION=v1', 'VITE_SKELETON_DELAY=0',
                'VITE_APP_ORIGIN=https://' + host, 'VITE_MARKETING_ORIGIN=https://reserve.it.kr',
                'VITE_LEGACY_APP_ORIGIN=https://reserve.it.kr',
            ]);
            fs.unlinkSync(file);
        }
        assert.equal(run(isolated, 'unknown').status, 1);
        assert.equal(fs.existsSync(file), false);
    } finally {
        if (fs.existsSync(file)) fs.unlinkSync(file);
        fs.rmdirSync(cwd);
    }
});

test('both HTML policies enforce framing, base and object restrictions and report external resource violations', () => {
    const nginx = read('nginx/default.conf');
    const policies = [...nginx.matchAll(/add_header Content-Security-Policy-Report-Only "([^"]+)" always;/g)].map(match => match[1]);
    assert.equal(policies.length, 2);
    assert.equal(policies[0], policies[1]);
    const directives = policies[0].split(';').map(value => value.trim().split(/\s+/));
    assert.deepEqual(directives.find(([name]) => name === 'script-src'), [
        'script-src', "'self'", 'https://cdn.portone.io', 'https://dapi.kakao.com',
        'https://t1.kakaocdn.net', 'https://*.daumcdn.net', 'https://challenges.cloudflare.com',
    ]);
    assert.deepEqual(directives.find(([name]) => name === 'frame-src'), [
        'frame-src', "'self'", 'https://*.portone.io', 'https://*.iamport.kr',
        'https://*.kakao.com', 'https://*.kakaopay.com', 'https://challenges.cloudflare.com',
    ]);
    const enforced = [...nginx.matchAll(/add_header Content-Security-Policy "([^"]+)" always;/g)];
    assert.deepEqual(enforced.map(match => match[1]), Array(2).fill("base-uri 'self'; object-src 'none'; frame-ancestors 'none'"));
});

test('unit and both browser checks run in parallel and gate the frontend build', () => {
    assert.equal(frontendCoreTests.needs, 'prepare-frontend-tests');
    assert.equal(frontendBrowserTests.needs, 'prepare-frontend-tests');
    assert.equal(frontendBrowserTests.if, "needs.prepare-frontend-tests.outputs.reused == 'false'");
    assert.deepEqual(frontendBrowserTests.strategy, { 'fail-fast': false, matrix: { project: ['chromium', 'mobile-chromium'] } });
    const browser = frontendBrowserTests.steps.find(entry => entry.name === 'Test browser');
    assert.equal(browser.env.PLAYWRIGHT_PROJECT, '${{ matrix.project }}');
    assert.equal(browser.run, 'npm run test:e2e -- --project="$PLAYWRIGHT_PROJECT" --output=test-results');
    assert.equal(browser['continue-on-error'], undefined);
    assert.equal(frontendBrowserTests['continue-on-error'], undefined);
    const units = frontendCoreTests.steps.find(entry => entry.run === 'npm run test:run');
    assert.equal(units.if, "needs.prepare-frontend-tests.outputs.reused != 'true'");
    assert.equal(units['continue-on-error'], undefined);
    assert.ok(frontend.steps.some(entry => entry.run === 'npm run build'));
    assert.deepEqual(frontendTests.needs, ['prepare-frontend-tests', 'test-frontend-core', 'test-frontend-browser']);
    const check = frontendTests.steps[0];
    assert.equal(check.env.BROWSER_RESULT, '${{ needs.test-frontend-browser.result }}');
    assert.equal(check.env.PREPARE_RESULT, '${{ needs.prepare-frontend-tests.result }}');
    const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
    for (const [core, browserResult, reused, key, succeeds] of [
        ['success', 'success', 'false', 'verified-key', true],
        ['success', 'skipped', 'true', 'verified-key', true],
        ['success', 'failure', 'false', 'verified-key', false],
        ['success', 'skipped', 'false', 'verified-key', false],
        ['success', 'cancelled', 'false', 'verified-key', false],
        ['failure', 'skipped', 'true', 'verified-key', false],
        ['success', 'skipped', 'true', '', false],
    ]) {
        const result = spawnSync(bash, ['-e', '-c', check.run], {
            env: { ...process.env, PREPARE_RESULT: 'success', CORE_RESULT: core, BROWSER_RESULT: browserResult, EVIDENCE_REUSED: reused, EVIDENCE_KEY: key },
        });
        assert.ifError(result.error);
        assert.equal(result.status === 0, succeeds);
    }
});

test('main PRs and main push commits must use the release title for the packaged version', () => {
    const title = prepareFrontendTests.steps.find(entry => entry.name === 'Verify main release title');
    assert.ok(prepareFrontendTests.steps.indexOf(title) < prepareFrontendTests.steps.indexOf(step(prepareFrontendTests, 'evidence')));
    assert.equal(prepareFrontendTests.permissions['pull-requests'], 'read');
    const needsTitle = new Function('github', `return ${title.if}`);
    assert.equal(needsTitle({ event_name: 'pull_request', base_ref: 'main' }), true);
    assert.equal(needsTitle({ event_name: 'push', ref: 'refs/heads/main' }), true);
    assert.equal(needsTitle({ event_name: 'pull_request', base_ref: 'dev' }), false);
    assert.equal(needsTitle({ event_name: 'workflow_dispatch', ref: 'refs/heads/main' }), false);
    assert.match(title.run, /gh api .*pulls\/\$PR_NUMBER/);
    assert.match(title.run, /git show -s --format=%s "\$GITHUB_SHA"/);
    const { version } = JSON.parse(read('frontend/package.json'));
    const script = fileURLToPath(new URL('../verify-release-title.mjs', import.meta.url));
    for (const [subject, succeeds] of [[`release: v${version}`, true], [`release: v${version} (#1)`, false],
        ['fix: update the preview', false], ['release: v999.0.0', false]]) {
        const result = spawnSync(process.execPath, [script, subject]);
        assert.ifError(result.error);
        assert.equal(result.status === 0, succeeds);
    }
});

test('Gradle dependency submission uses the default branch and the backend build root', () => {
    const graph = require('js-yaml').load(read('.github/workflows/dependency-submission.yml'));
    assert.deepEqual(Object.keys(graph.on), ['push', 'workflow_dispatch']);
    assert.deepEqual(graph.on.push.branches, ['dev']);
    assert.ok(graph.on.push.paths.includes('backend/gradle.lockfile'));
    assert.deepEqual(graph.permissions, { contents: 'read' });
    const submission = graph.jobs['submit-gradle-dependencies'];
    assert.equal(submission.if, "github.repository == 'hanjeun/reserve' && github.ref == 'refs/heads/dev'");
    assert.deepEqual(submission.permissions, { contents: 'write' });
    assert.equal(submission.steps[0].with['persist-credentials'], false);
    const submit = submission.steps.find(entry => /^gradle\/actions\/dependency-submission@[a-f0-9]{40}$/.test(entry.uses));
    assert.equal(submit.with['build-root-directory'], 'backend');
});

test('image publication remains main-push-only and staging downloads only verified source CI artifacts', () => {
    const mainPush = "github.ref == 'refs/heads/main' && github.event_name == 'push'";
    assert.ok(!frontend.steps.some(entry => /^appleboy\//.test(entry.uses ?? '')));
    const download = staging.steps.find(entry => entry.name === 'Download source CI frontend');
    assert.match(download.run, /gh run download "\$SOURCE_RUN_ID"/);
    assert.match(download.run, /frontend-release-\$SOURCE_SHA/);
    assert.deepEqual(staging.needs, ['verify-source']);
    assert.equal(staging.env.SOURCE_RUN_ID, '${{ needs.verify-source.outputs.run-id }}');
    assert.equal(staging.env.SOURCE_SHA, '${{ needs.verify-source.outputs.sha }}');
    assert.equal(staging.steps.find(entry => entry.name === 'Download marketing release').if, "vars.RESERVE_DOMAIN_SPLIT == 'true'");
    const transfers = staging.steps.filter(entry => /^appleboy\/scp-action@/.test(entry.uses ?? ''));
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0].with.source, 'reserve-stage.tar.gz');
    assert.match(transfers[0].with.target, /outputs\.sha.*github\.run_id.*github\.run_attempt/);
    assert.ok(staging.steps.indexOf(transfers[0]) > staging.steps.findIndex(entry => entry.name === 'Require current main before server access'));
    for (const job of [backend]) {
        const writes = job.steps.filter(entry => /^docker\/login-action@/.test(entry.uses ?? '')
            || /docker push\b|docker (?:build|buildx build)[^\n]*--push\b/.test(entry.run ?? ''));
        assert.ok(writes.length > 0);
        for (const entry of writes) {
            if (job.if !== mainPush) assert.equal(entry.if, mainPush, entry.name);
        }
    }
});

test('the staging bundle checks SHA and bytes before preparing app and marketing releases', () => {
    const stamp = frontend.steps.find(entry => entry.name === 'Stamp frontend release');
    const upload = frontend.steps.find(entry => entry.name === 'Upload built frontend');
    assert.equal(stamp.env.FRONTEND_RELEASE, '${{ github.sha }}');
    assert.ok(frontend.steps.indexOf(stamp) < frontend.steps.indexOf(upload));
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'reserve-stage-test-'));
    const sha = 'a'.repeat(40);
    const home = path.join(fixture, 'home');
    const html = path.join(fixture, 'html');
    const bin = path.join(fixture, 'bin');
    const source = path.join(fixture, 'frontend', 'dist');
    const marketingSource = path.join(fixture, 'marketing', 'dist');
    const release = path.join(html, 'releases', sha);
    const marketingRelease = path.join(html, 'marketing', 'releases', sha);
    const uploaded = path.join(home, `reserve-stage-${sha}-123-1`);
    const output = path.join(fixture, 'output');
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(bin, 'sudo'), '#!/usr/bin/env bash\nexec "$@"\n', { mode: 0o755 });
    fs.mkdirSync(path.join(fixture, 'scripts'));
    fs.mkdirSync(path.join(fixture, 'nginx'));
    fs.writeFileSync(path.join(fixture, 'nginx', 'default.conf'), 'reviewed nginx candidate\n');
    fs.writeFileSync(path.join(fixture, 'scripts', 'preserve-frontend-assets.sh'), read('scripts/preserve-frontend-assets.sh'));
    fs.writeFileSync(path.join(fixture, 'scripts', 'domain-release.sh'), read('scripts/domain-release.sh')
        .replaceAll('/usr/share/nginx/html', bashPath(html)).replaceAll('/home/ubuntu', bashPath(home)));
    const packScript = staging.steps.find(entry => entry.name === 'Pack release staging files').run;
    const stageScript = staging.steps.find(entry => entry.name === 'Stage frontend release').with.script
        .replaceAll('/usr/share/nginx/html', bashPath(html)).replaceAll('/home/ubuntu', bashPath(home));
    const run = (script, env) => spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['-e', '-c', 'export PATH="$TASK_MOCK_BIN:$PATH"; ' + script], {
            cwd: fixture, encoding: 'utf8', timeout: 15000,
            env: { ...process.env, TASK_MOCK_BIN: bashPath(bin), FRONTEND_RELEASE: sha, SOURCE_SHA: sha,
                STAGING_RUN_ID: '123', STAGING_ATTEMPT: '1', GITHUB_OUTPUT: bashPath(output), ...env },
        });
    const prepare = ({ index = '<main>app origin</main>', asset = 'original asset', marketing } = {}) => {
        fs.mkdirSync(path.join(source, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(source, 'index.html'), index);
        fs.writeFileSync(path.join(source, 'release-id.txt'), `${sha}\n`);
        fs.writeFileSync(path.join(source, 'assets', 'app-abcdefgh.js'), asset);
        if (marketing) {
            fs.mkdirSync(marketingSource, { recursive: true });
            fs.writeFileSync(path.join(marketingSource, 'index.html'), marketing);
            fs.writeFileSync(path.join(marketingSource, 'release-id.txt'), `${sha}\n`);
        }
        const split = String(Boolean(marketing));
        fs.writeFileSync(output, '');
        const packed = run(packScript, { RESERVE_DOMAIN_SPLIT: split });
        assert.ifError(packed.error);
        assert.equal(packed.status, 0, packed.stderr + packed.stdout);
        const digest = fs.readFileSync(output, 'utf8').match(/^digest=([0-9a-f]{64})/m)?.[1];
        assert.ok(digest);
        fs.mkdirSync(uploaded);
        fs.copyFileSync(path.join(fixture, 'reserve-stage.tar.gz'), path.join(uploaded, 'reserve-stage.tar.gz'));
        return { STAGING_SHA256: digest, RESERVE_DOMAIN_SPLIT: split };
    };
    try {
        const corrupted = prepare();
        fs.appendFileSync(path.join(uploaded, 'reserve-stage.tar.gz'), 'changed transfer');
        assert.notEqual(run(stageScript, corrupted).status, 0);
        assert.equal(fs.existsSync(release), false);
        assert.equal(fs.existsSync(uploaded), false);
        assert.notEqual(run(packScript, { SOURCE_SHA: 'b'.repeat(40), RESERVE_DOMAIN_SPLIT: 'false' }).status, 0);
        const first = run(stageScript, prepare());
        assert.ifError(first.error);
        assert.equal(first.status, 0, first.stderr + first.stdout);
        assert.equal(fs.readFileSync(path.join(home, `default-${sha}.conf`), 'utf8'), 'reviewed nginx candidate\n');
        assert.equal(fs.existsSync(marketingRelease), false);
        const retry = run(stageScript, prepare());
        assert.equal(retry.status, 0, retry.stderr + retry.stdout);
        assert.notEqual(run(stageScript, prepare({ index: '<main>different domain configuration</main>' })).status, 0);
        assert.equal(fs.readFileSync(path.join(release, 'index.html'), 'utf8'), '<main>app origin</main>');
        assert.notEqual(run(stageScript, prepare({ asset: 'changed asset under the same filename' })).status, 0);
        assert.equal(fs.readFileSync(path.join(release, 'assets', 'app-abcdefgh.js'), 'utf8'), 'original asset');
        assert.equal(fs.readFileSync(path.join(release, 'release-id.txt'), 'utf8'), `${sha}\n`);

        const marketing = run(stageScript, prepare({ marketing: '<main>marketing</main>' }));
        assert.equal(marketing.status, 0, marketing.stderr + marketing.stdout);
        assert.equal(run(stageScript, prepare({ marketing: '<main>marketing</main>' })).status, 0);
        assert.notEqual(run(stageScript, prepare({ marketing: '<main>different marketing</main>' })).status, 0);
        assert.equal(fs.readFileSync(path.join(marketingRelease, 'index.html'), 'utf8'), '<main>marketing</main>');
        assert.equal(fs.existsSync(path.join(html, 'current')), false);
        assert.equal(fs.existsSync(path.join(html, 'marketing', 'current')), false);
    } finally {
        assert.equal(path.dirname(path.resolve(fixture)), path.resolve(os.tmpdir()));
        assert.ok(path.basename(fixture).startsWith('reserve-stage-test-'));
        fs.rmSync(fixture, { recursive: true, force: true });
    }
});

test('only verified successful evidence can skip tests; records and required checks fail closed', () => {
    for (const job of [backendTests, prepareFrontendTests]) {
        const restore = step(job, 'evidence');
        assert.match(restore.run, /ci-evidence\.mjs restore/);
        assert.match(restore.env.CI_FORCE_TESTS, /workflow_dispatch/);
        assert.equal(job.permissions.actions, 'read');
        for (const entry of job.steps.filter(entry => /gradlew .*\btest\b|npm run test:run|npm run test:e2e/.test(entry.run ?? ''))) {
            assert.match(entry.if, /steps\.evidence\.outputs\.reused != 'true'/);
            assert.equal(entry['continue-on-error'], undefined);
        }
    }
    assert.match(step(backendTests, 'record').run, /ci-evidence\.mjs record/);
    assert.equal(step(backendTests, 'record').if, undefined);
    const record = step(frontendTests, 'record');
    for (const job of [prepareFrontendTests, frontendCoreTests, frontendTests]) {
        assert.equal(job['runs-on'], frontendBrowserTests['runs-on']);
    }
    assert.match(record.run, /ci-evidence\.mjs record frontend/);
    assert.equal(record['continue-on-error'], undefined);
    assert.equal(record.env.EVIDENCE_EXPECTED_KEY, '${{ needs.prepare-frontend-tests.outputs.key }}');
    assert.match(record.if, /test-frontend-core\.outputs\.key == needs\.prepare-frontend-tests\.outputs\.key/);
    assert.match(record.if, /outputs\.pc_key.*outputs\.key/);
    assert.match(record.if, /outputs\.mobile_key.*outputs\.key/);
    assert.equal(frontendTests.steps.find(entry => entry.name === 'Upload successful frontend test evidence').if, "steps.record.outputs.key != ''");
    const script = read('scripts/ci-evidence.mjs');
    assert.match(script, /keyAt\(component, run\.head_sha, runtime\) !== key/);
    assert.match(script, /artifact\.digest/);
    assert.match(script, /proof\?\.version !== VERSION/);
    assert.match(script, /execute tests normally/);
});

test('public API readiness precedes cutover and never writes data', () => {
    const ready = deployment.steps.find(entry => entry.name === 'Public API readiness (before cutover)');
    const cutover = deployment.steps.find(entry => entry.name === 'Cut over frontend and backend');
    assert.ok(deployment.steps.indexOf(ready) < deployment.steps.indexOf(cutover));
    assert.match(ready.with.script, /api\/stores\?page=0&size=48&sort=rating/);
    assert.match(ready.with.script, /READY.*-ge 2/);
    assert.match(ready.with.script, /seconds < 2\.5/);
    assert.doesNotMatch(ready.with.script, /--request|--data|Authorization|INSERT|UPDATE|DELETE/);
});

test('latency logs contain coarse routes and durations, never request identifiers or secrets', () => {
    const config = read('nginx/default.conf');
    const format = config.match(/log_format reserve_timing[\s\S]*?;/)?.[0];
    assert.ok(format);
    assert.match(format, /\$request_time/);
    assert.match(format, /\$upstream_header_time/);
    assert.doesNotMatch(format, /\$request_uri|\$args|\$remote_addr|\$http_|\$request_body|\$uri\b|\$request\b/);
});

test('public pages ship an indexable robots meta in the raw HTML', () => {
// nginx map은 빈 값에 정규식을 평가하지 않으므로 색인 허용 값은 빈 리터럴로 명시한다.
    const config = read('nginx/default.conf');
    const robotsMeta = config.match(/map \$reserve_robots_tag \$reserve_robots_meta \{[\s\S]*?\}/)?.[0];
    assert.ok(robotsMeta);
    assert.match(robotsMeta, /default\s+"index, follow";/);
    assert.match(robotsMeta, /"noindex, nofollow"\s+"noindex, nofollow";/);
    for (const block of config.match(/^map [\s\S]*?^\}/gm) ?? []) {
        assert.doesNotMatch(block, /^\s*"~\^\$"/m, 'map 에서 빈 값을 정규식 "~^$" 로 비교하지 않는다');
    }
});

test('the live backend must be schema and refund compatible before deployment', () => {
    assert.match(backend.steps.find(entry => entry.name === 'Build Docker image').run, /--label reserve\.schema-compat=v280-mfa-completion-settlement-v1/);
    const detect = step(deployment, 'detect');
    assert.equal(detect.run, 'bash scripts/detect-active-upstream.sh');
    assert.match(detectionScript, /SCHEMA_COMPAT.*reserve\.schema-compat/);
    assert.match(detectionScript, /"\$SCHEMA_COMPAT" != 'v280-mfa-completion-settlement-v1'/);
});

test('automatic cutover requires recovery support for waiting, signup, private deletion, feed retention, benefit approval, interactions and managed login methods', () => {
    const build = backend.steps.find(entry => entry.name === 'Build Docker image');
    const detect = step(deployment, 'detect');
    const cutover = deployment.steps.find(entry => entry.name === 'Cut over frontend and backend');
    assert.match(build.run, /--label reserve\.feature-compat=waiting-signup-hidden-feed-oauth-login-session-admission-mfa-completion-test-settlement-v11/);
    assert.match(detectionScript, /"\$FEATURE_COMPAT" != 'waiting-signup-hidden-feed-oauth-login-session-admission-mfa-completion-test-settlement-v11'/);
    assert.ok(detectionScript.indexOf('"$FEATURE_COMPAT" !=') < detectionScript.indexOf('DETECTED_UPSTREAM='));
    assert.equal(cutover.env.CURRENT_UPSTREAM, '${{ env.CURRENT_UPSTREAM }}');
    assert.ok(cutover.with.envs.split(',').includes('CURRENT_UPSTREAM'));
    assert.match(cutover.with.script, /"\$LIVE_ROUTING" != "set \\\$service_url \$CURRENT_UPSTREAM;"/);
    assert.match(cutover.with.script, /for COMPATIBLE_UPSTREAM in "\$CURRENT_UPSTREAM" "\$TARGET_UPSTREAM"/);
    const compatibilityGuard = cutover.with.script.indexOf('"$FEATURE_COMPAT" !=');
    assert.ok(compatibilityGuard > 0);
    assert.match(cutover.with.script, /"\$FEATURE_COMPAT" != 'waiting-signup-hidden-feed-oauth-login-session-admission-mfa-completion-test-settlement-v11'/);
    assert.ok(compatibilityGuard < cutover.with.script.indexOf('trap rollback_cutover'));
    assert.ok(compatibilityGuard < cutover.with.script.indexOf('sudo touch "$ROLLBACK_DIR/cutover-started"'));
    assert.ok(deployment.steps.indexOf(detect) < deployment.steps.indexOf(cutover));
    for (const entry of [detect, cutover]) assert.equal(entry['continue-on-error'], undefined);
});

test('backend image compatibility requires private deletion, feed retention and managed login-method classes in the actual jar', () => {
    const dockerfile = read('backend/Dockerfile');
    const guard = dockerfile.indexOf('RUN for REQUIRED_CLASS');
    assert.ok(guard > dockerfile.indexOf('COPY ${JAR_FILE} app.jar'));
    assert.ok(guard < dockerfile.indexOf('ENTRYPOINT'));
    for (const entry of ['entity/ChatMessageHidden', 'repository/ChatMessageHiddenRepository', 'service/ChatMessageVisibilityService']) {
        assert.ok(dockerfile.includes(`BOOT-INF/classes/kr/it/reserve/chat/${entry}.class`));
    }
    for (const entry of ['entity/FeedPost', 'entity/FeedMedia', 'entity/FeedProfile', 'entity/FeedReport', 'entity/FeedReportImage',
        'entity/FeedAuditRecord', 'service/FeedMediaService', 'service/FeedRetentionService', 'service/FeedModerationService',
        'entity/ContentLike', 'entity/FeedComment', 'entity/FeedCommentReport', 'entity/FeedCommentReportImage', 'entity/FeedNotification', 'service/FeedNotificationService', 'FeedInteractionPolicy', 'service/ContentLikeService',
        'service/FeedCommentService', 'service/FeedCommentRetentionService', 'controller/FeedInteractionController', 'controller/AdminFeedCommentController']) {
        assert.ok(dockerfile.includes(`BOOT-INF/classes/kr/it/reserve/feed/${entry}.class`));
    }
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/feed/news/service/StoreNewsService.class'));
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/promotion/entity/Promotion\\$BenefitState.class'));
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/feed/news/dto/StoreNewsDto\\$BenefitReview.class'));
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/feed/news/controller/AdminStoreNewsController.class'));
    for (const entry of ['OAuthProviderTokenCipher', 'OAuthProviderTokenConverter', 'OAuthSessionIssuer', 'CustomOAuth2User\\$OAuthAuthentication', 'events/OAuthSecurityEventController',
        'events/OAuthSecurityEventKeys', 'events/OAuthSecurityEventMetadataClient', 'events/OAuthSecurityEventVerifier', 'events/OAuthSecurityEventRecord',
        'events/OAuthSecurityEventRepository', 'events/OAuthSecurityEventService', 'events/OAuthSecurityEventTransaction',
        'subject/OAuthSubjectSecurity', 'subject/OAuthSubjectSecurityRepository', 'subject/OAuthSubjectSecurityService',
        'events/NaverUnlinkEventVerifier', 'events/NaverUnlinkEventController']) {
        assert.ok(dockerfile.includes(`BOOT-INF/classes/kr/it/reserve/config/oauth2/${entry}.class`));
    }
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/config/updates/RedisEntityUpdateRelay.class'));
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/config/util/SecurityUtil\\$OAuthAuthenticationDetails.class'));
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/member/service/MemberWithdrawalService.class'));
    for (const entry of ['controller/LoginMethodController', 'service/LoginMethodService', 'entity/LoginMethodChallenge']) {
        assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/member/' + entry + '.class'));
    }
    assert.ok(dockerfile.includes('META-INF/orm.xml'));
    for (const entry of ['ReservationCreationGuard', 'ReservationRequest', 'AdmissionService']) {
        assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/reservation/admission/' + entry + '.class'));
    }
    for (const entry of ['member/mfa/MfaService', 'member/mfa/MfaPasskeys', 'member/mfa/MfaPolicy',
        'member/mfa/MfaController', 'member/mfa/MfaCredential', 'reservation/service/ReservationAutoCompletion',
        'payment/service/TestSettlementService', 'payment/entity/TestSettlementPayout']) {
        assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/' + entry + '.class'));
    }
    assert.ok(dockerfile.includes('BOOT-INF/classes/db/manual/mfa-completion-settlement.sql'));
    for (const entry of ['ServiceAdmissionService', 'ServiceAdmissionAutomaticPolicy', 'ServiceAdmissionLoadSampler']) {
        assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/global/admission/' + entry + '.class'));
    }
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/config/ServiceAdmissionHttpFilter.class'));
    assert.ok(dockerfile.includes('BOOT-INF/classes/redis/service-admission.lua'));
    for (const entry of ['redis/reservation-admission.lua', 'db/manual/jwt-session.sql', 'db/manual/reservation-admission.sql']) {
        assert.ok(dockerfile.includes('BOOT-INF/classes/' + entry));
    }
    assert.ok(dockerfile.includes('BOOT-INF/classes/kr/it/reserve/config/jwt/TokenProvider\\$VerifiedAuthentication.class'));
    assert.match(dockerfile, /jar tf app\.jar \| grep -F -x "\$REQUIRED_CLASS" > \/dev\/null \|\| exit 1/);
});

test('marketing smoke requires both restored layouts and rejects a partial or unrelated page', () => {
    const smoke = deployment.steps.find(entry => entry.name === 'Post-deploy smoke').with.script;
    const checks = smoke.split('\n').filter(line => line.trimStart().startsWith('grep -q ')
        && line.includes('$SMOKE_DIR/marketing.html')).join('\n');
    assert.ok(checks);
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'reserve-marketing-smoke-'));
    try {
        for (const [html, passes] of [
            ['<div id="section-0"></div><div id="mobile-section-0"></div>', true],
            ['<div id="section-0"></div>', false],
            ['<div id="mobile-section-0"></div>', false],
            ['<main id="features">old page</main>', false],
        ]) {
            fs.writeFileSync(path.join(fixture, 'marketing.html'), html);
            const result = spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
                ['-c', `set -euo pipefail\n${checks}`], {
                    encoding: 'utf8', timeout: 15000, env: { ...process.env, SMOKE_DIR: bashPath(fixture) },
                });
            assert.ifError(result.error);
            assert.equal(result.status === 0, passes, result.stderr + result.stdout);
        }
    } finally {
        assert.equal(path.dirname(path.resolve(fixture)), path.resolve(os.tmpdir()));
        assert.ok(path.basename(fixture).startsWith('reserve-marketing-smoke-'));
        fs.rmSync(fixture, { recursive: true, force: true });
    }
});

test('test failures retain reports without uploading frontend secret files', () => {
    const artifacts = job => job.steps.filter(entry => entry.uses?.startsWith('actions/upload-artifact@'));
    const backendReport = artifacts(backendTests).find(entry => entry.with.name === 'backend-test-report');
    const browserReport = artifacts(frontendBrowserTests).find(entry => entry.with.name === 'frontend-browser-failures-${{ matrix.project }}');
    assert.ok(backendReport && browserReport);
    assert.equal(backendReport.if, 'failure()');
    assert.match(backendReport.with.path, /backend\/build\/test-results\/test\//);
    assert.equal(browserReport.if, 'failure()');
    assert.equal(browserReport.with.path, 'frontend/test-results/');
    assert.equal(browserReport.with['retention-days'], 7);
    assert.doesNotMatch(browserReport.with.path, /\.env|frontend\/\*|^frontend\/$/);
});

test('backend, frontend, lockfile, and latest release notes stay version-aligned', () => {
    const frontendPackage = JSON.parse(read('frontend/package.json'));
    const lock = JSON.parse(read('frontend/package-lock.json'));
    const backendVersion = read('backend/build.gradle').match(/^version = '([^']+)'/m)?.[1];
    assert.match(frontendPackage.version, /^\d+\.\d+\.\d+$/);
    assert.equal(backendVersion, frontendPackage.version);
    assert.equal(lock.version, frontendPackage.version);
    assert.equal(lock.packages[''].version, frontendPackage.version);
    assert.equal(read('docs/CHANGELOG.md').match(/^## v(\d+\.\d+\.\d+)/m)?.[1], frontendPackage.version);
});

test('production FAQ gRPC is optional and forwards its read key only for the enabled pilot', () => {
    const launch = deployment.steps.find(entry => entry.name === 'Docker compose up (target)');
    const flag = 'RESERVE_AI_PILOT_FAQ_VECTOR_ENABLED';
    const host = 'RESERVE_AI_PILOT_FAQ_QDRANT_HOST';
    const key = 'RESERVE_AI_PILOT_FAQ_QDRANT_READ_KEY';
    assert.equal(launch.env[flag], "${{ vars.RESERVE_AI_PILOT_FAQ_VECTOR_ENABLED || 'false' }}");
    assert.match(launch.env[key], /vars\.RESERVE_AI_PILOT_ENABLED == 'true' && vars\.RESERVE_AI_PILOT_FAQ_VECTOR_ENABLED == 'true' && secrets\.RESERVE_AI_PILOT_FAQ_QDRANT_READ_KEY/);
    const script = launch.with.script;
    const guard = script.indexOf('case "$RESERVE_AI_PILOT_FAQ_VECTOR_ENABLED"');
    const start = script.indexOf(' up -d');
    assert.ok(guard >= 0 && guard < start);
    for (const slot of ['blue', 'green']) {
        const compose = read(`infra/compose/docker-compose-${slot}.yml`);
        for (const name of [flag, host, key]) {
            assert.ok(launch.with.envs.split(',').includes(name), name);
            assert.ok(compose.includes(`- ${name}=`), name);
        }
    }
});

test('frontend release smoke uses the built artifact before publication even when earlier tests are reused', () => {
    const names = frontend.steps.map(entry => entry.name);
    const build = names.indexOf('Build React app');
    const assets = frontend.steps.find(entry => entry.name === 'Verify built frontend asset manifest');
    const stamp = names.indexOf('Stamp frontend release');
    assert.ok(build < frontend.steps.indexOf(assets) && frontend.steps.indexOf(assets) < stamp);
    assert.equal(assets.if, undefined);
    assert.notEqual(assets['continue-on-error'], true);
    assert.equal(assets.run, 'bash scripts/preserve-frontend-assets.sh --check-build frontend/dist');
    const install = names.indexOf('Install release smoke browser');
    const smoke = frontend.steps.find(entry => entry.name === 'Test built frontend');
    const check = frontend.steps.indexOf(smoke);
    const upload = names.indexOf('Upload built frontend');
    assert.equal(frontend['runs-on'], frontendBrowserTests['runs-on']);
    assert.ok(build >= 0 && build < stamp && stamp < install && install < check && check < upload);
    assert.equal(smoke.if, undefined);
    assert.notEqual(smoke['continue-on-error'], true);
    assert.equal(smoke.env.RESERVE_E2E_DIST, 'true');
    assert.match(smoke.run, /--project=chromium --grep @release-smoke/);
    assert.equal(smoke['working-directory'], 'frontend');
    assert.match(read('frontend/playwright.config.js'), /npm run preview -- --host 127\.0\.0\.1 --port 4173 --strictPort/);
});
