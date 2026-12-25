package com.school.sms.feature.attendance

import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.AttendanceEntry
import com.school.sms.core.network.api.AttendanceReportsApi
import com.school.sms.core.network.api.AttendanceSettings
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.MonthlyReport
import com.school.sms.core.network.api.MonthlyReportRow
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StudentAttendanceReport
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.R as UiR
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.IOException
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth

@OptIn(ExperimentalCoroutinesApi::class)
class ReportsTest {
    private val today = LocalDate.of(2026, 12, 22)
    private val a = SectionDayStatus("5a", "Class 5", "A", true, null)
    private val b = SectionDayStatus("5b", "Class 5", "B", false, null)
    private val attendance = mockk<AttendanceApi> { coEvery { getAttendanceStatus(any()) } answers { AttendanceDayStatus(firstArg<String?>() ?: "$today", false, listOf(a, b)) } }
    private val reports = mockk<AttendanceReportsApi> {
        coEvery { getMonthlyAttendance(any(), any()) } answers { MonthlyReport(firstArg(), secondArg(), 0, emptyList(), emptyList()) }
        coEvery { getStudentAttendance(any(), any(), any()) } answers { StudentAttendanceReport(firstArg(), secondArg<String?>() ?: "2026-04-01", thirdArg(), 0, 0, 0, 0, 0, null, emptyList()) }
    }
    private val settings = mockk<SettingsApi> { coEvery { getAttendanceSettings() } returns AttendanceSettings("08:30", listOf(0, 5)) }
    private val model by lazy { ReportsViewModel(attendance, reports, mockk<StudentsApi>(relaxed = true), settings).also { it.refresh() } }
    private val state get() = model.state.value

    @Before fun start() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        mockkObject(SchoolTime)
        every { SchoolTime.today(any()) } returns today
    }

    @After fun end() {
        unmockkObject(SchoolTime)
        Dispatchers.resetMain()
    }

    @Test fun `starts with today and never goes past it`() {
        assertEquals("$today", model.state.value.day?.date)
        assertEquals(setOf(DayOfWeek.SUNDAY, DayOfWeek.FRIDAY), state.weeklyOff)
        model.date(today.plusDays(1))
        assertEquals(today, state.date)
        model.month(YearMonth.of(2027, 1))
        assertEquals(YearMonth.of(2026, 12), state.yearMonth)
    }

    @Test fun `the month asks for a class first`() {
        model.kind(ReportKind.MONTH)
        assertTrue(state.choosing)
        model.section(b)
        assertFalse(state.choosing)
        assertEquals("5b", state.month?.sectionId)
    }

    @Test fun `a teacher with one class sees its month at once`() {
        coEvery { attendance.getAttendanceStatus(any()) } returns AttendanceDayStatus("$today", false, listOf(a))
        model.kind(ReportKind.MONTH)
        assertFalse(state.choosing)
        assertEquals("5a", state.month?.sectionId)
    }

    @Test fun `a student's month ends today and the session begins where the server says`() {
        model.pupil(Pupil("ali", "Ali"))
        coVerify { reports.getStudentAttendance("ali", "2026-12-01", "2026-12-22") }
        model.month(YearMonth.of(2026, 11))
        coVerify { reports.getStudentAttendance("ali", "2026-11-01", "2026-11-30") }
        model.wholeSession()
        coVerify { reports.getStudentAttendance("ali", null, "2026-12-22") }
        model.kind(ReportKind.STUDENT) // the way back to one month
        assertFalse(state.wholeSession)
    }

    @Test fun `a slow answer never shows under another month`() {
        model.section(a)
        val slow = CompletableDeferred<MonthlyReport>()
        coEvery { reports.getMonthlyAttendance("5a", "2026-11") } coAnswers { slow.await() }
        model.kind(ReportKind.MONTH)
        model.month(YearMonth.of(2026, 11))
        assertNull(state.month)
        model.month(YearMonth.of(2026, 10))
        slow.complete(MonthlyReport("5a", "2026-11", 0, emptyList(), emptyList()))
        assertEquals("2026-10", state.month?.month)
    }

    @Test fun `says so without internet`() {
        coEvery { attendance.getAttendanceStatus(any()) } throws IOException()
        assertEquals(UiR.string.ui_offline, state.failure)
    }

    @Test fun `a report on the screen stays when the internet goes`() {
        assertEquals("$today", model.state.value.day?.date)
        coEvery { attendance.getAttendanceStatus(any()) } throws IOException()
        model.refresh() // as after coming back from Android's save page
        assertNull(state.failure)
        assertEquals("$today", state.day?.date)
        coEvery { reports.getMonthlyAttendance(any(), any()) } throws IOException()
        model.date(today.minusDays(1)) // another day is not there yet, and it says why
        assertEquals(UiR.string.ui_offline, state.failure)
    }

    @Test fun `left open overnight, today moves on`() {
        assertEquals(today, state.date)
        every { SchoolTime.today(any()) } returns today.plusDays(1)
        model.refresh()
        assertEquals("2026-12-23", state.day?.date)
    }

    @Test fun `percentages are whole, and 100 means every day`() {
        assertEquals("67%", wholePercent("66.67"))
        assertEquals("99%", wholePercent("99.60"))
        assertEquals("100%", wholePercent("100.00"))
    }

    @Test fun `months add up as on the server`() {
        fun on(date: String, s: AttendanceStatus) = AttendanceEntry(date, "e", "ali", "Ali", 1, date, s, AttendanceSource.MANUAL, "${date}T03:00:00Z", "u", null, null, false, null, null)
        val sums = byMonth(listOf(on("2026-11-30", AttendanceStatus.LEAVE), on("2026-12-01", AttendanceStatus.PRESENT), on("2026-12-02", AttendanceStatus.LATE), on("2026-12-03", AttendanceStatus.ABSENT), on("2026-12-04", AttendanceStatus.LEAVE)))
        assertEquals(listOf(YearMonth.of(2026, 12), YearMonth.of(2026, 11)), sums.map { it.month })
        assertEquals(listOf("66.67", null), sums.map { it.percentage })
    }

    @Test fun `without internet, reports come from the months on the phone`() {
        val p = AttendanceStatus.PRESENT
        val month = MonthlyReport("5a", "2026-12", 2, listOf("2026-12-21", "2026-12-22"), listOf(
            MonthlyReportRow("ali", "Ali", 1, 1, 1, 0, 0, 0, listOf(p, AttendanceStatus.ABSENT), "50.00"),
            MonthlyReportRow("sana", "Sana", 2, 1, 0, 0, 0, 1, listOf(p, null), "100.00"),
        ))
        coEvery { reports.getMonthlyAttendance("5a", "2026-12") } returns month
        coEvery { reports.getStudentAttendance(any(), any(), any()) } throws IOException()
        assertEquals("$today", state.day?.date)
        coEvery { attendance.getAttendanceStatus("2026-12-21") } throws IOException()
        model.date(today.minusDays(1))
        assertEquals(listOf(true, false), state.day!!.sections.map { it.saved }) // 5B has no such day
        assertEquals(2, state.day!!.sections[0].counts?.present)
        assertEquals(1, dailyFromMonth(month, "2026-12-22").counts.unmarked)

        model.section(a)
        model.pupil(Pupil("ali", "Ali"))
        assertEquals("50.00", state.student?.percentage)
        assertEquals(listOf("2026-12-21", "2026-12-22"), state.student?.entries?.map { it.date })
        model.wholeSession() // the phone has two months at most
        assertEquals(UiR.string.ui_offline, state.failure)
    }
}
