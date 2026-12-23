package com.school.sms.feature.attendance

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.Child
import com.school.sms.core.database.ClassDay
import com.school.sms.core.database.SectionRow
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.SchoolTime
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.LocalDate

@OptIn(ExperimentalCoroutinesApi::class)
class OvernightTest {
    private val monday = LocalDate.of(2026, 12, 21)
    private val tuesday = monday.plusDays(1)
    private val store = mockk<AttendanceStore>(relaxed = true) {
        coEvery { sections() } returns listOf(SectionRow("u", "5a", 0, "Class 5", "A"))
        coEvery { day(any(), any()) } returns ClassDay(listOf(Child("ali", 1, "Ali", null, null)), saved = false)
        coEvery { refreshDay(any(), any()) } returns ApiFailure.Offline
    }

    @Before fun start() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        mockkObject(SchoolTime)
        every { SchoolTime.today(any()) } returns monday
    }

    @After fun end() {
        unmockkObject(SchoolTime)
        Dispatchers.resetMain()
    }

    @Test fun `a class left open overnight moves on to the new day`() {
        val model = MarkViewModel(store, SavedStateHandle())
        model.resumed()
        assertEquals(monday, model.state.value.date)
        every { SchoolTime.today(any()) } returns tuesday
        model.resumed()
        assertEquals(tuesday, model.state.value.date)
        assertTrue(model.state.value.canScan)
    }

    @Test fun `marks that were not saved stay with their day, and the screen says so`() {
        val model = MarkViewModel(store, SavedStateHandle())
        model.mark("ali", AttendanceStatus.ABSENT)
        every { SchoolTime.today(any()) } returns tuesday
        model.resumed()
        val s = model.state.value
        assertEquals(monday to AttendanceStatus.ABSENT, s.date to s.rows.single().choice)
        assertTrue(s.dayPassed)
        assertFalse(s.canScan)
    }

    @Test fun `an older day that was chosen on purpose stays`() {
        val model = MarkViewModel(store, SavedStateHandle())
        model.open(model.state.value.section!!, monday.minusDays(3))
        every { SchoolTime.today(any()) } returns tuesday
        model.resumed()
        assertEquals(monday.minusDays(3), model.state.value.date)
        assertFalse(model.state.value.dayPassed)
    }

    @Test fun `closed by Android overnight, the class opens on the new day`() {
        val saved = SavedStateHandle()
        MarkViewModel(store, saved)
        every { SchoolTime.today(any()) } returns tuesday
        val model = MarkViewModel(store, saved)
        model.resumed()
        assertEquals(tuesday, model.state.value.date)
        assertTrue(model.state.value.canScan)
    }

    @Test fun `closed by Android overnight with marks that were not saved, they stay with their day`() {
        val saved = SavedStateHandle()
        MarkViewModel(store, saved).mark("ali", AttendanceStatus.ABSENT)
        every { SchoolTime.today(any()) } returns tuesday
        val model = MarkViewModel(store, saved)
        model.resumed()
        val s = model.state.value
        assertEquals(monday to AttendanceStatus.ABSENT, s.date to s.rows.single().choice)
        assertTrue(s.dayPassed)
        assertFalse(s.canScan)
    }

    @Test fun `closed by Android overnight, an older day that was chosen on purpose stays`() {
        val saved = SavedStateHandle()
        MarkViewModel(store, saved).run { open(state.value.section!!, monday.minusDays(3)) }
        every { SchoolTime.today(any()) } returns tuesday
        val model = MarkViewModel(store, saved)
        assertEquals(monday.minusDays(3), model.state.value.date)
        assertFalse(model.state.value.dayPassed)
    }
}
