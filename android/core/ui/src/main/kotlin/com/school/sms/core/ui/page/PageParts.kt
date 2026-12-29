package com.school.sms.core.ui.page

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R

/** The frame of a screen with a form or a list. While [unsaved] is true, leaving asks first. */
@Composable
fun <T> FormPage(
    title: String, state: PageState<T>, onBack: () -> Unit, onRetry: () -> Unit, subtitle: String? = null, unsaved: Boolean = false,
    actions: @Composable RowScope.() -> Unit = {}, footer: (@Composable ColumnScope.(T) -> Unit)? = null, content: @Composable ColumnScope.(T) -> Unit,
) {
    var asking by remember { mutableStateOf(false) }
    val leave = { if (unsaved) asking = true else onBack() }
    BackHandler(unsaved) { leave() }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding()) {
        SchoolTopAppBar(title, onNavigateBack = leave, subtitle = subtitle, actions = actions)
        PageBody {
            val data = state.data
            when {
                data != null -> {
                    val below = @Composable {
                        if (footer != null) {
                            HorizontalDivider(color = RegisterColors.Rule)
                            Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Problem(state.message)
                                footer(data)
                            }
                        }
                    }
                    val tight = typingLeavesLittle()
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                        content(data)
                        if (tight) below()
                    }
                    if (!tight) below()
                }
                state.failure != null -> ErrorState(messageText(state.failure), Modifier.weight(1f), onRetry = onRetry)
                else -> LoadingState(Modifier.weight(1f))
            }
        }
    }
    if (asking) ConfirmPanel(stringResource(R.string.ui_unsaved_title), stringResource(R.string.ui_unsaved_text), stringResource(R.string.ui_unsaved_leave), false, null, { asking = false; onBack() }) { asking = false }
}

/** While someone types on a small phone or in large letters, buttons that stay in place would cover the field. They go to the end of the page then. */
@Composable
private fun typingLeavesLittle(): Boolean {
    val density = LocalDensity.current
    val keyboard = with(density) { WindowInsets.ime.getBottom(density).toDp() }
    return keyboard > 0.dp && LocalConfiguration.current.screenHeightDp.dp - keyboard < 400.dp * density.fontScale
}

@Composable
fun Problem(@StringRes message: Int?) {
    if (message != null) Text(messageText(message), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = RegisterColors.Red, style = MaterialTheme.typography.bodyMedium)
}

@Composable
fun Heading(text: String) = Text(
    text, Modifier.fillMaxWidth().background(RegisterColors.Ground).padding(horizontal = 16.dp, vertical = 11.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall,
)

@Composable
fun Hint(text: String, modifier: Modifier = Modifier) = Text(text, modifier, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)

/** A line of a list. With [onClick] it opens something, unless [end] shows what else is there. */
@Composable
fun PageRow(title: String, detail: String? = null, value: String? = null, alert: Boolean = false, onClick: (() -> Unit)? = null, end: (@Composable () -> Unit)? = null) {
    val tone = if (alert) RegisterColors.Amber else RegisterColors.Quiet
    Row(
        Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier).heightIn(min = 56.dp).padding(start = 16.dp, end = 14.dp, top = 6.dp, bottom = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            if (detail != null) Text(detail, color = tone, style = MaterialTheme.typography.bodyMedium)
        }
        if (value != null) Text(value, Modifier.widthIn(max = 160.dp), color = tone, textAlign = TextAlign.End, style = MaterialTheme.typography.bodyMedium)
        if (end != null) end() else if (onClick != null) Icon(painterResource(R.drawable.ic_chevron), contentDescription = null, Modifier.size(20.dp), tint = RegisterColors.Quiet)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
fun DangerButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) =
    OutlinedButton(onClick, modifier.heightIn(min = 48.dp), enabled, MaterialTheme.shapes.small, border = BorderStroke(1.5.dp, RegisterColors.Red)) { Text(text, color = RegisterColors.Red) }

@Composable
fun CancelButton(onClick: () -> Unit) = TextButton(onClick, Modifier.fillMaxWidth().heightIn(min = 46.dp)) { Text(stringResource(R.string.ui_cancel)) }

/** Asks before something that others will notice. */
@Composable
fun ConfirmPanel(title: String, text: String, confirm: String, busy: Boolean, @StringRes message: Int?, onConfirm: () -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    PanelTitle(title)
    Text(text, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
    Problem(message)
    DangerButton(confirm, onConfirm, Modifier.fillMaxWidth(), !busy)
    CancelButton(onClose)
}

/** For something that exists already: [label] is on the button, and [title] and [text] ask before [run]. */
class Delete(val label: String, val title: String, val text: String, val run: () -> Unit)

/** What a field for a name says in red when it was left empty. */
@Composable
fun nameNeeded(missing: Boolean) = if (missing) stringResource(R.string.ui_name_needed) else null

/** Gives something a name or a new one. */
@Composable
fun NamePanel(title: String, label: String, name: String, hint: String?, busy: Boolean, @StringRes message: Int?, onSave: (String) -> Unit, onClose: () -> Unit, delete: Delete? = null) {
    var asking by remember { mutableStateOf(false) }
    if (asking && delete != null) return ConfirmPanel(delete.title, delete.text, delete.label, busy, message, delete.run, onClose)
    BottomPanel(onClose) {
        var text by remember { mutableStateOf(name) }
        var checked by remember { mutableStateOf(false) }
        PanelTitle(title)
        SchoolTextField(text, { text = it.take(100) }, label, error = nameNeeded(checked && text.isBlank()))
        if (hint != null) Hint(hint)
        Problem(message)
        PrimaryButton(stringResource(R.string.ui_save), { checked = true; if (text.isNotBlank()) onSave(text) }, Modifier.fillMaxWidth(), enabled = text.isBlank() || text.trim() != name, loading = busy)
        if (delete != null) DangerButton(delete.label, { asking = true }, Modifier.fillMaxWidth(), !busy)
        CancelButton(onClose)
    }
}
