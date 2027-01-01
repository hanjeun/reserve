import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const read = path => fs.readFileSync(new URL('../../infra/' + path, import.meta.url), 'utf8');
const load = path => require('js-yaml').load(read(path));

test('기본 배포는 두 색상 모두 기존 MySQL과 제한 계정을 유지해요', () => {
    for (const color of ['blue', 'green']) {
        const { environment } = load(`compose/docker-compose-${color}.yml`).services[color];
        assert.ok(environment.includes('SPRING_DATASOURCE_URL=jdbc:mysql://mysql:3306/reserve?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true'));
        assert.ok(environment.includes('DB_USERNAME=reserve_app'));
        assert.ok(environment.includes('SPRING_JPA_HIBERNATE_DDL_AUTO=validate'));
        assert.ok(environment.every(value => !/^(RESERVE_RDS_|SPRING_CONFIG_ADDITIONAL_LOCATION=)/.test(value)));
        for (const flag of ['RESERVE_RESERVATION_SLOT_LOCK_ENABLED', 'RESERVE_SCHEDULER_LEASES_ENABLED']) {
            assert.ok(environment.includes(flag + '=${' + flag + ':-false}'));
        }
    }
});

test('현재 원장과 배포 후보를 같은 Compose 인수로 대조하고 대상 색상만 시작해요', () => {
    const deploy = load('../.github/workflows/CD.yml').jobs['deploy-backend'].steps;
    const upload = deploy.find(s => s.name === 'Stage RDS client for target');
    assert.equal(upload.if, "vars.RESERVE_RDS_HOST != ''");
    assert.equal(upload.with.strip_components, 2);
    assert.equal(upload.with.target, '/home/ubuntu/reserve-db/${{ env.TARGET_UPSTREAM }}/');
    assert.equal(upload.with.source, 'infra/compose/docker-compose-rds.yml,infra/aws/rds-client.properties');
    const guards = deploy.find(s => s.name === 'Deploy deployment guards to EC2');
    assert.ok(guards.with.source.split(',').includes('scripts/check-deployment-database.py'));
    const launch = deploy.find(s => s.name === 'Docker compose up (target)');
    const { script, envs } = launch.with;
    for (const key of ['RESERVE_RDS_HOST', 'RESERVE_RDS_TRUST_PASSWORD', 'RESERVE_RESERVATION_SLOT_LOCK_ENABLED',
        'RESERVE_SCHEDULER_LEASES_ENABLED']) {
        assert.ok(launch.env[key] && envs.split(',').includes(key));
    }
    assert.match(launch.env.RESERVE_RDS_TRUST_PASSWORD, /vars\.RESERVE_RDS_HOST != '' && secrets\.RESERVE_RDS_TRUST_PASSWORD/);
    assert.ok(script.includes('set -- "$@" -f /home/ubuntu/docker-compose-${{ env.CURRENT_UPSTREAM }}.yml -f /home/ubuntu/reserve-db/${{ env.TARGET_UPSTREAM }}/docker-compose-rds.yml'));
    const args = '-f /home/ubuntu/docker-compose-${{ env.TARGET_UPSTREAM }}.yml "$@"';
    const check = 'sudo -E python3 -I /home/ubuntu/scripts/check-deployment-database.py "${{ env.CURRENT_UPSTREAM }}" "${{ env.TARGET_UPSTREAM }}" ' + args;
    const steps = script.trim().split('\n').map(l => l.trim());
    assert.equal(steps.at(0), 'set -e');
    assert.equal(steps.at(-3), check);
    assert.match(steps.at(-2), /check-deployment-memory\.sh/);
    assert.equal(steps.at(-1), 'sudo -E docker compose ' + args + ' up -d "${{ env.TARGET_UPSTREAM }}"');
    assert.match(load('compose/docker-compose-rds.yml').services.blue.volumes[0].source, /RESERVE_RDS_CLIENT_PATH:-\.\.\/aws\/rds-client\.properties/);
});

test('두 색상에서 모두 제한 계정과 인증서 검증을 강제하고 기존 내부 DB 주소를 덮어써요', () => {
    const overlay = load('compose/docker-compose-rds.yml');
    const props = read('aws/rds-client.properties');
    for (const color of ['blue', 'green']) {
        const { environment, volumes } = overlay.services[color];
        assert.equal(environment.DB_USERNAME, 'reserve_app');
        assert.match(environment.DB_PASSWORD, /^\$\{DB_APP_PASSWORD:\?/);
        assert.equal(environment.SPRING_JPA_HIBERNATE_DDL_AUTO, 'validate');
        assert.match(environment.SPRING_DATASOURCE_URL, /RESERVE_RDS_HOST:\?.*sslMode=VERIFY_IDENTITY&allowPublicKeyRetrieval=false$/);
        assert.doesNotMatch(environment.SPRING_DATASOURCE_URL, /useSSL=false|mysql:\/\/mysql:/);
        assert.ok(volumes.every(v => v.read_only && v.bind.create_host_path === false));
        assert.equal('file:' + volumes[0].target, environment.SPRING_CONFIG_ADDITIONAL_LOCATION);
        assert.ok(props.includes('trustCertificateKeyStoreUrl]=file:' + volumes[1].target));
        assert.ok(props.includes('trustCertificateKeyStorePassword]=${RESERVE_RDS_TRUST_PASSWORD}'));
    }
});
