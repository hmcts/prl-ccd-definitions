const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const accessControl = require('../../../ccd-definition-processor/src/main/lib/access-control-transformer');
const { SpreadsheetConvert } = require('../../../ccd-definition-processor/src/main/lib/ccd-spreadsheet-utils');

describe('Exception record spreadsheet generation', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = path.join(root, 'bulk-scan-ccd-definitions/definitions/privatelaw/data/sheets');
  const outputDirectory = path.join(root, 'build/exception-record');
  let destination;

  beforeEach(() => {
    destination = path.join(outputDirectory, `test-${randomUUID()}.xlsx`);
  });

  afterEach(() => {
    fs.rmSync(destination, { force: true });
  });

  function generate(environment, orchestratorUrl = '') {
    execFileSync(process.execPath, ['bin/generate-exception-record-definition.js', environment, path.basename(destination)], {
      cwd: root,
      env: { ...process.env, CCD_DEF_BULK_SCAN_ORCHESTRATOR_URL: orchestratorUrl },
      stdio: 'pipe'
    });
    return new SpreadsheetConvert(destination);
  }

  function withoutDates(rows, headers) {
    return rows.map(row => {
      return Object.fromEntries(Object.entries(row).filter(([key, value]) => {
        return !['LiveFrom', 'LiveTo'].includes(key) && value !== '' && value !== undefined
          && (!headers || headers.has(key));
      }));
    });
  }

  for (const environment of ['local', 'preview']) {
    it(`preserves upstream fields, layouts, states and permissions in ${environment}`, async () => {
      const workbook = generate(environment, 'http://orchestrator-for-this-environment');
      const sheets = ['CaseField', 'CaseEventToFields', 'CaseEventToComplexTypes', 'ComplexTypes',
        'FixedLists', 'State', 'AuthorisationCaseField', 'AuthorisationComplexType',
        'AuthorisationCaseEvent', 'AuthorisationCaseState', 'AuthorisationCaseType'];
      const actual = await Promise.all(sheets.map(sheet => {
        return workbook.sheet2Json(sheet);
      }));
      sheets.forEach((sheet, index) => {
        const sourceFile = path.join(source, `${sheet}.json`);
        const original = fs.readFileSync(sourceFile, 'utf8');
        // Upstream's own template determines which JSON properties are imported.
        const cells = workbook.workbook.Sheets[sheet];
        const headers = new Set(Object.keys(cells).filter(cell => {
          return /^[A-Z]+3$/.test(cell);
        }).map(cell => {
          return cells[cell].v;
        }));
        const rows = JSON.parse(original.replace(/\{NeverShowThisFieldOnUI\}/g, 'DO_NOT_SHOW')).filter(row => {
          return row.CaseEventID !== 'completeAwaitingPaymentDCNProcessing';
        });
        const expected = headers.has('AccessProfile') ? accessControl.transform(rows) : rows;
        assert.deepEqual(withoutDates(actual[index]), withoutDates(expected, headers), sheet);
        assert.equal(fs.readFileSync(sourceFile, 'utf8'), original);
      });
    });
  }

  it('matches the AAT event set while substituting the callback host', async () => {
    const url = 'http://orchestrator-for-this-environment';
    const workbook = generate('local', url);
    const actual = await workbook.sheet2Json('CaseEvent');
    const original = fs.readFileSync(path.join(source, 'CaseEvent.json'), 'utf8');
    const expected = JSON.parse(original.replace(/\$\{CCD_DEF_BULK_SCAN_ORCHESTRATOR_URL\}/g, url)).filter(event => {
      return event.ID !== 'completeAwaitingPaymentDCNProcessing';
    });
    assert.deepEqual(withoutDates(actual), withoutDates(expected));
    assert.deepEqual(actual.map(event => {
      return event.ID;
    }), ['createException', 'attachToExistingCase', 'rejectRecord', 'updateManually']);
  });

  it('offers no further event after an exception record has been attached', async () => {
    const workbook = generate('local', 'http://localhost:8582');
    const events = await workbook.sheet2Json('CaseEvent');
    const available = events.filter(event => {
      return (event['PreConditionState(s)'] || '').split(';').some(state => {
        return state === '*' || state === 'ScannedRecordAttachedToCase';
      });
    });
    assert.deepEqual(available, []);
  });

  it('uses the PR orchestrator service for the preview attachment callback', async () => {
    const url = 'http://prl-ccd-definitions-pr-3961-bulk-scan-orchestrator';
    const workbook = generate('preview', url);
    const events = await workbook.sheet2Json('CaseEvent');
    const attachment = events.find(event => {
      return event.ID === 'attachToExistingCase';
    });
    assert.equal(attachment.CallBackURLAboutToSubmitEvent, `${url}/callback/attach_case`);
  });

  it('omits callback events when no orchestrator is configured', async () => {
    const workbook = generate('preview');
    const events = await workbook.sheet2Json('CaseEvent');
    assert.ok(events.some(event => {
      return event.ID === 'createException';
    }));
    assert.ok(events.every(event => {
      return !Object.keys(event).some(key => {
        return key.startsWith('CallBackURL');
      });
    }));
    const eventIds = new Set(events.map(event => {
      return event.ID;
    }));
    const sheets = ['AuthorisationCaseEvent', 'CaseEventToFields', 'CaseEventToComplexTypes'];
    const references = await Promise.all(sheets.map(sheet => {
      return workbook.sheet2Json(sheet);
    }));
    sheets.forEach((sheet, index) => {
      const rows = references[index];
      assert.ok(rows.every(row => {
        return !row.CaseEventID || eventIds.has(row.CaseEventID);
      }), `${sheet} must not retain permissions or pages for excluded events`);
    });
  });

  it('normalises a trailing slash in the configured callback URL', async () => {
    const workbook = generate('preview', 'https://orchestrator.example.test/');
    const events = await workbook.sheet2Json('CaseEvent');
    const attachment = events.find(event => {
      return event.ID === 'attachToExistingCase';
    });
    assert.equal(attachment.CallBackURLAboutToSubmitEvent, 'https://orchestrator.example.test/callback/attach_case');
  });

  it('rejects non-HTTP callback URLs before producing an import file', () => {
    assert.throws(() => {
      generate('preview', 'file:///tmp/orchestrator');
    }, /must be an HTTP or HTTPS URL/);
    assert.equal(fs.existsSync(destination), false);
  });

  for (const output of ['../outside.xlsx', '../../outside.xlsx', 'nested/definition.xlsx',
    '..\\outside.xlsx', 'C:\\temp\\outside.xlsx', '/tmp/outside.xlsx', 'definition.txt']) {
    it(`rejects an unsafe output filename: ${output}`, () => {
      assert.throws(() => {
        execFileSync(process.execPath, ['bin/generate-exception-record-definition.js', 'preview', output], {
          cwd: root, stdio: 'pipe'
        });
      }, /Output must be a simple .xlsx filename/);
      assert.equal(fs.existsSync(destination), false);
    });
  }

  it('rejects production generation', () => {
    assert.throws(() => {
      generate('prod');
    }, /supports only local and preview/);
  });

  it('matches the deployed AAT bulk-scan-system-update field permissions', async () => {
    const workbook = generate('local', 'http://localhost:8582');
    const permissions = await workbook.sheet2Json('AuthorisationCaseField');
    for (const field of ['envelopeCaseReference', 'envelopeLegacyCaseReference',
      'showEnvelopeCaseReference', 'showEnvelopeLegacyCaseReference', 'journeyClassification']) {
      const permission = permissions.find(row => {
        return row.CaseFieldID === field
          && (row.AccessProfile || row.UserRole) === 'caseworker-privatelaw-bulkscansystemupdate';
      });
      assert.ok(permission, `${field} needs the role used in AAT`);
      assert.equal(permission.CRUD, 'CRUD');
    }
  });

  it('resolves hidden-field conditions to the deployed AAT values', async () => {
    const workbook = generate('local', 'http://localhost:8582');
    const fields = await workbook.sheet2Json('CaseEventToFields');
    const conditions = fields.filter(row => {
      return row.CaseEventID === 'attachToExistingCase'
        && ['showEnvelopeCaseReference', 'showEnvelopeLegacyCaseReference'].includes(row.CaseFieldID);
    });
    assert.deepEqual(conditions.map(row => {
      return row.FieldShowCondition;
    }), ['envelopeCaseReference="DO_NOT_SHOW"', 'envelopeLegacyCaseReference="DO_NOT_SHOW"']);
  });
});
