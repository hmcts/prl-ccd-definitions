package uk.gov.hmcts.reform.prl;

import org.junit.Test;
import uk.gov.hmcts.befta.dse.ccd.CcdEnvironment;

import java.util.List;
import java.util.Locale;

import static org.junit.Assert.assertEquals;

public class HighLevelDataSetupAppTest {

    @Test
    public void shouldImportExceptionRecordsAfterPrivateLawInPreview() {
        assertEquals(List.of(
            "definitions/private-law/xlsx/ccd-config-PRL-preview.xlsx",
            "build/exception-record/ccd-config-PRL-exception-record-preview.xlsx"
        ), HighLevelDataSetupApp.definitionFilesFor(CcdEnvironment.PREVIEW));
    }

    @Test
    public void shouldOnlyImportPrivateLawOutsidePreview() {
        for (CcdEnvironment environment : CcdEnvironment.values()) {
            if (environment != CcdEnvironment.PREVIEW) {
                String environmentName = environment.name().toLowerCase(Locale.UK);

                assertEquals(environment.name(), List.of(
                    String.format("definitions/private-law/xlsx/ccd-config-PRL-%s.xlsx", environmentName)
                ), HighLevelDataSetupApp.definitionFilesFor(environment));
            }
        }
    }
}
