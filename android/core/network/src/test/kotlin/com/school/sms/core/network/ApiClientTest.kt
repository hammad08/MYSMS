package com.school.sms.core.network

import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.LoginRequest
import com.school.sms.core.network.api.MarkEntry
import com.school.sms.core.network.api.NoticePatch
import com.school.sms.core.network.api.StudentPatch
import com.school.sms.core.network.api.SubjectsApi
import com.school.sms.core.network.api.TokenPair
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.create
import java.util.concurrent.CopyOnWriteArrayList

internal class MemoryTokens(@Volatile var tokens: Tokens? = null) : TokenStore {
    override fun read() = tokens
    override fun replace(old: Tokens, new: TokenPair): Boolean {
        if (tokens != old) return false
        tokens = new.tokens()
        return true
    }
    override fun expire(old: Tokens) { if (tokens == old) tokens = null }
}

class ApiClientTest {
    private val server = MockWebServer()
    private val store = MemoryTokens(Tokens("old", "refresh-1", "u"))
    private val seen = CopyOnWriteArrayList<RecordedRequest>()
    private var refreshAnswer = MockResponse().setBody(
        """{"access_token":"new","refresh_token":"refresh-2","token_type":"Bearer","expires_in":3600,"user":{"id":"u","name":"A","email":null,"role":"gate","school_id":"s","school_name":"S","preferred_language":"en","permissions":[],"assignments":[]}}""",
    )
    private var answer: (RecordedRequest) -> MockResponse = { r ->
        if (r.getHeader("Authorization") == "Bearer new") MockResponse().setBody("""{"data":[],"pagination":{"page":1,"page_size":50,"total":0,"total_pages":0},"added_later":1}""")
        else error(401, "unauthenticated", "Token expired")
    }

    private fun error(status: Int, code: String, message: String) =
        MockResponse().setResponseCode(status).setBody("""{"error":{"code":"$code","message":"$message","details":[{"field":"name","code":"x","message":"Too long"}],"request_id":"r"}}""")

    private val retrofit by lazy { createRetrofit(server.url("/api/v1/"), store) }
    private val subjects by lazy { retrofit.create<SubjectsApi>() }
    private fun refreshes() = seen.count { it.path == "/api/v1/auth/refresh" }

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                seen += request
                return if (request.path == "/api/v1/auth/refresh") refreshAnswer else answer(request)
            }
        }
        server.start()
    }

    @After fun stop() = server.shutdown()

    @Test fun `calls that find the token expired share one refresh and are repeated`() = runBlocking {
        val results = (1..8).map { async(kotlinx.coroutines.Dispatchers.IO) { apiCall { subjects.listSubjects() } } }.awaitAll()
        assertTrue(results.toString(), results.all { it is ApiResult.Success })
        assertEquals(1, refreshes())
        assertEquals(Tokens("new", "refresh-2", "u"), store.tokens)
    }

    @Test fun `a refusal is understood whatever it lists`() = runBlocking {
        answer = { MockResponse().setResponseCode(422).setBody("""{"error":{"code":"incomplete_results","message":"Marks are missing","details":[{"enrollment_id":"e","class_subject_id":"c"}],"request_id":"r"}}""") }
        assertEquals(ApiResult.Failure(ApiFailure.Refused(422, ErrorCode.INCOMPLETE_RESULTS, "Marks are missing")), apiCall { subjects.listSubjects() })
    }

    @Test fun `a refused refresh ends the session, an unavailable one does not`() = runBlocking {
        refreshAnswer = MockResponse().setResponseCode(502)
        assertEquals(ApiResult.Failure(ApiFailure.Offline), apiCall { subjects.listSubjects() })
        assertEquals(Tokens("old", "refresh-1", "u"), store.tokens)
        refreshAnswer = error(401, "unauthenticated", "No")
        val r = apiCall { subjects.listSubjects() } as ApiResult.Failure
        assertEquals(401, (r.error as ApiFailure.Refused).status)
        assertNull(store.tokens)
    }

    @Test fun `a request refused after the refresh is not repeated for ever`() = runBlocking {
        answer = { error(401, "unauthenticated", "No") }
        apiCall { subjects.listSubjects() }
        assertEquals(1, refreshes())
        assertEquals(3, seen.size)
    }

    @Test fun `signing in sends no old token and does not refresh`() = runBlocking {
        answer = { error(401, "invalid_credentials", "Wrong email or password") }
        val r = apiCall { retrofit.create<AuthApi>().login(LoginRequest("a@b.c", "wrong")) } as ApiResult.Failure
        assertEquals(ErrorCode.INVALID_CREDENTIALS, (r.error as ApiFailure.Refused).code)
        assertNull(seen.single().getHeader("Authorization"))
    }

    @Test fun `failures become something a screen can show`() = runBlocking {
        store.tokens = Tokens("new", "x", "u")
        answer = { error(422, "validation_failed", "Check the form") }
        val refused = (apiCall { subjects.listSubjects() } as ApiResult.Failure).error as ApiFailure.Refused
        assertEquals("Check the form", refused.message)
        assertEquals("name", refused.fields.single().field)
        answer = { MockResponse().setResponseCode(503).setBody("<html>") }
        assertEquals(ApiResult.Failure(ApiFailure.Unexpected), apiCall { subjects.listSubjects() })
        answer = { MockResponse().setBody("{}") }
        assertEquals(ApiResult.Failure(ApiFailure.Unexpected), apiCall { subjects.listSubjects() })
        answer = { MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) }
        assertEquals(ApiResult.Failure(ApiFailure.Offline), apiCall { subjects.listSubjects() })
    }

    @Test fun `optional fields are left out, cleared ones and required ones are sent as null`() {
        assertEquals("""{"name":"Ali"}""", ApiJson.encodeToString(StudentPatch.serializer(), StudentPatch(name = "Ali")))
        assertEquals("""{"roll_no":null}""", ApiJson.encodeToString(StudentPatch.serializer(), StudentPatch(rollNo = Clearable(null))))
        assertEquals("""{"roll_no":7}""", ApiJson.encodeToString(StudentPatch.serializer(), StudentPatch(rollNo = Clearable(7))))
        assertEquals("""{"translation":null}""", ApiJson.encodeToString(NoticePatch.serializer(), NoticePatch(translation = Clearable(null))))
        assertEquals("""{"enrollment_id":"e","class_subject_id":"c","obtained":null,"is_absent":false}""", ApiJson.encodeToString(MarkEntry.serializer(), MarkEntry("e", "c", null, false)))
    }
}
