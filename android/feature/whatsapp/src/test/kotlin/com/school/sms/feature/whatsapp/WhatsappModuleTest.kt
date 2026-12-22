package com.school.sms.feature.whatsapp

import org.junit.Assert.assertEquals
import org.junit.Test

class WhatsappModuleTest {
    @Test
    fun nameMatchesModulePath() {
        assertEquals("feature:whatsapp", WhatsappModule.NAME)
    }
}
