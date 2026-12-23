package com.school.sms.feature.settings

import com.school.sms.core.network.api.AdmissionNumbering
import com.school.sms.core.network.api.Session
import java.time.LocalDate

/** "2026-27", or "2027" for a session inside one year. */
internal fun sessionName(start: LocalDate, end: LocalDate): String =
    if (start.year == end.year) "${start.year}" else "${start.year}-${(end.year % 100).toString().padStart(2, '0')}"

/** The dates offered for a new session: the year after the last one, or April to March around [today]. */
internal fun nextSession(sessions: List<Session>, today: LocalDate): Pair<LocalDate, LocalDate> {
    val start = sessions.maxOfOrNull { LocalDate.parse(it.endDate) }?.plusDays(1) ?: LocalDate.of(if (today.monthValue >= 4) today.year else today.year - 1, 4, 1)
    return start to start.plusYears(1).minusDays(1)
}

/** Two sessions on one day would leave it open to which one that day belongs. [id] is the session being changed. */
internal fun overlaps(sessions: List<Session>, start: LocalDate, end: LocalDate, id: String?): Boolean =
    sessions.any { it.id != id && LocalDate.parse(it.startDate) <= end && LocalDate.parse(it.endDate) >= start }

/** The letter after the last one: A, B, then C. Empty when the sections have other names. */
internal fun nextSection(names: List<String>): String {
    if (names.isEmpty()) return "A"
    val last = names.map { it.trim().uppercase() }.filter { it.length == 1 && it[0] in 'A'..'Y' }.maxOrNull() ?: return ""
    return (last[0] + 1).toString()
}

internal val PREFIX = Regex("[A-Za-z0-9/_-]{0,10}")

/** The number after [next] was made with [saved], written the way [draft] would. */
internal fun admissionNumber(draft: AdmissionNumbering, saved: AdmissionNumbering, next: String, year: Int): String {
    // With or without the year the server counts apart, so the count there is not known here.
    val count = if (draft.includeYear == saved.includeYear) next.takeLastWhile { it.isDigit() }.toLongOrNull() ?: 1 else 1
    return listOfNotNull(draft.prefix?.trim()?.ifEmpty { null }, year.toString().takeIf { draft.includeYear }, count.toString().padStart(draft.digits, '0')).joinToString("-")
}
