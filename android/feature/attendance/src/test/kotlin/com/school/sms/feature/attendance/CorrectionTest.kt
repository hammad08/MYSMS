package com.school.sms.feature.attendance

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.Child
import com.school.sms.core.database.ClassDay
import com.school.sms.core.database.Correction
import com.school.sms.core.database.KnownEntry
import com.school.sms.core.database.SectionRow
import com.school.sms.core.database.UploadOutcome
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.api.AttendanceStatus.LATE
import com.school.sms.core.network.api.AttendanceStatus.PRESENT
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Attendance that the school has already, changed without internet. */
@OptIn(ExperimentalCoroutinesApi::class)
class CorrectionTest {
    private val corrections = MutableStateFlow(emptyList<Correction>())
    private val known = KnownEntry("u", "ali", "2026-12-22", "5a", "e1", PRESENT, "2026-12-22T03:00:00Z")
    private fun correction(problem: String? = null) = Correction("u", known.entryId, "ali", "5a", "2026-12-22", 1, "Ali", LATE, PRESENT, "Came at 9", "2026-12-22T05:00:00Z", problem = problem)
    private val store = mockk<AttendanceStore>(relaxed = true) {
        coEvery { sections() } returns listOf(SectionRow("u", "5a", 0, "Class 5", "A"))
        coEvery { day(any(), any()) } answers { ClassDay(listOf(this@CorrectionTest.corrections.value.firstOrNull { it.problem == null }.let { Child("ali", 1, "Ali", known.copy(status = it?.status ?: PRESENT), null, correction = it) }), saved = true) }
        coEvery { refreshDay(any(), any()) } returns ApiFailure.Offline
        every { corrections } returns this@CorrectionTest.corrections
        coEvery { change(any(), any(), any(), any()) } answers { this@CorrectionTest.corrections.value = listOf(correction()) }
    }

    @Before fun start() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun end() = Dispatchers.resetMain()

    private fun corrected(): MarkViewModel = MarkViewModel(store, SavedStateHandle()).also {
        it.mark("ali", LATE)
        it.save("Came at 9")
    }

    @Test fun `a correction without internet is kept and shown as on this phone`() {
        val model = corrected()
        coVerify(exactly = 1) { store.change(any(), LATE, "Came at 9", any()) }
        assertNull(model.state.value.message)
        assertEquals(LATE, model.state.value.rows.single().choice)
        assertTrue(model.state.value.save is SaveState.OnPhone)
    }

    @Test fun `a correction that the school refuses is said`() {
        coEvery { store.upload() } answers { corrections.value = listOf(correction("changed")); UploadOutcome.DONE }
        assertEquals(R.string.att_change_refused, corrected().state.value.message)
    }
}
