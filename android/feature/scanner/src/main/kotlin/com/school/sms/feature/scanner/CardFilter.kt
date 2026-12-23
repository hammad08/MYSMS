package com.school.sms.feature.scanner

/** The camera sees a card many times a second. It counts once, until it has been out of view for a moment. */
class CardFilter(private val awayMs: Long = 2_000) {
    private var last: String? = null
    private var seen = 0L

    fun isNew(text: String, now: Long): Boolean {
        val new = text != last || now - seen > awayMs
        last = text
        seen = now
        return new
    }
}
