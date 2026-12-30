package com.school.sms.feature.schools

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.School
import com.school.sms.core.network.api.StaffUser
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.HeaderButton
import com.school.sms.core.ui.components.LanguageSwitch
import com.school.sms.core.ui.components.LocalTabRoot
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.WorkRow
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.DangerButton
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import java.time.Instant
import java.time.format.DateTimeFormatter
import com.school.sms.core.ui.R as UiR

/** The server takes nothing shorter or longer. */
private const val PASSWORD_LENGTH = 10
private const val PASSWORD_MAX = 72

@Composable
private fun added(school: School) =
    stringResource(R.string.schools_added, Instant.parse(school.createdAt).atZone(SchoolTime.zone).format(DateTimeFormatter.ofPattern("d MMM yyyy", LocalConfiguration.current.locales[0])))

/** Where the platform owner lands. */
@Composable
fun SchoolsScreen(state: PageState<List<School>>, onOpen: (String) -> Unit, onRetry: () -> Unit, onSignOut: () -> Unit, onLanguage: (String) -> Unit) = CompositionLocalProvider(LocalTabRoot provides true) {
    val count = state.data?.size
    FormPage(stringResource(R.string.schools_title), state, {}, onRetry, subtitle = count?.let { pluralStringResource(R.plurals.schools_count, it, it) }, actions = {
        LanguageSwitch(onLanguage)
        HeaderButton(onSignOut, Modifier.padding(horizontal = 8.dp)) { Icon(painterResource(UiR.drawable.ic_signout), stringResource(R.string.schools_sign_out), Modifier.size(22.dp)) }
    }, footer = {
        PrimaryButton(stringResource(R.string.schools_add), { onOpen(SchoolViewModel.NEW) }, Modifier.fillMaxWidth())
    }) { schools ->
        if (schools.isEmpty()) Hint(stringResource(R.string.schools_none), Modifier.padding(16.dp))
        schools.forEach { WorkRow(painterResource(UiR.drawable.ic_school), it.name, if (it.isActive) added(it) else stringResource(R.string.schools_stopped), if (it.isActive) RegisterColors.Blue else RegisterColors.Amber) { onOpen(it.id) } }
    }
}

class SchoolActions(
    val create: (String, Language, String, String) -> Unit, val addAdmin: (String, String, () -> Unit) -> Unit,
    /** Null when the app makes the password. */
    val newPassword: (StaffUser, String?, () -> Unit) -> Unit, val clear: () -> Unit,
)

/** One school with its admins, or the form for a new one. [login] was made a moment ago and is shown only now. */
@Composable
fun SchoolScreen(state: PageState<SchoolData>, login: NewLogin?, act: SchoolActions, onBack: () -> Unit, onRetry: () -> Unit) {
    val school = state.data?.school
    if (state.data != null && school == null && login == null) return NewSchool(state, act, onBack, onRetry)
    var renewing by remember { mutableStateOf<StaffUser?>(null) }
    var adding by remember { mutableStateOf(false) }
    FormPage(school?.name ?: login?.school.orEmpty(), state, onBack, onRetry, subtitle = school?.let { added(it) }) { d ->
        if (login != null) LoginCard(login)
        if (school != null) Heading(stringResource(R.string.schools_admins)) // not yet, for a moment after it was added
        d.admins.forEach { a ->
            PageRow(a.name, "\u2066${a.email.orEmpty()}\u2069", end = { SecondaryButton(stringResource(R.string.schools_new_password), { act.clear(); renewing = a }, enabled = !state.busy) })
        }
        if (school != null) Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            SecondaryButton(stringResource(R.string.schools_add_admin), { act.clear(); adding = true }, Modifier.fillMaxWidth(), enabled = !state.busy)
            Hint(stringResource(R.string.schools_apart))
        }
    }
    renewing?.let { a -> PasswordPanel(a.name, state, act.clear, { act.newPassword(a, it) { renewing = null } }) { renewing = null } }
    if (adding) BottomPanel({ adding = false }) {
        var name by remember { mutableStateOf("") }
        var email by remember { mutableStateOf("") }
        PanelTitle(stringResource(R.string.schools_add_admin))
        AdminFields(name, { name = it }, email, { email = it })
        Problem(state.message)
        PrimaryButton(stringResource(R.string.schools_make_login), { act.addAdmin(name, email) { adding = false } }, Modifier.fillMaxWidth(), enabled = complete(name, email), loading = state.busy)
        CancelButton { adding = false }
    }
}

