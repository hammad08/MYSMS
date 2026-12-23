package com.school.sms.feature.attendance

import com.school.sms.core.database.Child
import com.school.sms.core.database.ClassDay
import com.school.sms.core.database.KnownEntry
import com.school.sms.core.database.WaitingEntry
import com.school.sms.core.database.WithoutEntry
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.network.api.AttendanceStatus.ABSENT
import com.school.sms.core.network.api.AttendanceStatus.LATE
import com.school.sms.core.network.api.AttendanceStatus.PRESENT
import org.junit.Assert.assertEquals
import org.junit.Test

class MarkRulesTest {
    private fun child(id: String, known: AttendanceStatus? = null, waiting: AttendanceStatus? = null, problem: String? = null) = Child(
        id, 1, id,
        known?.let { KnownEntry("u", id, "d", "s", "e", it, "2026-12-22T03:01:00Z") },
        waiting?.let { WaitingEntry("w$id", "u", id, "d", "s", it, "2026-12-22T03:12:00Z", 1, id, problem) },
    )
    private fun rows(day: ClassDay) = day.children.map { MarkRow(it, proposed(it, day)) }

    @Test fun `everyone is present until marked, but after scanning the ones without a scan are absent`() {
        assertEquals(listOf(PRESENT, PRESENT), rows(ClassDay(listOf(child("a"), child("b")), saved = false)).map { it.choice })
        assertEquals(listOf(LATE, ABSENT), rows(ClassDay(listOf(child("a", known = LATE), child("b")), saved = false)).map { it.choice })
        // Joined after the day was saved: not absent.
        assertEquals(listOf(LATE, PRESENT), rows(ClassDay(listOf(child("a", known = LATE), child("b")), saved = true)).map { it.choice })
    }

    @Test fun `scans alone are not saved attendance`() {
        val day = ClassDay(listOf(child("a", known = PRESENT)), saved = false)
        assertEquals(SaveState.NotSaved, saveState(rows(day), day))
        val saved = day.copy(saved = true)
        assertEquals(SaveState.OnServer("2026-12-22T03:01:00Z"), saveState(rows(saved), saved))
    }

    @Test fun `after a correction the time is that of the correction`() {
        val a = child("a", known = ABSENT)
        val day = ClassDay(listOf(a.copy(known = a.known!!.copy(changedAt = "2026-12-22T04:00:00Z")), child("b", known = PRESENT)), saved = true)
        assertEquals(SaveState.OnServer("2026-12-22T04:00:00Z"), saveState(rows(day), day))
    }

    @Test fun `saved on the phone until all is uploaded, and not saved after a change or a refusal`() {
        val day = ClassDay(listOf(child("a", waiting = ABSENT), child("b", known = PRESENT)), saved = false)
        assertEquals(SaveState.OnPhone("2026-12-22T03:12:00Z"), saveState(rows(day), day))
        assertEquals(SaveState.NotSaved, saveState(rows(day).map { it.copy(choice = LATE) }, day))
        val refused = ClassDay(listOf(child("a", waiting = ABSENT, problem = "weekly_off")), saved = true)
        assertEquals(SaveState.NotSaved, saveState(rows(refused), refused))
    }

    @Test fun `cards scanned without internet - the others are absent, and nothing is saved until staff save`() {
        val card = child("a", waiting = PRESENT).let { it.copy(waiting = it.waiting!!.copy(source = AttendanceSource.QR, token = "t")) }
        val day = ClassDay(listOf(card, child("b")), saved = false)
        assertEquals(listOf(PRESENT, ABSENT), rows(day).map { it.choice })
        assertEquals(ABSENT, proposed(child("a"), ClassDay(listOf(child("a")), saved = false), scanned = true)) // nobody came
        val all = ClassDay(listOf(card), saved = false)
        assertEquals(SaveState.NotSaved, saveState(rows(all), all))
        assertEquals(SaveState.OnPhone("2026-12-22T03:20:00Z"), saveState(rows(all), all.copy(saving = "2026-12-22T03:20:00Z")))
    }

    @Test fun `on a saved day the server says who is missing, and a child who joined later is not`() {
        fun without(id: String, proposed: AttendanceStatus?) = child(id).copy(without = WithoutEntry("u", id, "d", "s", proposed))
        val day = ClassDay(listOf(child("a", known = PRESENT), without("b", ABSENT)), saved = true)
        assertEquals(ABSENT, proposed(day.children[1], day))
        assertEquals(SaveState.NotSaved, saveState(rows(day), day))
        val later = ClassDay(listOf(child("a", known = PRESENT), without("c", null)), saved = true)
        val rows = later.children.map { MarkRow(it, proposed(it, later), joinedLater = joinedLater(it, later)) }
        assertEquals(listOf(false, true), rows.map { it.joinedLater })
        assertEquals(SaveState.OnServer("2026-12-22T03:01:00Z"), saveState(rows, later))
    }
}
