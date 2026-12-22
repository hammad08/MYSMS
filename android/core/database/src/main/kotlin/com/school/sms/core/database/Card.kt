package com.school.sms.core.database

import java.nio.ByteBuffer
import java.util.Base64
import java.util.UUID

/**
 * What a student's QR code says (backend/src/qr/README.md). Reading it proves nothing: only the server checks the signature and
 * whether the card was replaced, when the scan arrives there.
 */
data class Card(val schoolId: String, val studentId: String) {
    companion object {
        fun read(text: String): Card? {
            val parts = text.split(".")
            if (parts.size != 3 || parts[0] != "SMS2") return null
            val bytes = try {
                Base64.getUrlDecoder().decode(parts[1])
            } catch (_: IllegalArgumentException) {
                return null
            }
            if (bytes.size != 37 || bytes[0] != 2.toByte()) return null
            val b = ByteBuffer.wrap(bytes, 1, 32)
            return Card(UUID(b.long, b.long).toString(), UUID(b.long, b.long).toString())
        }
    }
}
