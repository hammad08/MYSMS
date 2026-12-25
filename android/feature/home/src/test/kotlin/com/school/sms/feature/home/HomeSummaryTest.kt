package com.school.sms.feature.home

import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.MarkChange
import com.school.sms.core.network.api.HomeDiary
import com.school.sms.core.network.api.HomeMarks
import com.school.sms.core.network.api.HomeSummary
import org.junit.Assert.assertEquals
import org.junit.Test

/** What is left to do, with what was entered on this phone meanwhile. */
class HomeSummaryTest {
    private val summary = HomeSummary("2026-12-22", listOf(HomeDiary("5a", "Class 5", "A", 5, 1)), listOf(HomeMarks("5a", "Class 5", "A", "m", "Maths", 1, 3, 30)), null)
    private fun mark(child: String, base: String = "", state: String = ChangeState.WAITING) = MarkChange("u", child, "m", 1, "5a", child, child, 1, "Maths", "5-A", "40", base, child, "2026-12-22T05:00:00Z", state)
    private fun homework(subject: String, date: String = "2026-12-22", base: String? = null) = DiaryChange("u", "5a", date, subject, subject, "5-A", "{}", base, subject + date, "2026-12-22T05:00:00Z")

    @Test fun `new marks and homework count, changed ones do not`() {
        val now = summary.with(listOf(mark("ali"), mark("sana", base = "30"), mark("omar", state = ChangeState.DIFFERS)), listOf(homework("m"), homework("e", base = "{}"), homework("u", date = "2026-12-21")), "2026-12-22")
        assertEquals(2, now.marks.single().left)
        assertEquals(2, now.diary.single().written)
    }

    @Test fun `with the last mark the subject leaves the list`() =
        assertEquals(emptyList<Any>(), summary.with(listOf("a", "b", "c").map { mark(it) }, emptyList(), "2026-12-22").marks)

    @Test fun `yesterday's diary is not today's`() = assertEquals(0, summary.with(emptyList(), emptyList(), "2026-12-23").diary.single().written)
}
