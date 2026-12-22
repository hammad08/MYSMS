package com.school.sms.feature.auth

import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.SignOutCall
import com.school.sms.core.network.Tokens
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.LoginRequest
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import com.school.sms.core.ui.R as UiR

@OptIn(ExperimentalCoroutinesApi::class)
class LoginViewModelTest {
    private val api = mockk<AuthApi>()
    private val signOut = mockk<SignOutCall>(relaxed = true)
    private val session = SessionStore(object : SecretStore {
        override fun read(): String? = null
        override fun write(value: String?) = Unit
    })
    private val model by lazy { LoginViewModel(api, session, signOut).apply { setEmail(" a@b.test "); setPassword("secret") } }

    @Before fun before() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun after() = Dispatchers.resetMain()

    private fun pair(role: Role) = TokenPair("access", "refresh", TokenPairTokenType.BEARER, 3600, Me("u", "A", null, role, null, null, Language.EN, emptyList(), emptyList()))
    private fun refuse(status: Int, code: String) =
        HttpException(Response.error<Any>(status, """{"error":{"code":"$code","message":"m","details":[],"request_id":"r"}}""".toResponseBody()))

    @Test fun `signs in with the trimmed email and does not keep the password`() {
        coEvery { api.login(LoginRequest("a@b.test", "secret")) } returns pair(Role.TEACHER)
        model.signIn()
        assertEquals(Role.TEACHER, (session.state.value as SessionState.SignedIn).me.role)
        assertEquals("", model.state.value.password)
    }

    @Test fun `asks for what is missing without calling the server`() {
        model.setPassword("")
        model.signIn()
        assertEquals(R.string.auth_enter_password, model.state.value.passwordError)
        coVerify(exactly = 0) { api.login(any()) }
    }

    @Test fun `says what went wrong and keeps the form`() {
        for ((error, message) in listOf(
            refuse(401, "invalid_credentials") to R.string.auth_wrong,
            refuse(429, "rate_limited") to R.string.auth_too_many,
            refuse(500, "internal_error") to UiR.string.ui_unexpected,
            IOException() to UiR.string.ui_offline,
        )) {
            coEvery { api.login(any()) } throws error
            model.signIn()
            assertEquals(message, model.state.value.message)
            assertEquals("secret", model.state.value.password)
        }
        assertTrue(session.state.value is SessionState.SignedOut)
    }

    @Test fun `the platform owner is not let in, and the sign-in is revoked`() {
        coEvery { api.login(any()) } returns pair(Role.SUPER_ADMIN)
        model.signIn()
        assertEquals(R.string.auth_not_for_app, model.state.value.message)
        assertTrue(session.state.value is SessionState.SignedOut)
        verify { signOut.send(Tokens("access", "refresh", "u")) }
    }
}
