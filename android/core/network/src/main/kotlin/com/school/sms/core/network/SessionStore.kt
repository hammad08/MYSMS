package com.school.sms.core.network

import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.TokenPair
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import javax.inject.Inject
import javax.inject.Singleton

sealed interface SessionState {
    /** [expired]: the server ended the sign-in, the person did not. */
    data class SignedOut(val expired: Boolean = false) : SessionState
    data class SignedIn(val me: Me) : SessionState
}

@Serializable
private data class SavedSession(val access: String, val refresh: String, val me: Me) {
    val tokens get() = Tokens(access, refresh, me.id)
}

/** Who is signed in on this phone. Survives a restart, so the app also opens without internet. */
@Singleton
class SessionStore @Inject constructor(private val secrets: SecretStore) : TokenStore {
    private var saved: SavedSession? = secrets.read()?.let {
        try {
            ApiJson.decodeFromString<SavedSession>(it)
        } catch (_: IllegalArgumentException) { // written by an older version of the app: sign in again
            null
        }
    }
    private val _state = MutableStateFlow(saved?.let { SessionState.SignedIn(it.me) } ?: SessionState.SignedOut())
    val state: StateFlow<SessionState> = _state.asStateFlow()

    val me: Me? get() = (state.value as? SessionState.SignedIn)?.me
    val userId: String? get() = me?.id

    fun signIn(pair: TokenPair) = set(SavedSession(pair.accessToken, pair.refreshToken, pair.user))

    /** What the server says about this person now: an admin may have changed their classes or what they may send. */
    @Synchronized
    fun update(me: Me) {
        val now = saved ?: return
        if (now.me.id == me.id && now.me != me) set(now.copy(me = me))
    }

    /** Forgets the sign-in and returns its tokens, so that the server can be told. */
    @Synchronized
    fun signOut(): Tokens? = read().also { set(null) }

    @Synchronized
    override fun read(): Tokens? = saved?.tokens

    @Synchronized
    override fun replace(old: Tokens, new: TokenPair): Boolean {
        if (saved?.tokens != old) return false
        signIn(new)
        return true
    }

    @Synchronized
    override fun expire(old: Tokens) {
        if (saved?.tokens == old) set(null, expired = true)
    }

    @Synchronized
    private fun set(session: SavedSession?, expired: Boolean = false) {
        saved = session
        secrets.write(session?.let { ApiJson.encodeToString(SavedSession.serializer(), it) })
        _state.value = if (session == null) SessionState.SignedOut(expired) else SessionState.SignedIn(session.me)
    }
}
