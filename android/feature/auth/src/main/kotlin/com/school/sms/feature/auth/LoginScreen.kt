package com.school.sms.feature.auth

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.components.LanguageChoice
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.registerCover

@Composable
fun LoginScreen(
    state: LoginUiState,
    onEmail: (String) -> Unit,
    onPassword: (String) -> Unit,
    onSignIn: () -> Unit,
    onLanguage: (String) -> Unit,
) {
    var visible by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding().verticalScroll(rememberScrollState())) {
        Column(Modifier.fillMaxWidth().registerCover().statusBarsPadding().padding(start = 70.dp, end = 24.dp, top = 16.dp, bottom = 28.dp)) {
            LanguageChoice(onLanguage, Modifier.fillMaxWidth())
            Spacer(Modifier.height(96.dp))
            Text(
                stringResource(R.string.auth_app_title),
                Modifier.semantics { heading() },
                color = Color.White,
                style = MaterialTheme.typography.displaySmall,
            )
        }
        Column(Modifier.padding(horizontal = 24.dp, vertical = 28.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            state.message?.let {
                Text(messageText(it), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyLarge)
            }
            SchoolTextField(
                value = state.email,
                onValueChange = onEmail,
                label = stringResource(R.string.auth_email),
                error = state.emailError?.let { stringResource(it) },
                enabled = !state.busy,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next, autoCorrectEnabled = false),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SchoolTextField(
                    value = state.password,
                    onValueChange = onPassword,
                    label = stringResource(R.string.auth_password),
                    modifier = Modifier.weight(1f),
                    error = state.passwordError?.let { stringResource(it) },
                    enabled = !state.busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done, autoCorrectEnabled = false),
                    keyboardActions = KeyboardActions(onDone = { onSignIn() }),
                    visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                )
                TextButton(onClick = { visible = !visible }, modifier = Modifier.padding(top = 10.dp)) {
                    Text(stringResource(if (visible) R.string.auth_hide else R.string.auth_show))
                }
            }
            PrimaryButton(stringResource(R.string.auth_sign_in), onSignIn, Modifier.fillMaxWidth(), loading = state.busy)
            Text(stringResource(R.string.auth_forgot), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
