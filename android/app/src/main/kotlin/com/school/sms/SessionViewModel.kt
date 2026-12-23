package com.school.sms

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.SignOutCall
import com.school.sms.core.network.api.Role
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class SessionViewModel @Inject constructor(private val session: SessionStore, private val signOutCall: SignOutCall, private val attendance: AttendanceStore) : ViewModel() {
    val state: StateFlow<SessionState> = session.state

    /** Attendance on this phone that the school does not have yet. */
    val waiting: StateFlow<Int> = attendance.waiting.map { rows -> rows.count { it.problem == null } }.stateIn(viewModelScope, SharingStarted.Eagerly, 0)

    init {
        viewModelScope.launch { session.state.filterIsInstance<SessionState.SignedIn>().distinctUntilChangedBy { it.me.id }.collect { attendance.resume() } }
    }

    fun signOut() {
        val me = (session.state.value as? SessionState.SignedIn)?.me ?: return
        val tokens = session.signOut() ?: return
        if (me.role != Role.GATE) signOutCall.send(tokens) // the server lets a gate phone do nothing but scan
        viewModelScope.launch { attendance.forgetLists(me.id) }
    }
}
