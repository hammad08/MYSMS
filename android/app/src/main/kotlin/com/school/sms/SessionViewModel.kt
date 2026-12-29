package com.school.sms

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.Uploads
import com.school.sms.core.network.Connection
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.SignOutCall
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.apiCall
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import javax.inject.Inject

/** So long the app works without any internet. After that a phone that was lost, or a teacher who left, no longer opens the school's names. */
internal val LONGEST_OFFLINE: Duration = Duration.ofDays(30)

internal fun isLocked(lastAnswer: Instant?, now: Instant) = lastAnswer != null && Duration.between(lastAnswer, now) > LONGEST_OFFLINE

private const val SOON_MS = 30_000L
private const val LATE_MS = 300_000L

@HiltViewModel
class SessionViewModel @Inject constructor(private val session: SessionStore, private val signOutCall: SignOutCall, private val uploads: Uploads, private val connection: Connection, private val auth: AuthApi) : ViewModel() {
    val state: StateFlow<SessionState> = session.state

    /** What is on this phone and not at the school yet. */
    val waiting: StateFlow<Int> = uploads.pending.map { it.waiting + it.problems }.stateIn(viewModelScope, SharingStarted.Eagerly, 0)

    /** While screens show what the phone saved: since when. */
    val savedAt: StateFlow<Instant?> = connection.showing

    private val _locked = MutableStateFlow(false)
    val locked: StateFlow<Boolean> = _locked.asStateFlow()
    private val _trying = MutableStateFlow(false)
    val trying: StateFlow<Boolean> = _trying.asStateFlow()

    init {
        viewModelScope.launch {
            // Signing in again after the sign-in ended counts too: the upload in the background has stopped then.
            session.state.map { (it as? SessionState.SignedIn)?.me?.id }.distinctUntilChanged().collect { if (it == null) uploads.forget() else uploads.resume() }
        }
        viewModelScope.launch { connection.lastAnswer.collect { check() } }
    }

    /** Whenever the app comes back: days may have passed. */
    fun check() { _locked.value = isLocked(connection.lastAnswer.value, connection.now()) }

    /**
     * While the app is open, uploads that failed are tried again from here too. Android starts its own job only on a network that it has
     * found to reach the internet, and waits longer after each failure.
     */
    suspend fun keepUploading() {
        var before = 0
        var pause = SOON_MS
        while (true) {
            val waiting = uploads.pending.first { it.waiting > 0 }.waiting
            if (waiting != before) pause = SOON_MS
            before = waiting
            delay(pause)
            pause = (pause * 2).coerceAtMost(LATE_MS)
            // Not cut off when the app is closed meanwhile.
            if (state.value is SessionState.SignedIn) viewModelScope.async { uploads.upload() }.await()
        }
    }

    fun unlock() {
        if (_trying.value) return
        _trying.value = true
        viewModelScope.launch {
            connection.tryAgain()
            apiCall { auth.getMe() } // any answer will do
            _trying.value = false
        }
    }

    fun signOut() {
        val me = (session.state.value as? SessionState.SignedIn)?.me ?: return
        val tokens = session.signOut() ?: return
        if (me.role != Role.GATE) signOutCall.send(tokens) // the server lets a gate phone do nothing but scan
    }
}
