package com.school.sms.core.network

import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.api.SubjectsApi
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

class SavedAnswersTest {
    private val server = MockWebServer()
    private val kept = mutableMapOf<Pair<String, String>, SavedAnswer>()
    private val answers = object : AnswerStore {
        override fun read(user: String, question: String) = kept[user to question]
        override fun write(user: String, question: String, answer: SavedAnswer) { kept[user to question] = answer }
        override fun delete(user: String, question: String) { kept.remove(user to question) }
    }
    private val tokens = MemoryTokens(Tokens("a", "r", "nadia"))
    private var clock = Instant.parse("2026-12-25T05:00:00Z")
    private val connection = Connection(object : LastAnswer {
        override fun read(): Instant? = null
        override fun write(at: Instant) = Unit
    }) { clock }
    private fun api(fallback: Boolean) = createRetrofit(server.url("/api/v1/"), tokens, SavedAnswersInterceptor(answers, tokens, connection, fallback))
    private val screens by lazy { api(true).api<SubjectsApi>() }
    private val uploads by lazy { api(false).api<SubjectsApi>() }

    private fun list(vararg names: String) = MockResponse().setHeader("Content-Type", "application/json; charset=utf-8").setHeader("ETag", "W/\"${names.joinToString()}\"")
        .setBody("""{"data":[${names.joinToString { """{"id":"$it","name":"$it","display_order":1}""" }}],"pagination":{"page":1,"page_size":50,"total":1,"total_pages":1}}""")
    private suspend fun SubjectsApi.names() = apiCall { listSubjects() }.let { r -> (r as? ApiResult.Success)?.value?.data?.map { it.name } }
    private fun gone() = MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)

    @Before fun start() = server.start()
    @After fun stop() = server.shutdown()

    @Test fun `what was seen before is shown when the server cannot be reached, and it is said so`() = runBlocking {
        server.enqueue(list("Maths"))
        assertEquals(listOf("Maths"), screens.names())
        assertNull(connection.showing.value)
        server.enqueue(MockResponse().setResponseCode(503))
        assertEquals(listOf("Maths"), screens.names())
        assertEquals(clock, connection.showing.value)
        server.enqueue(list("Maths", "Urdu"))
        assertEquals(listOf("Maths", "Urdu"), screens.names())
        assertNull(connection.showing.value)
    }

    @Test fun `after a failure the phone does not make people wait for the next one`() = runBlocking {
        server.enqueue(list("Maths"))
        screens.names()
        repeat(4) { server.enqueue(gone()) } // the client tries a broken connection again by itself
        assertEquals(listOf("Maths"), screens.names())
        val asked = server.requestCount
        assertEquals(listOf("Maths"), screens.names())
        assertEquals(asked, server.requestCount)
        clock = clock.plusSeconds(11)
        screens.names()
        assertTrue(server.requestCount > asked)
    }

    @Test fun `the sign-in page of a Wi-Fi does not replace what is saved`() = runBlocking {
        server.enqueue(list("Maths"))
        screens.names()
        server.enqueue(MockResponse().setHeader("Content-Type", "text/html").setBody("<html>Sign in</html>"))
        assertEquals(listOf("Maths"), screens.names())
        assertEquals(clock, connection.showing.value)
    }

    @Test fun `an unchanged answer is not sent twice`() = runBlocking {
        server.enqueue(list("Maths"))
        screens.names()
        server.takeRequest()
        clock = clock.plusSeconds(60)
        server.enqueue(MockResponse().setResponseCode(304))
        assertEquals(listOf("Maths"), screens.names())
        assertEquals("W/\"Maths\"", server.takeRequest().getHeader("If-None-Match"))
        assertEquals(clock, kept.values.single().at)
    }

    @Test fun `a screen can have what is on the phone at once, without a question to the server`() = runBlocking {
        suspend fun saved(api: SubjectsApi) = fromPhone { api.listSubjects().data.map { it.name } }
        assertNull(saved(screens))
        server.enqueue(list("Maths"))
        screens.names()
        assertEquals(listOf("Maths"), saved(screens))
        assertNull(saved(uploads))
        assertNull(fromPhone { api(true).api<StudentsApi>().getStudent("s1") }) // never kept
        assertEquals(1, server.requestCount)
        assertNull(connection.showing.value) // the server was not found to be away
        server.enqueue(list("Maths", "Urdu"))
        assertEquals(listOf("Maths", "Urdu"), screens.names())
        assertEquals(2, server.requestCount)
    }

    @Test fun `an upload never works with what the phone remembers, but refreshes it`() = runBlocking {
        server.enqueue(list("Maths"))
        screens.names()
        server.enqueue(MockResponse().setResponseCode(503))
        assertNull(uploads.names())
        server.enqueue(list("Urdu"))
        assertEquals(listOf("Urdu"), uploads.names())
        server.enqueue(MockResponse().setResponseCode(503))
        assertEquals(listOf("Urdu"), screens.names())
    }

    @Test fun `nobody sees what somebody else was shown, and a class taken away is forgotten`() = runBlocking {
        server.enqueue(list("Maths"))
        screens.names()
        tokens.tokens = Tokens("b", "r", "omar")
        server.enqueue(MockResponse().setResponseCode(503))
        assertNull(screens.names())
        tokens.tokens = Tokens("a", "r", "nadia")
        server.enqueue(MockResponse().setResponseCode(403))
        assertNull(screens.names())
        assertEquals(0, kept.size)
    }

    @Test fun `a whole student record is never kept`() = runBlocking {
        server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("{}"))
        apiCall { api(true).api<StudentsApi>().getStudent("s1") }
        server.enqueue(list())
        apiCall { api(true).api<StudentsApi>().listStudents(q = "Ali") }
        assertEquals(0, kept.size)
        assertNotNull(connection.lastAnswer.value)
    }
}
