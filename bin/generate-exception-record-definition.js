const fs = require('fs');
const path = require('path');

const { SpreadsheetBuilder, JsonHelper } = require('../ccd-definition-processor/src/main/lib/ccd-spreadsheet-utils');
const accessControl = require('../ccd-definition-processor/src/main/lib/access-control-transformer');

const environment = process.argv[2];
if (!['local', 'preview'].includes(environment)) {
  throw new Error('Exception record generation supports only local and preview.');
}

const definitionDirectory = path.resolve(__dirname, '../bulk-scan-ccd-definitions/definitions/privatelaw/data/sheets');
const outputDirectory = path.resolve(__dirname, '../build/exception-record');
const outputFileName = process.argv[3] || `ccd-config-PRL-exception-record-${environment}.xlsx`;
if (!/^[A-Za-z0-9_-]+\.xlsx$/.test(outputFileName)) {
  throw new Error('Output must be a simple .xlsx filename inside build/exception-record; paths are not allowed.');
}
const destination = path.join(outputDirectory, outputFileName);
const orchestratorUrl = (process.env.CCD_DEF_BULK_SCAN_ORCHESTRATOR_URL || '').replace(/\/$/, '');
if (orchestratorUrl && !['http:', 'https:'].includes(new URL(orchestratorUrl).protocol)) {
  throw new Error('CCD_DEF_BULK_SCAN_ORCHESTRATOR_URL must be an HTTP or HTTPS URL.');
}

const callbackEvents = new Set(['attachToExistingCase', 'createNewCase']);
// The deployed AAT Private Law definition does not expose this upstream payment-support event.
const excludedEvents = new Set(['completeAwaitingPaymentDCNProcessing']);

async function generate() {
  if (!fs.existsSync(definitionDirectory)) {
    throw new Error('Missing upstream definition. Run git submodule update --init bulk-scan-ccd-definitions.');
  }
  const template = path.resolve(__dirname, '../bulk-scan-ccd-definitions/env/ccd-template.xlsx');
  const builder = new SpreadsheetBuilder(template);
  await builder.loadAsync();

  // Upstream also excludes ChangeHistory when generating its import workbook.
  fs.readdirSync(definitionDirectory).filter(file => {
    return file.endsWith('.json') && file !== 'ChangeHistory.json';
  }).forEach(file => {
    // Match the deployed AAT sentinel; braces are not valid in XUI show conditions.
    let json = fs.readFileSync(path.join(definitionDirectory, file), 'utf8')
      .replace(/\{NeverShowThisFieldOnUI\}/g, 'DO_NOT_SHOW');
    if (orchestratorUrl) {
      json = json.replace(/\$\{CCD_DEF_BULK_SCAN_ORCHESTRATOR_URL\}/g, orchestratorUrl);
    }
    const rows = JSON.parse(json).filter(row => {
      const eventId = file === 'CaseEvent.json' ? row.ID : row.CaseEventID;
      return !excludedEvents.has(eventId) && (Boolean(orchestratorUrl) || !callbackEvents.has(eventId));
    });
    JsonHelper.convertPropertyValueStringToDate('LiveFrom', rows);
    JsonHelper.convertPropertyValueStringToDate('LiveTo', rows);
    const sheetName = path.basename(file, '.json');
    const headers = builder.workbook.sheet(sheetName).range('A3:AZ3').value()[0];
    // Older deployed definitions use UserRole; newer templates use AccessProfile.
    builder.updateSheetDataJson(sheetName, headers.includes('AccessProfile') ? accessControl.transform(rows) : rows);
  });

  fs.mkdirSync(outputDirectory, { recursive: true });
  await builder.saveAsAsync(destination);
  console.log(`Generated exception record definition: ${destination}`);
  if (!orchestratorUrl) {
    console.log('Creation is enabled; callback events require CCD_DEF_BULK_SCAN_ORCHESTRATOR_URL.');
  }
}

generate().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
