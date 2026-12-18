const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

describe('Bulk-scan preview configuration', () => {
  const chart = path.resolve(__dirname, '../../../charts/prl-ccd-definitions');
  function read(file) {
    // Match Helm's last-key-wins behaviour for existing preview values.
    return yaml.load(fs.readFileSync(path.join(chart, file), 'utf8'), { json: true });
  }

  it('keeps the service optional and preserves all existing preview databases', () => {
    assert.equal(read('values.yaml')['bulk-scan-orchestrator'].enabled, false);
    const preview = read('values.preview.template.yaml');
    const overlay = read('values.bulk-scan.preview.template.yaml');
    assert.equal(overlay['bulk-scan-orchestrator'].enabled, true);
    assert.deepEqual(overlay.postgresql.setup.databases, [
      ...preview.postgresql.setup.databases, { name: 'pr-${CHANGE_ID}-bulk-scan-orchestrator' }
    ]);
    // Applying the WA overlay in either order cannot replace these settings.
    const wa = read('values.wa.preview.template.yaml');
    assert.equal(wa.postgresql, undefined);
    assert.equal(wa['bulk-scan-orchestrator'], undefined);
    assert.equal(overlay.wa, undefined);
  });

  it('routes case and document calls to the PR and reads credentials from Kubernetes secrets', () => {
    const service = read('values.bulk-scan.preview.template.yaml')['bulk-scan-orchestrator'].java;
    assert.equal(service.environment.CORE_CASE_DATA_API_URL, 'http://${SERVICE_NAME}-ccd-data-store-api');
    assert.equal(service.environment.CDAM_URL, 'http://${SERVICE_NAME}-cdam');
    assert.equal(service.environment.DB_NAME, 'pr-${CHANGE_ID}-bulk-scan-orchestrator');
    assert.equal(service.environment.FLYWAY_SKIP_MIGRATIONS, 'false');
    for (const name of ['IDAM_CLIENT_SECRET', 'IDAM_USERS_PRIVATELAW_USERNAME', 'IDAM_USERS_PRIVATELAW_PASSWORD', 'S2S_SECRET']) {
      assert.equal(service.environment[name], undefined);
      assert.equal(service.secrets[name].secretRef, '${SERVICE_NAME}-bulk-scan-credentials');
    }
    assert.equal(service.secrets.DB_PASSWORD.secretRef, 'postgres');
  });

  it('keeps the preview manual journey isolated from AAT queues and enables database migrations', () => {
    const config = read('files/bulk-scan/application.yaml');
    assert.equal(config.flyway['skip-migrations'], false);
    assert.equal(config.jms.enabled, false);
    assert.equal(config.scheduling.task['check-envelopes-queue'].enabled, false);
    assert.equal(config.scheduling.task['delete-envelopes-dlq-messages'].enabled, false);
    assert.equal(config.azure.servicebus.namespace, 'prl-preview-disabled');
    assert.deepEqual(config['service-config'].services.map(service => {
      return service.service;
    }), ['privatelaw']);
    assert.equal(config['service-config'].services[0]['auto-case-creation-enabled'], false);
    assert.equal(config['service-config'].services[0]['auto-case-update-enabled'], false);
  });
});
