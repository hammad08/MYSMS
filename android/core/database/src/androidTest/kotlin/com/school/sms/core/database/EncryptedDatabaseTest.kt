package com.school.sms.core.database

import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import com.school.sms.core.network.api.AttendanceStatus
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** What a computer cannot test: the encrypted file and the keystore of a real Android. */
class EncryptedDatabaseTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val waiting = WaitingEntry("w", "u", "s", "2026-12-24", "5a", AttendanceStatus.LATE, "2026-12-24T04:00:00Z", 4, "Zainab Secretname")

    @Before @After fun clean() = listOf("school.db", "school-safe.db").forEach { context.deleteDatabase(it) }

    @Test fun attendanceOfAnOlderVersionMovesAndNobodyCanReadIt() = runBlocking {
        val old = Room.databaseBuilder(context, SchoolDatabase::class.java, "school.db").build()
        old.attendance().take(listOf(waiting), emptyList())
        old.close()

        val moved = openSchoolDatabase(context)
        assertEquals(listOf(waiting), moved.attendance().everyWaiting())
        assertFalse(context.getDatabasePath("school.db").exists())
        moved.close()

        val files = context.getDatabasePath("school-safe.db").parentFile!!.listFiles { f -> f.name.startsWith("school-safe.db") }!!
        assertTrue(files.isNotEmpty())
        for (f in files) f.readBytes().toString(Charsets.ISO_8859_1).let { text ->
            assertFalse(f.name, "SQLite format 3" in text)
            assertFalse(f.name, "Secretname" in text)
        }

        // Started again: the key comes back out of the keystore.
        val again = openSchoolDatabase(context)
        assertEquals(listOf(waiting), again.attendance().everyWaiting())
        again.close()
    }
}
