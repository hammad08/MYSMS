package com.school.sms.feature.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.AttendanceApi
import com.school.sms.core.network.api.AttendanceDayStatus
import com.school.sms.core.network.apiCall
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed interface TodayState {
    data object Loading : TodayState
    data class Failed(val offline: Boolean) : TodayState
    data class Loaded(val status: AttendanceDayStatus) : TodayState
}

@HiltViewModel
class HomeViewModel @Inject constructor(private val attendance: AttendanceApi) : ViewModel() {
    private val _today = MutableStateFlow<TodayState>(TodayState.Loading)
    val today: StateFlow<TodayState> = _today.asStateFlow()
    private var job: Job? = null

    /** Called whenever the screen comes back. What is shown stays until there is an answer. */
    fun refresh() {
        job?.cancel()
        if (_today.value is TodayState.Failed) _today.value = TodayState.Loading
        job = viewModelScope.launch {
            _today.value = when (val r = apiCall { attendance.getAttendanceStatus() }) {
                is ApiResult.Success -> TodayState.Loaded(r.value)
                is ApiResult.Failure -> TodayState.Failed(offline = r.error == ApiFailure.Offline)
            }
        }
    }
}