/** The app makes the password, or the owner types one. [onSave] gets null for one that the app makes. */
@Composable
private fun PasswordPanel(name: String, state: PageState<SchoolData>, clear: () -> Unit, onSave: (String?) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    var own by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var checked by remember { mutableStateOf(false) }
    // A keyboard likes to add a space at the end, which nobody would see in the login.
    val typed = text.trim()
    PanelTitle(stringResource(R.string.schools_new_password_title, name))
    Text(stringResource(R.string.schools_new_password_text), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
    ChoiceGrid(listOf(false, true), { it == own }, { stringResource(if (it) R.string.schools_password_own else R.string.schools_password_app) }, columns = 2) { clear(); own = it }
    if (own) SchoolTextField(
        text, { text = it.take(PASSWORD_MAX) }, stringResource(R.string.schools_password),
        error = when {
            !checked || typed.length >= PASSWORD_LENGTH -> null
            typed.isEmpty() -> stringResource(R.string.schools_password_needed, PASSWORD_LENGTH)
            else -> stringResource(R.string.schools_password_short, PASSWORD_LENGTH, typed.length)
        },
        helperText = stringResource(R.string.schools_password_hint, PASSWORD_LENGTH),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false), leftToRight = true,
    )
    Problem(state.message)
    DangerButton(stringResource(if (own) R.string.schools_password_save else R.string.schools_new_password), {
        checked = true
        if (!own) onSave(null) else if (typed.length >= PASSWORD_LENGTH) onSave(typed)
    }, Modifier.fillMaxWidth(), !state.busy)
    CancelButton(onClose)
}

private fun complete(name: String, email: String) = name.isNotBlank() && Regex("[^@\\s]+@[^@\\s]+\\.[^@\\s]+").matches(email)

@Composable
private fun NewSchool(state: PageState<SchoolData>, act: SchoolActions, onBack: () -> Unit, onRetry: () -> Unit) {
    var school by rememberSaveable { mutableStateOf("") }
    var language by rememberSaveable { mutableStateOf(Language.EN) }
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    FormPage(stringResource(R.string.schools_add), state, onBack, onRetry, unsaved = school.isNotBlank() || name.isNotBlank() || email.isNotBlank(), footer = {
        PrimaryButton(stringResource(R.string.schools_create), { act.create(school, language, name, email) }, Modifier.fillMaxWidth(), enabled = school.isNotBlank() && complete(name, email), loading = state.busy)
    }) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            SchoolTextField(school, { school = it.take(150) }, stringResource(R.string.schools_name), helperText = stringResource(R.string.schools_name_hint))
            Text(stringResource(R.string.schools_language), style = MaterialTheme.typography.titleSmall)
            ChoiceGrid(listOf(Language.EN, Language.UR), { it == language }, { stringResource(if (it == Language.EN) R.string.schools_english else R.string.schools_urdu) }, columns = 2) { language = it }
        }
        Heading(stringResource(R.string.schools_first_admin))
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) { AdminFields(name, { name = it }, email, { email = it }) }
    }
}

@Composable
private fun AdminFields(name: String, onName: (String) -> Unit, email: String, onEmail: (String) -> Unit) {
    SchoolTextField(name, { onName(it.take(120)) }, stringResource(R.string.schools_admin_name))
    SchoolTextField(email, { onEmail(it.trim().take(254)) }, stringResource(R.string.schools_admin_email), helperText = stringResource(R.string.schools_email_hint), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), leftToRight = true)
    Hint(stringResource(R.string.schools_password_made))
}

@Composable
private fun LoginCard(login: NewLogin) = Column(Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(10.dp)) {
    val context = LocalContext.current
    val text = stringResource(R.string.schools_share_text, login.school, login.email, login.password)
    val send = stringResource(R.string.schools_send_login)
    Text(stringResource(R.string.schools_login_for, login.name), style = MaterialTheme.typography.titleMedium)
    Line(stringResource(R.string.schools_email), login.email, MaterialTheme.typography.bodyLarge)
    Line(stringResource(R.string.schools_password), login.password, MaterialTheme.typography.headlineSmall)
    Text(stringResource(R.string.schools_login_once), style = MaterialTheme.typography.bodyMedium)
    PrimaryButton(send, { share(context, send, text) }, Modifier.fillMaxWidth())
}

@Composable
private fun Line(label: String, value: String, style: TextStyle) = Column {
    Text(label, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
    // Written from left to right in Urdu too, without marks that would be copied along.
    SelectionContainer { Text(value, style = style.copy(textDirection = TextDirection.Ltr)) }
}

/** The owner chooses where: WhatsApp, an email, or only a copy. */
private fun share(context: Context, title: String, text: String) =
    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), title))
