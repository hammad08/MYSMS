package com.school.sms.core.ui

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Every school is in Pakistan. The phone's own time zone may be set wrong. */
object SchoolTime {
    val zone: ZoneId = ZoneId.of("Asia/Karachi")

    fun today(now: Instant = Instant.now()): LocalDate = now.atZone(zone).toLocalDate()

    /** "8:12 am", kept in this order inside Urdu text too. */
    fun clock(at: String, locale: Locale): String =
        "\u2066" + Instant.parse(at).atZone(zone).format(DateTimeFormatter.ofPattern("h:mm a", locale)).lowercase(locale) + "\u2069"

    /** "Mon 21 Dec" */
    fun shortDate(date: LocalDate, locale: Locale): String = date.format(DateTimeFormatter.ofPattern("EEE d MMM", locale))
}
