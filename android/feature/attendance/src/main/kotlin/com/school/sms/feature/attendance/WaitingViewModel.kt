package com.school.sms.feature.attendance

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.WaitingEntry
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.AttendanceConflict
import com.school.sms.core.network.api.AttendanceStatus
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class WaitingUiState(
    val waiting: List<WaitingEntry> = emptyList(),
    val problems: List<WaitingEntry> = emptyList(),
    /** Null while unknown: loading, or no internet. */
    val twice: List<AttendanceConflict>? = null,
    val twiceFailed: Boolean = false,
    val busy: Boolean = false,
    @StringRes val message: Int? = null,
)

@HiltViewModel
class WaitingViewModel @Inject constructor(private val store: AttendanceStore) : ViewModel() {
    private val online = MutableStateFlow(WaitingUiState())
    val state: StateFlow<WaitingUiState> = combine(store.waiting, online) { rows, s ->
        s.copy(waiting = rows.filter { it.problem == null }, problems = rows.filter { it.problem != null })
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), WaitingUiState())

    fun refresh() {
        viewModelScope.launch {
            store.upload()
            load()
        }
    }

    private suspend fun load() {
        val r = store.markedTwice()
        online.update { if (r is ApiResult.Success) it.copy(twice = r.value.data, twiceFailed = false) else it.copy(twiceFailed = true) }
    }

    /** Keeping the first entry is also a decision: it closes the case for everybody. */
    fun settle(conflict: AttendanceConflict, status: AttendanceStatus) {
        if (online.value.busy) return
        online.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val reason = if (status == conflict.kept.status) "Marked twice: first entry kept" else "Marked twice: second entry used"
            val failure = store.correct(conflict.kept.id, status, reason)
            load()
            online.update { it.copy(busy = false, message = R.string.wait_twice_failed.takeIf { failure != null }) }
        }
    }

    fun remove(entry: WaitingEntry) {
        viewModelScope.launch { store.dismiss(entry) }
    }
}
