package com.school.sms.feature.settings

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.apiCall
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import com.school.sms.core.ui.R as UiR

/** [failure]: there is nothing to show, and why. [message]: the last change did not go through, and why. */
data class SetupState<T>(
    val data: T? = null,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val busy: Boolean = false,
    @StringRes val message: Int? = null,
)

/** A settings screen: loads [fetch], and after every change loads it again, so that it always shows what the server has. */
abstract class SetupViewModel<T> : ViewModel() {
    private val _state = MutableStateFlow(SetupState<T>())
    val state: StateFlow<SetupState<T>> = _state.asStateFlow()

    protected abstract suspend fun fetch(): T

    fun refresh() {
        if (_state.value.busy) return
        viewModelScope.launch {
            _state.update { it.copy(loading = true, failure = null) }
            load()
        }
    }

    private suspend fun load() {
        when (val r = apiCall { fetch() }) {
            is ApiResult.Success -> _state.update { it.copy(data = r.value, loading = false, failure = null) }
            is ApiResult.Failure -> _state.update { it.copy(loading = false, failure = if (it.data == null) textFor(r.error) else null) }
        }
    }

    fun clearMessage() = _state.update { it.copy(message = null) }

    /** Runs [call] and then [then]. [conflict] says in the person's language what a refusal because of the school's other data means. */
    protected fun change(@StringRes conflict: Int = UiR.string.ui_unexpected, @StringRes invalid: Int = UiR.string.ui_unexpected, then: () -> Unit = {}, call: suspend () -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val failure = (apiCall { call() } as? ApiResult.Failure)?.error
            load() // also after a failure: a part may have been saved
            val status = (failure as? ApiFailure.Refused)?.status
            _state.update { it.copy(busy = false, message = failure?.let { f -> if (status == 409) conflict else if (status == 422) invalid else textFor(f) }) }
            if (failure == null) then()
        }
    }

    private fun textFor(e: ApiFailure) = if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected
}

internal const val PAGE = 200

/** The whole list, however many pages the server makes of it. */
internal suspend fun <P, T> all(page: suspend (Int) -> P, rows: (P) -> List<T>, pagination: (P) -> Pagination): List<T> {
    val list = mutableListOf<T>()
    var n = 1
    while (true) {
        val p = page(n)
        list += rows(p)
        if (n++ >= pagination(p).totalPages) return list
    }
}
