package com.school.sms.feature.attendance

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.Child
import com.school.sms.core.database.ClassDay
import com.school.sms.core.database.ScanAnswer
import com.school.sms.core.database.SectionRow
import com.school.sms.core.database.WaitingEntry
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.AttendanceStatus.ABSENT
import com.school.sms.core.network.api.AttendanceStatus.LATE
import com.school.sms.core.network.api.AttendanceStatus.PRESENT
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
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
import java.nio.ByteBuffer
import java.util.Base64
import java.util.UUID

/** A child whose card was scanned is here, whatever was tapped before. */
@OptIn(ExperimentalCoroutinesApi::class)
class ScanOverMarkTest {
    private val ali = "aaaaaaaa-0000-4000-8000-000000000001"
    private val card = "SMS2." + Base64.getUrlEncoder().withoutPadding().encodeToString(
        ByteBuffer.allocate(37).put(2).also { b -> listOf(UUID(1, 1), UUID.fromString(ali)).forEach { b.putLong(it.mostSignificantBits).putLong(it.leastSignificantBits) } }.putInt(1).array(),
    ) + ".c2ln"
    private var onPhone: WaitingEntry? = null
    private val store = mockk<AttendanceStore>(relaxed = true) {
        coEvery { sections() } returns listOf(SectionRow("u", "5a", 0, "Class 5", "A"))
        coEvery { day(any(), any()) } answers { ClassDay(listOf(Child(ali, 1, "Ali", null, onPhone)), saved = false) }
        coEvery { refreshDay(any(), any()) } returns ApiFailure.Offline
    }

    @Before fun start() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun end() = Dispatchers.resetMain()

    private fun scanned(): ScanAnswer {
        onPhone = WaitingEntry("w", "u", ali, "2026-12-22", "5a", LATE, "2026-12-22T04:00:00Z", 1, "Ali", source = AttendanceSource.QR, token = card)
        return ScanAnswer.Marked("Ali", 1, LATE, "2026-12-22T04:00:00Z", onPhone = true)
    }

    private fun savedByHand(model: MarkViewModel, statuses: Collection<AttendanceStatus>) {
        model.save()
        coVerify(exactly = 1) { store.save("5a", any(), match { it.values.toList() == statuses.toList() }, any()) }
    }

    @Test fun `marked absent, not saved, then scanned`() {
        coEvery { store.scan(any(), any(), any(), any()) } answers { scanned() }
        val model = MarkViewModel(store, SavedStateHandle())
        model.mark(ali, ABSENT)
        model.card(card)
        assertEquals(LATE, model.state.value.rows.single().choice)
        savedByHand(model, emptyList())
    }

    @Test fun `saving waits for the card that is still being read`() {
        val answer = CompletableDeferred<Unit>()
        coEvery { store.scan(any(), any(), any(), any()) } coAnswers { answer.await(); scanned() }
        val model = MarkViewModel(store, SavedStateHandle())
        model.mark(ali, ABSENT)
        model.card(card)
        var done = 0
        model.save { done++ }
        model.save()
        coVerify(exactly = 0) { store.save(any(), any(), any(), any()) }
        answer.complete(Unit)
        assertEquals(1, done)
        assertFalse(model.state.value.busy)
        coVerify(exactly = 1) { store.save("5a", any(), emptyMap(), any()) }
    }

    @Test fun `leaving the class while saving waits for a card saves nothing, neither there nor in the next class`() {
        for (next in listOf("5b", "5a")) {
            val answer = CompletableDeferred<Unit>()
            coEvery { store.scan(any(), any(), any(), any()) } coAnswers { answer.await(); scanned() }
            onPhone = null
            val model = MarkViewModel(store, SavedStateHandle())
            var left = false
            model.mark(ali, ABSENT)
            model.card(card)
            model.save { left = true }
            assertTrue("Save must show that it is working", model.state.value.busy)
            model.save() // a second tap adds nothing
            model.open(SectionRow("u", next, 1, "Class 5", next), model.state.value.date)
            answer.complete(Unit)
            assertFalse(left)
            assertFalse(model.state.value.busy)
        }
        coVerify(exactly = 0) { store.save(any(), any(), any(), any()) }
    }

    @Test fun `a refused card changes nothing`() {
        coEvery { store.scan(any(), any(), any(), any()) } returns ScanAnswer.Refused("replaced")
        val model = MarkViewModel(store, SavedStateHandle())
        model.mark(ali, ABSENT)
        model.card(card)
        assertEquals(ABSENT, model.state.value.rows.single().choice)
        savedByHand(model, listOf(ABSENT))
    }

    @Test fun `a child the school has as absent keeps the mark that waits to be saved`() {
        coEvery { store.scan(any(), any(), any(), any()) } returns ScanAnswer.Already("Ali", ABSENT, "2026-12-22T04:00:00Z")
        val model = MarkViewModel(store, SavedStateHandle())
        model.mark(ali, LATE)
        model.card(card)
        assertEquals(LATE, model.state.value.rows.single().choice)
        assertEquals(PRESENT, MarkViewModel(store, SavedStateHandle()).state.value.rows.single().choice)
    }
}
