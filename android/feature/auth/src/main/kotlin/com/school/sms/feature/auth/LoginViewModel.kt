package com.school.sms.feature.auth

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.SignOutCall
import com.school.sms.core.network.Tokens
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.LoginRequest
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.apiCall
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

data class LoginUiState(
    val email: String = "",
    val password: String = "",
    val busy: Boolean = false,
    @StringRes val emailError: Int? = null,
    @StringRes val passwordError: Int? = null,
    @StringRes val message: Int? = null,
)

/** On success the session changes, and the app leaves this screen by itself. */
@HiltViewModel
class LoginViewModel @Inject constructor(private val auth: AuthApi, private val session: SessionStore, private val signOutCall: SignOutCall) : ViewModel() {
    private val _state = MutableStateFlow(
        LoginUiState(message = R.string.auth_expired.takeIf { (session.state.value as? SessionState.SignedOut)?.expired == true }),
    )
    val state: StateFlow<LoginUiState> = _state.asStateFlow()

    fun setEmail(value: String) = _state.update { it.copy(email = value, emailError = null) }
    fun setPassword(value: String) = _state.update { it.copy(password = value, passwordError = null) }

    fun signIn() {
        val s = _state.value
        if (s.busy) return
        val email = s.email.trim()
        val emailError = R.string.auth_enter_email.takeIf { email.isEmpty() }
        val passwordError = R.string.auth_enter_password.takeIf { s.password.isEmpty() }
        if (emailError != null || passwordError != null) {
            _state.update { it.copy(emailError = emailError, passwordError = passwordError, message = null) }
            return
        }
        _state.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val message = when (val r = apiCall { auth.login(LoginRequest(email, s.password)) }) {
                is ApiResult.Failure -> messageFor(r.error)
                is ApiResult.Success ->
                    if (r.value.user.role == Role.SUPER_ADMIN) {
                        signOutCall.send(Tokens(r.value.accessToken, r.value.refreshToken))
                        R.string.auth_not_for_app
                    } else {
                        session.signIn(r.value)
                        null
                    }
            }
            _state.update { if (message == null) LoginUiState() else it.copy(busy = false, message = message) }
        }
    }

    private fun messageFor(e: ApiFailure): Int = when (e) {
        ApiFailure.Offline -> UiR.string.ui_offline
        ApiFailure.Unexpected -> UiR.string.ui_unexpected
        is ApiFailure.Refused -> when (e.code) {
            ErrorCode.INVALID_CREDENTIALS, ErrorCode.UNAUTHENTICATED, ErrorCode.VALIDATION_FAILED -> R.string.auth_wrong
            ErrorCode.RATE_LIMITED -> R.string.auth_too_many
            ErrorCode.FORBIDDEN -> R.string.auth_not_for_app
            else -> UiR.string.ui_unexpected
        }
    }
}
