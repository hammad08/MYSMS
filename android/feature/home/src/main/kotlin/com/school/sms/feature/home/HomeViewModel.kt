package com.school.sms.feature.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed interface TodayState {
    data object Loading : TodayState
    data class Failed(val offline: Boolean) : TodayState
    data class Loaded(val status: AttendanceDayStatus) : TodayState
}

/** What the strip under the header is about: entries on this phone, and entries that staff have to look at. */
data class PhoneState(val waiting: Int = 0, val toCheck: Int = 0)

@HiltViewModel
class HomeViewModel @Inject constructor(private val store: AttendanceStore, private val auth: AuthApi, private val session: SessionStore) : ViewModel() {
    private val _today = MutableStateFlow<TodayState>(TodayState.Loading)
    val today: StateFlow<TodayState> = _today.asStateFlow()
    private val twice = MutableStateFlow(0)
    val phone: StateFlow<PhoneState> = combine(store.waiting, twice) { rows, twice ->
        val refused = rows.count { it.problem != null }
        PhoneState(waiting = rows.size - refused, toCheck = refused + twice)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), PhoneState())
    private var job: Job? = null

    /** Called whenever the screen comes back. What is shown stays until there is an answer. [quietly]: also a failure stays until then. */
    fun refresh(quietly: Boolean = false) {
        if (quietly && job?.isActive == true) return
        job?.cancel()
        if (!quietly && _today.value is TodayState.Failed) _today.value = TodayState.Loading
        job = viewModelScope.launch {
            store.upload() // first, so that the counts below include it
            val r = store.loadDayStatus()
            _today.value = when (r) {
                is ApiResult.Success -> TodayState.Loaded(r.value)
                is ApiResult.Failure -> TodayState.Failed(offline = r.error == ApiFailure.Offline)
            }
            if (r !is ApiResult.Success) return@launch
            (apiCall { auth.getMe() } as? ApiResult.Success)?.let { session.update(it.value) }
            (store.markedTwice() as? ApiResult.Success)?.let { twice.value = it.value.pagination.total }
            // A teacher's few classes are fetched ahead, so that they open without internet. An admin of a large school opens them as needed.
            if (r.value.sections.size <= FETCH_AHEAD) r.value.sections.forEach { store.refreshDay(it.sectionId, SchoolTime.today().toString()) }
        }
    }

    private companion object {
        const val FETCH_AHEAD = 8
    }
}
