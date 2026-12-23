package com.school.sms.feature.diary

import com.school.sms.core.network.Clearable
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiaryLineWrite
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.StudentSummary
import java.time.DayOfWeek
import java.time.LocalDate

/** What is being written for one subject. [from] is the saved line it began with, null for a new one. */
data class Draft(val subjectId: String, val subject: String, val homework: String = "", val note: String = "", val deadline: LocalDate? = null, val from: DiaryLine? = null) {
    val changed get() = homework.trim() != from?.homework.orEmpty() || note.trim() != from?.notes.orEmpty() || deadline?.toString() != from?.deadline

    fun line() = DiaryLineWrite(subjectId, homework.trim(), note.trim().ifEmpty { null }?.let(::Clearable), deadline?.let { Clearable("$it") })
}

internal fun DiaryLine.draft() = Draft(subjectId, subjectName.orEmpty(), homework, notes.orEmpty(), deadline?.let(LocalDate::parse), this)
internal fun DiaryLine.write() = DiaryLineWrite(subjectId, homework, notes?.let(::Clearable), deadline?.let(::Clearable))

/** The subjects this person may write in a section; null means all of them. */
internal fun Me.subjectsIn(sectionId: String): Set<String>? {
    if (role == Role.ADMIN) return null
    val mine = assignments.filter { it.sectionId == sectionId }.map { it.subjectId }
    return if (null in mine) null else mine.filterNotNull().toSet()
}

/** An admin always may; a teacher when an admin allowed it, and then only to their own classes. */
internal val Me.maySendDiary get() = role == Role.ADMIN || "diary.send_scoped" in permissions

internal val StudentSummary.reachable get() = whatsappNumberMasked.isNotBlank() && whatsappOptIn

/** The server counts from Sunday, 0. */
internal fun daysOff(weeklyOff: List<Int>): Set<DayOfWeek> = weeklyOff.map { DayOfWeek.of(if (it == 0) 7 else it) }.toSet().let { if (it.size == 7) emptySet() else it }

private fun schoolDays(from: LocalDate, step: Long, off: Set<DayOfWeek>) = generateSequence(from) { it.plusDays(step) }.filter { it.dayOfWeek !in off }

/** The next [count] school days after [date], for handing in. */
internal fun nextSchoolDays(date: LocalDate, off: Set<DayOfWeek>, count: Int) = schoolDays(date.plusDays(1), 1, off).take(count).toList()

/**
 * The days on the strip: up to and including the next school day, or around [chosen] when that lies elsewhere. The chosen day is always there,
 * also when it is a weekly holiday.
 */
internal fun strip(chosen: LocalDate, today: LocalDate, off: Set<DayOfWeek>, session: ClosedRange<LocalDate>, count: Int = 6): List<LocalDate> {
    fun upTo(day: LocalDate): List<LocalDate> {
        val last = nextSchoolDays(day, off, 1).single()
        return schoolDays(last, -1, off).take(count).toList().reversed()
    }
    val usual = upTo(today)
    val days = if (chosen in usual.first()..usual.last()) usual else upTo(chosen)
    return (if (chosen in days) days else (days + chosen).sorted().drop(1)).filter { it in session }
}
