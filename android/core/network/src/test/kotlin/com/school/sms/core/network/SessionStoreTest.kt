package com.school.sms.core.network

import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionStoreTest {
    private val secrets = object : SecretStore {
        var value: String? = null
        override fun read() = value
        override fun write(value: String?) { this.value = value }
    }
    private fun pair(n: Int, name: String = "Nadia") =
        TokenPair("access-$n", "refresh-$n", TokenPairTokenType.BEARER, 3600, Me("u", name, null, Role.TEACHER, "s", "School", Language.EN, emptyList(), emptyList()))

    @Test fun `the sign-in survives a restart and ends with sign-out`() {
        SessionStore(secrets).signIn(pair(1))
        val again = SessionStore(secrets)
        assertEquals("Nadia", (again.state.value as SessionState.SignedIn).me.name)
        assertEquals(Tokens("access-1", "refresh-1", "u"), again.signOut())
        assertEquals(SessionState.SignedOut(expired = false), again.state.value)
        assertNull(secrets.value)
    }

    @Test fun `a late refresh does not bring back a person who signed out or replace the next one`() {
        val store = SessionStore(secrets)
        store.signIn(pair(1))
        val old = store.signOut()!!
        assertFalse(store.replace(old, pair(2)))
        assertNull(store.read())
        store.signIn(pair(3, "Omar"))
        assertFalse(store.replace(old, pair(2)))
        store.expire(old)
        assertEquals("Omar", (store.state.value as SessionState.SignedIn).me.name)
    }

    @Test fun `a refresh also updates what the person may do, and a refused one signs out`() {
        val store = SessionStore(secrets)
        store.signIn(pair(1))
        assertTrue(store.replace(store.read()!!, pair(2, "Nadia H")))
        assertEquals("Nadia H", (store.state.value as SessionState.SignedIn).me.name)
        store.expire(store.read()!!)
        assertEquals(SessionState.SignedOut(expired = true), store.state.value)
    }

    @Test fun `what an admin changed for this person is kept, but never for another one`() {
        val store = SessionStore(secrets)
        store.signIn(pair(1))
        val now = pair(1).user.copy(permissions = listOf("results.send_scoped"))
        store.update(now)
        assertEquals(now, (SessionStore(secrets).state.value as SessionState.SignedIn).me)
        assertEquals(Tokens("access-1", "refresh-1", "u"), store.read())
        store.update(now.copy(id = "other"))
        assertEquals("u", store.userId)
        store.signOut()
        store.update(now)
        assertEquals(SessionState.SignedOut(), store.state.value)
    }

    @Test fun `saved text of another version means signing in again`() {
        secrets.value = """{"token":"x"}"""
        assertEquals(SessionState.SignedOut(), SessionStore(secrets).state.value)
    }
}
