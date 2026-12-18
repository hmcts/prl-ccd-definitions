# prl-ccd-definitions

Project creating Family Private Law (PRL) CCD config files...

Updated with Release 4.0 and Solicitor upload journey

## Usage

Clone project and in the project directory run: 
 - `yarn install && yarn reset-ccd-submodule`

The optional local/preview exception-record setup reuses a pinned upstream
bulk-scan definitions submodule. See [Exception records](https://github.com/hmcts/prl-cos-api/blob/master/docs/exception-records.md).

Check `package.json` for a list of `yarn` scripts for XLS file generation and project management. Eg. AAT XLS file can
be generated with `yarn generate-excel-aat`

Run `yarn test:coverage` to execute the unit suite and collect coverage for the
JavaScript build scripts in `bin/`, including scripts launched in child Node
processes. This writes `coverage/lcov.info` for the existing Sonar configuration.
Jenkins already runs this command before its Sonar scan; generated reports are
ignored by Git.
Coverage runs allow 15 seconds per test to accommodate instrumentation on CI
agents. The normal unit-test command retains its five-second timeout.

#### Troubleshooting

### Managing Preview environment PODs
Make sure you have added the label 'enable_keep_helm' while creating the PR. Otherwise, add the label and re-trigger the build.

### Error: Cannot find modules

When trying to create a XLS file ends with error message mentioning a module cannot be found

<details>
  <summary>Example error output</summary>

```sh
yarn run v1.22.5
$ TARGET_ENV=aat CCD_DEF_COS_URL=$npm_package_config_aat_cosUrl CCD_DEF_CCD_URL=$npm_package_config_aat_ccdUrl yarn run generate-excel -e *-prod.json
$ yarn --cwd ccd-definition-processor json2xlsx -D ../definitions/private-law/json -o ../definitions/private-law/xlsx/ccd-config-PRL-${TARGET_ENV:-base}.xlsx -e '*-prod.json'
$ node ./bin/json2xlsx -D ../definitions/private-law/json -o ../definitions/private-law/xlsx/ccd-config-PRL-aat.xlsx -e '*-prod.json'
node:internal/modules/cjs/loader:927
  throw err;
  ^

Error: Cannot find module 'matcher'
Require stack:
- [...]/prl-ccd-definitions/ccd-definition-processor/src/main/lib/file-utils.js
- [...]/prl-ccd-definitions/ccd-definition-processor/src/main/json2xlsx.js
- [...]/prl-ccd-definitions/ccd-definition-processor/bin/json2xlsx.js
    at Function.Module._resolveFilename (node:internal/modules/cjs/loader:924:15)
    at Function.Module._load (node:internal/modules/cjs/loader:769:27)
    at Module.require (node:internal/modules/cjs/loader:996:19)
    at require (node:internal/modules/cjs/helpers:92:18)
    at Object.<anonymous> ([...]/prl-ccd-definitions/ccd-definition-processor/src/main/lib/file-utils.js:4:17)
    at Module._compile (node:internal/modules/cjs/loader:1092:14)
    at Object.Module._extensions..js (node:internal/modules/cjs/loader:1121:10)
    at Module.load (node:internal/modules/cjs/loader:972:32)
    at Function.Module._load (node:internal/modules/cjs/loader:813:14)
    at Module.require (node:internal/modules/cjs/loader:996:19) {
  code: 'MODULE_NOT_FOUND',
  requireStack: [
    '[...]/prl-ccd-definitions/ccd-definition-processor/src/main/lib/file-utils.js',
    '[...]/prl-ccd-definitions/ccd-definition-processor/src/main/json2xlsx.js',
    '[...]/prl-ccd-definitions/ccd-definition-processor/bin/json2xlsx.js'
  ]
}
```

</details>

try to reset definition processor submodule with `yarn reset-ccd-submodule`. Prerequisite: `yarn install` had been run before. 

## Running E2E against remote environment
```$bash
 SHOW_BROWSER_WINDOW=true PARALLEL_CHUNKS=5 yarn test
```
## Changes after yarn upgrade

After the yarn upgrade you need to follow the below steps to ensure that yarn commands are working fine in local:
1. Ensure that branch is synched with master
2. Run _yarn install_ in local
3. Run _yarn reset-ccd-submodule_ in local
4. Now you can run the yarn commands locally.
5. Also the file to update the environment urls is now env.json (env.json is read by json-env.js)

### Generate Excel Configs for a specific environment i.e. AAT/DEMO/ITHC/PERFTEST

* Note AuthorisationCaseType-prod.json file is used to shutter Production env, don't remove it
```
yarn generate-excel-(local/demo/aat/ithc/perftest/prod)
```

## Testing with prl-cos

### If your ticket doesn’t require changes in the prl-cos API

1. No changes are needed in this repository, and everything will be set automatically.

### If your ticket includes changes in the prl-cos API

1. Create a new label in lines of `pr-cos:pr-3309` # Replace `3309` with the PR number of the prl-cos update you want to test against this repo
2. If you make additional changes to the cos pr, the easiest way to reflect them in this repo is to delete the cos pod of this PR so it pulls the latest image from the PR:
    ```bash
    kubectl delete pod -n private-law prl-ccd-definitions-pr-2600-java-64b88bc8f4-ffn2v 
    ```

### Functional End-to-End (E2E) Tests

Functional end-to-end (E2E) tests are hosted in the [prl-e2e-tests](https://github.com/hmcts/prl-e2e-tests) repository.

To run E2E tests on your PR build, add the label `enable-prl-e2e-tests`. This will initiate a Playwright smoke test. Developers should add this label when their changes are ready for code review.

Smoke tests from this repository are executed by triggering a build job in Jenkins.

The smoke test is run against **AAT** in the master build.

### Credential environment variables

Credentials must be provided through environment variables sourced from Azure Key Vault references in pipeline/deployment config.

Required variables:

- `LEGALPROFESSIONAL_TESTUSER_ONE`
- `LEGALPROFESSIONAL_TESTPASSWORD_ONE`
- `CITIZEN_TEST_EMAIL`
- `CITIZEN_TEST_PASSWORD`
- `CCD_API_GATEWAY_IDAM_CLIENT_SECRET`
- `PRL_S2S_SECRET`

Existing secret mapping used by pipelines:

- `CITIZEN_TEST_EMAIL` <- Azure Key Vault secret `citizen-user` from `prl-${env}` (for example `prl-aat`)
- `CITIZEN_TEST_PASSWORD` <- Azure Key Vault secret `citizen-password` from `prl-${env}` (for example `prl-aat`)

Compatibility note:

- Existing Azure Key Vault secret keys are preserved; only application/script consumers are moved to env-only reads.
- Test payment form values in `test/end-to-end/citizenFrontendSupport/caseCreate.js` remain fixed non-sensitive data.

### Preview Database changes
Preview is now set up with a PostgreSQL flexible server. The database host is `private-law-preview.postgres.database.azure.com`. 
While the databases are listed in [values.preview.template.yaml](charts/prl-ccd-definitions/values.preview.template.yaml) under `postgresql` section. 
The password is present in aat key value under the secret `preview-db-password`   

### WA preview set up
On the pull request set label `pr-values:wa`

To test DMN changes update the branch name in [Jenkinsfile_CNP](Jenkinsfile_CNP) file (`def dmnBranch = "<branch_name>"`). 
**Note**: Before merging, revert it to the master branch (`def dmnBranch = "master"`)

### Bulk-scan preview setup

Add the PR label `pr-values:bulk-scan` and rebuild to deploy the optional
bulk-scan orchestrator and enable **Attach record to existing case**. This can
be combined with `pr-values:wa`. See [Exception records](https://github.com/hmcts/prl-cos-api/blob/master/docs/exception-records.md#preview-attachment-setup)
for configuration and access requirements.

### AM role assignment
To add new AAT user to preview update [preview-am-role-assignments.json](config/preview-am-role-assignments.json).

### Hearing set up
Enabled hearing by default in preview.

### STUB
