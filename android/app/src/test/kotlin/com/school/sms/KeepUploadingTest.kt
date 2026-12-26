package com.school.sms

import com.school.sms.core.database.Pending
import com.school.sms.core.database.UploadOutcome
import com.school.sms.core.database.Uploads
import com.school.sms.core.network.Connection
import com.school.sms.core.network.LastAnswer
import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/** On a network that Android does not trust, its own upload job never starts: the open app tries by itself, ever less often. */
@OptIn(ExperimentalCoroutinesApi::class)
class KeepUploadingTest {
    private val main = StandardTestDispatcher()
    @After fun close() = Dispatchers.resetMain()

    @Test fun `the open app tries again until everything has arrived`() = runTest(main) {
        Dispatchers.setMain(main)
        val pending = MutableStateFlow(Pending())
        val tries = mutableListOf<Long>()
        val uploads = mockk<Uploads>(relaxed = true) {
            every { this@mockk.pending } returns pending
            coEvery { upload(any()) } coAnswers { tries += currentTime / 1000; if (tries.size == 6) pending.value = Pending(); if (tries.size < 6) UploadOutcome.OFFLINE else UploadOutcome.DONE }
        }
        val session = SessionStore(object : SecretStore {
            override fun read(): String? = null
            override fun write(value: String?) = Unit
        }).also { it.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, Me("u", "u", null, Role.ADMIN, "s", "S", Language.EN, emptyList(), emptyList()))) }
        val connection = Connection(object : LastAnswer {
            override fun read(): Instant? = null
            override fun write(at: Instant) = Unit
        })
        val app = SessionViewModel(session, mockk(), uploads, connection, mockk())
        val open = launch { app.keepUploading() }

        advanceTimeBy(600_000)
        assertEquals(emptyList<Long>(), tries) // nothing waits, nothing is asked
        pending.value = Pending(waiting = 3)
        advanceTimeBy(3_600_000)
        assertEquals(listOf(30L, 90, 210, 450, 750, 1050), tries.map { it - 600 })
        pending.value = Pending(waiting = 1)
        advanceTimeBy(31_000)
        assertEquals(7, tries.size)
        open.cancel()
    }
}
