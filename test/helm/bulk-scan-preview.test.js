const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

describe('Bulk-scan preview Helm rendering', () => {
  const root = path.resolve(__dirname, '../..');
  const chart = path.join(root, 'charts/prl-ccd-definitions');
  const release = 'prl-ccd-definitions-pr-1234';
  // Synthetic values only; do not read real credentials from the developer environment.
  const variables = {
    SERVICE_NAME: release,
    SERVICE_FQDN: `${release}.preview.platform.hmcts.net`,
    CHANGE_ID: '1234',
    COS_IMAGE: 'latest',
    ENABLE_WA: 'true',
    BULK_SCAN_IDAM_CLIENT_SECRET: 'test client "quoted" : #',
    BULK_SCAN_IDAM_USERNAME: 'test@example.invalid',
    BULK_SCAN_IDAM_PASSWORD: 'test password $ " : #',
    BULK_SCAN_S2S_SECRET: 'test-s2s-secret'
  };
  let directory;
  let renderedChart;

  before(function () {
    const dependencyTimeout = 90000;
    this.timeout(dependencyTimeout);
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'prl-bulk-scan-helm-'));
    renderedChart = path.join(directory, 'chart');
    fs.mkdirSync(path.join(renderedChart, 'charts'), { recursive: true });
    const definition = yaml.load(fs.readFileSync(path.join(chart, 'Chart.yaml'), 'utf8'));
    // Render the changed deployment and database slice with their real published charts.
    // Other PR services are deliberately outside this integration test.
    definition.dependencies = definition.dependencies.filter(dependency => {
      return ['bulk-scan-orchestrator', 'postgresql'].includes(dependency.name);
    });
    fs.writeFileSync(path.join(renderedChart, 'Chart.yaml'), yaml.dump(definition));
    fs.copyFileSync(path.join(chart, 'values.yaml'), path.join(renderedChart, 'values.yaml'));
    for (const entry of ['templates', 'files']) {
      fs.cpSync(path.join(chart, entry), path.join(renderedChart, entry), { recursive: true });
    }
    const cache = path.join(root, 'build/helm-test-dependencies');
    fs.mkdirSync(cache, { recursive: true });
    for (const dependency of definition.dependencies) {
      const archive = `${dependency.name}-${dependency.version}.tgz`;
      if (!fs.existsSync(path.join(cache, archive))) {
        execFileSync('helm', ['pull', `${dependency.repository}/${dependency.name}`, '--version', dependency.version, '--destination', cache], {
          timeout: 30000, stdio: 'pipe'
        });
      }
      fs.copyFileSync(path.join(cache, archive), path.join(renderedChart, 'charts', archive));
    }
    for (const name of ['preview', 'bulk-scan.preview', 'wa.preview']) {
      const template = fs.readFileSync(path.join(chart, `values.${name}.template.yaml`), 'utf8');
      const substituted = template.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, key) => {
        return variables[key] || '';
      });
      fs.writeFileSync(path.join(directory, `${name}.yaml`), substituted);
    }
  });

  after(() => {
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  });

  function render(overlays, overrides = []) {
    const output = execFileSync('helm', [
      'template', release, renderedChart, '--namespace', 'private-law',
      '--set', 'global.environment=aat', '--set', 'global.devMode=true',
      '--set', 'global.enableKeyVaults=true',
      ...['preview', ...overlays].flatMap(name => {
        return ['-f', path.join(directory, `${name}.yaml`)];
      }), ...overrides
    ], { encoding: 'utf8', timeout: 10000, stdio: 'pipe' });
    return yaml.loadAll(output).filter(Boolean);
  }

  for (const overlays of [[], ['wa.preview']]) {
    it(`does not deploy bulk scan without its label (${overlays.join(', ') || 'normal preview'})`, () => {
      const manifests = render(overlays);
      assert.ok(manifests.every(resource => {
        return !resource.metadata.name.includes('bulk-scan');
      }));
    });
  }

  for (const overlays of [['bulk-scan.preview'], ['bulk-scan.preview', 'wa.preview'], ['wa.preview', 'bulk-scan.preview']]) {
    it(`connects the PR service, configuration, secrets and database (${overlays.join(', ')})`, () => {
      const manifests = render(overlays);
      const resource = (kind, name) => {
        const found = manifests.find(item => {
          return item.kind === kind && item.metadata.name === `${release}-${name}`;
        });
        assert.ok(found, `${kind} ${name} must be rendered`);
        return found;
      };
      const deployment = resource('Deployment', 'bulk-scan-orchestrator');
      const pod = deployment.spec.template.spec;
      const container = pod.containers[0];
      const env = Object.fromEntries(container.env.map(entry => {
        return [entry.name, entry];
      }));
      assert.equal(env.CORE_CASE_DATA_API_URL.value, `http://${release}-ccd-data-store-api`);
      assert.equal(env.CDAM_URL.value, `http://${release}-cdam`);
      assert.equal(env.FLYWAY_SKIP_MIGRATIONS.value, 'false');
      assert.equal(env.DB_NAME.value, 'pr-1234-bulk-scan-orchestrator');
      assert.equal(env.DB_PASSWORD.valueFrom.secretKeyRef.name, 'postgres');
      const credentials = resource('Secret', 'bulk-scan-credentials');
      for (const [key, input] of Object.entries({
        IDAM_CLIENT_SECRET: variables.BULK_SCAN_IDAM_CLIENT_SECRET,
        IDAM_USERS_PRIVATELAW_USERNAME: variables.BULK_SCAN_IDAM_USERNAME,
        IDAM_USERS_PRIVATELAW_PASSWORD: variables.BULK_SCAN_IDAM_PASSWORD,
        S2S_SECRET: variables.BULK_SCAN_S2S_SECRET
      })) {
        assert.equal(env[key].valueFrom.secretKeyRef.name, credentials.metadata.name);
        assert.equal(env[key].valueFrom.secretKeyRef.key, key);
        assert.equal(Buffer.from(credentials.data[key], 'base64').toString(), input);
      }
      const configMap = resource('ConfigMap', 'bulk-scan-config');
      const volume = pod.volumes.find(entry => {
        return entry.name === 'bulk-scan-config';
      });
      assert.equal(volume.configMap.name, configMap.metadata.name);
      const mount = container.volumeMounts.find(entry => {
        return entry.name === volume.name;
      });
      assert.equal(env.SPRING_CONFIG_LOCATION.value, `file:${mount.mountPath}/application.yaml`);
      const config = yaml.load(configMap.data['application.yaml']);
      assert.equal(config.spring.datasource.password, '${DB_PASSWORD}');
      assert.equal(config.scheduling.task['check-envelopes-queue'].enabled, false);
      const service = resource('Service', 'bulk-scan-orchestrator');
      const httpPort = 80;
      assert.equal(service.spec.ports[0].port, httpPort);
      assert.equal(service.spec.ports[0].targetPort, container.ports[0].containerPort);
      const ingress = resource('Ingress', 'bulk-scan-orchestrator');
      assert.equal(ingress.spec.rules[0].host, `bulk-scan-orchestrator-${variables.SERVICE_FQDN}`);
      const databases = manifests.filter(item => {
        return item.kind === 'FlexibleServersDatabase';
      });
      const baseline = render([]).filter(item => {
        return item.kind === 'FlexibleServersDatabase';
      });
      const expectedDatabaseCount = baseline.length + 1;
      assert.equal(databases.length, expectedDatabaseCount);
      assert.ok(databases.some(item => {
        return item.metadata.name.includes('bulk-scan-orchestrator');
      }));
      assert.ok(manifests.every(item => {
        return item.kind !== 'SecretProviderClass';
      }), 'the pod must not require BSP vault access');
    });
  }

  for (const key of ['clientSecret', 'username', 'password', 's2sSecret']) {
    it(`fails rendering when the required ${key} is missing`, () => {
      assert.throws(() => {
        render(['bulk-scan.preview'], ['--set-string', `bulk-scan-orchestrator.credentials.${key}=`]);
      }, /is required/);
    });
  }
});
