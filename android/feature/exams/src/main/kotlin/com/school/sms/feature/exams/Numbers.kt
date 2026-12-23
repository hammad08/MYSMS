package com.school.sms.feature.exams

import com.school.sms.core.network.api.GradeBand
import java.math.BigDecimal
import java.math.RoundingMode

internal val HUNDRED = BigDecimal(100)

/** "50.00" as people write it: "50"; "42.50" becomes "42.5". */
fun plain(n: String): String = n.toBigDecimalOrNull()?.let(::plain) ?: n
fun plain(n: BigDecimal): String = if (n.signum() == 0) "0" else n.stripTrailingZeros().toPlainString()

/** Whole percent, never rounded up: 79.6 is not yet the 80 that a better grade needs. */
fun percent(mark: BigDecimal, max: BigDecimal): Int = (mark * HUNDRED).divide(max, 0, RoundingMode.DOWN).toInt()

/** Compared exactly, as the server does. */
fun passes(mark: BigDecimal, max: BigDecimal, passMark: Int): Boolean = mark * HUNDRED >= max * BigDecimal(passMark)

/** What may be typed into a box for a number: up to [digits] digits and two decimals. Null when [text] is something else. */
fun typedNumber(text: String, digits: Int): String? = text.replace(',', '.').takeIf { Regex("\\d{0,$digits}(\\.\\d{0,2})?").matches(it) }

/** Better grades first, each one ending just below the next: there can be no gap and no overlap. Null when a limit is missing or not below the one above it. */
fun bandsFrom(grades: List<GradeBand>, limits: List<String>, passMark: Int): List<GradeBand>? {
    val from = limits.map { it.toBigDecimalOrNull() ?: return null }
    if (from.first() > HUNDRED || from.last().signum() != 0 || from.zipWithNext().any { (a, b) -> a <= b }) return null
    return grades.mapIndexed { i, g ->
        val to = if (i == 0) HUNDRED else from[i - 1] - BigDecimal("0.01")
        GradeBand(g.grade, from[i].setScale(2).toPlainString(), to.setScale(2).toPlainString(), from[i] < BigDecimal(passMark))
    }
}
