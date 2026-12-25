package com.school.sms

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.R as UiR

/** After a month without internet. Nothing is lost; one answer of the school's server opens the app again. */
@Composable
fun LockedScreen(trying: Boolean, waiting: Int, onTry: () -> Unit) = Column(
    Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(24.dp),
    Arrangement.spacedBy(14.dp, Alignment.CenterVertically),
) {
    Text(stringResource(R.string.locked_title), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineLarge)
    Text(stringResource(R.string.locked_text), style = MaterialTheme.typography.bodyLarge)
    if (waiting > 0) Text(pluralStringResource(R.plurals.locked_waiting, waiting, waiting), style = MaterialTheme.typography.bodyLarge)
    PrimaryButton(stringResource(UiR.string.ui_try_again), onTry, Modifier.fillMaxWidth(), loading = trying)
}
