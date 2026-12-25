package com.school.sms.core.ui.page

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.fromPhone
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import com.school.sms.core.ui.R

/** [failure]: there is nothing to show, and why. [message]: the last change did not go through, and why. */
data class PageState<T>(
    val data: T? = null,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val busy: Boolean = false,
    @StringRes val message: Int? = null,
)

/**
 * A screen with things from the server: loads [fetch], and after every change loads it again, so that it always shows what the server
 * has. When it opens, what is saved on the phone comes first and the server's answer follows.
 */
abstract class PageViewModel<T : Any> : ViewModel() {
    private val _state = MutableStateFlow(PageState<T>())
    val state: StateFlow<PageState<T>> = _state.asStateFlow()

    protected abstract suspend fun fetch(): T

    /** False for forms: an answer that follows would replace what the person has begun to type. */
    protected open val phoneFirst: Boolean get() = true

    fun refresh() {
        if (_state.value.busy) return
        viewModelScope.launch {
            _state.update { it.copy(loading = true, failure = null) }
            if (phoneFirst && _state.value.data == null) fromPhone { fetch() }?.let { saved -> _state.update { it.copy(data = saved) } }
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
    protected fun change(@StringRes conflict: Int = R.string.ui_unexpected, @StringRes invalid: Int = R.string.ui_unexpected, then: () -> Unit = {}, call: suspend () -> Unit) =
        change({ if (it.status == 409) conflict else if (it.status == 422) invalid else textFor(it) }, then, call)

    protected fun change(refused: (ApiFailure.Refused) -> Int, then: () -> Unit, call: suspend () -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val failure = (apiCall { call() } as? ApiResult.Failure)?.error
            load() // also after a failure: a part may have been saved
            _state.update { it.copy(busy = false, message = failure?.let { f -> if (f is ApiFailure.Refused) (if (f.fields.any { it.code == "changed" }) R.string.ui_changed_now else refused(f)) else textFor(f) }) }
            if (failure == null) then()
        }
    }

}

/** What a failure means to the person when the screen has nothing better to say. */
@StringRes
fun textFor(e: ApiFailure): Int = when {
    e == ApiFailure.Offline -> R.string.ui_offline
    e is ApiFailure.Refused && e.status == 403 -> R.string.ui_not_allowed
    else -> R.string.ui_unexpected
}
