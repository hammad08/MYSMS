package com.school.sms

import androidx.lifecycle.ViewModel
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.SignOutCall
import com.school.sms.core.network.api.Role
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

@HiltViewModel
class SessionViewModel @Inject constructor(private val session: SessionStore, private val signOutCall: SignOutCall) : ViewModel() {
    val state: StateFlow<SessionState> = session.state

    fun signOut() {
        val role = (session.state.value as? SessionState.SignedIn)?.me?.role
        val tokens = session.signOut() ?: return
        if (role != Role.GATE) signOutCall.send(tokens) // the server lets a gate phone do nothing but scan
    }
}
