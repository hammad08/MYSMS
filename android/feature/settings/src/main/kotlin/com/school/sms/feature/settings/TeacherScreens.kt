package com.school.sms.feature.settings

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.TeacherAssignment
import com.school.sms.core.ui.components.ComingSoon
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.WorkRow
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.ConfirmPanel
import com.school.sms.core.ui.page.DangerButton
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R as UiR

/** The server takes nothing shorter. */
internal const val PASSWORD_LENGTH = 10

private val EMAIL = Regex("[^@\\s]+@[^@\\s.]+(\\.[^@\\s.]+)+")

internal enum class TeacherField { NAME, EMAIL, PASSWORD }

/** What has to be corrected before the teacher can be added, from top to bottom. The server checks again. */
internal fun teacherProblems(name: String, email: String, password: String): List<TeacherField> = listOfNotNull(
    TeacherField.NAME.takeIf { name.isBlank() },
    TeacherField.EMAIL.takeIf { !EMAIL.matches(email) },
    TeacherField.PASSWORD.takeIf { password.length < PASSWORD_LENGTH },
)

private val TeacherAssignment.room get() = "\u2066${sectionLabel.orEmpty()}\u2069".replace(' ', '\u00A0')

@Composable
fun TeachersScreen(state: PageState<List<TeacherRow>>, onOpen: (String) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    val count = state.data?.size
    FormPage(stringResource(R.string.teachers_title), state, onBack, onRetry, subtitle = count?.let { pluralStringResource(R.plurals.teacher_count, it, it) }, footer = {
        PrimaryButton(stringResource(R.string.teacher_add), { onOpen(TeacherViewModel.NEW) }, Modifier.fillMaxWidth())
    }) { rows ->
        if (rows.isEmpty()) Hint(stringResource(R.string.teachers_none), Modifier.padding(16.dp))
        rows.forEach { (t, given) ->
            // "Class 5 A" for a whole class, "Class 4 B: Maths" for one subject.
            val classes = given.joinToString(stringResource(R.string.list_separator)) { if (it.subjectName == null) it.room else "${it.room}: ${it.subjectName}" }
            val detail = if (!t.isActive) stringResource(R.string.teacher_stopped) else classes.ifEmpty { stringResource(R.string.teacher_no_class) }
            val idle = t.isActive && given.isEmpty()
            WorkRow(painterResource(UiR.drawable.ic_teacher), t.name, detail, if (t.isActive && !idle) RegisterColors.Blue else RegisterColors.Amber, if (idle) stringResource(R.string.teacher_give_short) else null) { onOpen(t.id) }
        }
    }
}

class TeacherActions(
    val create: (String, String, String, MaySend) -> Unit, val rename: (String) -> Unit, val allowSending: (MaySend) -> Unit, val allowSignIn: (Boolean, () -> Unit) -> Unit,
    val setPassword: (String, () -> Unit) -> Unit, val give: (String, String?, () -> Unit) -> Unit, val take: (String, () -> Unit) -> Unit, val clear: () -> Unit,
)

/** [sendingOn]: false until WhatsApp is connected; what the teacher may send is then shown, but cannot be changed. */
@Composable
fun TeacherScreen(state: PageState<TeacherData>, act: TeacherActions, onBack: () -> Unit, onRetry: () -> Unit, sendingOn: Boolean = true) {
    val teacher = state.data?.teacher
    if (state.data != null && teacher == null) return NewTeacher(state, act, onBack, onRetry, sendingOn)
    var name by remember(teacher?.name) { mutableStateOf(teacher?.name.orEmpty()) }
    var giving by remember { mutableStateOf(false) }
    var taking by remember { mutableStateOf<TeacherAssignment?>(null) }
    var password by remember { mutableStateOf(false) }
    var stopping by remember { mutableStateOf(false) }
    val renamed = teacher != null && name.trim() != teacher.name
    FormPage(teacher?.name.orEmpty(), state, onBack, onRetry, subtitle = stringResource(R.string.teacher_subtitle), unsaved = renamed, footer = if (!renamed) null else ({
        PrimaryButton(stringResource(UiR.string.ui_save), { if (name.isNotBlank()) act.rename(name) }, Modifier.fillMaxWidth(), loading = state.busy)
    })) { d ->
        val t = d.teacher!!
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (!t.isActive) Text(stringResource(R.string.teacher_stopped), color = RegisterColors.Amber, style = MaterialTheme.typography.titleSmall)
            if (!renamed) Problem(state.message)
            NameField(name, wrong = name.isBlank()) { name = it }
            Column {
                Text(stringResource(R.string.teacher_email), style = MaterialTheme.typography.titleSmall)
                Text("\u2066${t.email.orEmpty()}\u2069", style = MaterialTheme.typography.bodyLarge)
            }
        }
        Heading(stringResource(R.string.teacher_classes))
        if (d.given.isEmpty()) PageRow(stringResource(R.string.teacher_no_class), alert = true)
        d.given.forEach { g ->
            PageRow(g.room, if (g.subjectName == null) stringResource(R.string.teacher_all_subjects) else stringResource(R.string.teacher_one_subject, g.subjectName!!), end = {
                DangerButton(stringResource(R.string.teacher_take), { act.clear(); taking = g }, enabled = !state.busy)
            })
        }
        SecondaryButton(stringResource(if (d.given.isEmpty()) R.string.teacher_give_first else R.string.teacher_give), { act.clear(); giving = true }, Modifier.fillMaxWidth().padding(16.dp), enabled = !state.busy && t.isActive)
        SendingSwitches(t.maySend, sendingOn, !state.busy) { act.clear(); act.allowSending(it) }
        Hint(stringResource(R.string.teacher_limits), Modifier.padding(16.dp))
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SecondaryButton(stringResource(R.string.teacher_new_password), { act.clear(); password = true }, Modifier.fillMaxWidth(), enabled = !state.busy)
            if (t.isActive) DangerButton(stringResource(R.string.teacher_stop), { act.clear(); stopping = true }, Modifier.fillMaxWidth(), !state.busy)
            else SecondaryButton(stringResource(R.string.teacher_allow), { act.clear(); act.allowSignIn(true) {} }, Modifier.fillMaxWidth(), enabled = !state.busy)
        }
    }
    val d = state.data ?: return
    if (giving) GivePanel(d, state, act) { giving = false }
    taking?.let { g -> ConfirmPanel(stringResource(R.string.teacher_take_title, g.room), stringResource(R.string.teacher_take_text, teacher!!.name), stringResource(R.string.teacher_take), state.busy, state.message, { act.take(g.id) { taking = null } }) { taking = null } }
    if (stopping) ConfirmPanel(stringResource(R.string.teacher_stop_title, teacher!!.name), stringResource(R.string.teacher_stop_text), stringResource(R.string.teacher_stop), state.busy, state.message, { act.allowSignIn(false) { stopping = false } }) { stopping = false }
    if (password) BottomPanel({ password = false }) {
        var text by remember { mutableStateOf("") }
        var checked by remember { mutableStateOf(false) }
        PanelTitle(stringResource(R.string.teacher_new_password))
        PasswordField(text, checked) { text = it }
        Hint(stringResource(R.string.teacher_password_tell, teacher!!.name))
        Problem(state.message)
        PrimaryButton(stringResource(UiR.string.ui_save), {
            checked = true
            if (text.length >= PASSWORD_LENGTH) act.setPassword(text) { password = false }
        }, Modifier.fillMaxWidth(), loading = state.busy)
        CancelButton { password = false }
    }
}

/** The button always works: a tap says in red what is still wrong, and each message goes away once its field is right. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun NewTeacher(state: PageState<TeacherData>, act: TeacherActions, onBack: () -> Unit, onRetry: () -> Unit, sendingOn: Boolean) {
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var send by remember { mutableStateOf(MaySend()) }
    var checked by remember { mutableStateOf(false) }
    var presses by remember { mutableIntStateOf(0) }
    val places = remember { TeacherField.entries.associateWith { BringIntoViewRequester() } }
    val wrong = if (checked) teacherProblems(name, email, password) else emptyList()
    FormPage(stringResource(R.string.teacher_add), state, onBack, onRetry, unsaved = name.isNotBlank() || email.isNotBlank(), footer = {
        if (wrong.isNotEmpty()) Problem(R.string.teacher_check)
        PrimaryButton(stringResource(R.string.teacher_create), {
            checked = true
            presses++
            if (teacherProblems(name, email, password).isEmpty()) act.create(name, email, password, send)
        }, Modifier.fillMaxWidth(), loading = state.busy)
    }) {
        // The first field in red may be out of view.
        LaunchedEffect(presses) { wrong.firstOrNull()?.let { places.getValue(it).bringIntoView() } }
        fun at(field: TeacherField) = Modifier.bringIntoViewRequester(places.getValue(field))
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            NameField(name, TeacherField.NAME in wrong, at(TeacherField.NAME)) { name = it }
            SchoolTextField(
                email, { email = it.trim() }, stringResource(R.string.teacher_email), at(TeacherField.EMAIL),
                error = if (TeacherField.EMAIL !in wrong) null else stringResource(if (email.isEmpty()) R.string.teacher_email_needed else R.string.teacher_email_wrong),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), leftToRight = true,
            )
            PasswordField(password, checked, at(TeacherField.PASSWORD)) { password = it }
            Hint(stringResource(R.string.teacher_first_password))
        }
        SendingSwitches(send, sendingOn, !state.busy) { send = it }
    }
}

@Composable
private fun NameField(text: String, wrong: Boolean, modifier: Modifier = Modifier, onChange: (String) -> Unit) = SchoolTextField(
    text, { onChange(it.take(120)) }, stringResource(R.string.teacher_name), modifier, error = if (wrong) stringResource(R.string.teacher_name_needed) else null,
)

/** Shown as typed: the admin has to pass it on. Once [checked], a password that is too short is marked in red. */
@Composable
private fun PasswordField(text: String, checked: Boolean, modifier: Modifier = Modifier, onChange: (String) -> Unit) = SchoolTextField(
    text, { onChange(it.take(72)) }, stringResource(R.string.teacher_password), modifier,
    error = when {
        !checked || text.length >= PASSWORD_LENGTH -> null
        text.isEmpty() -> stringResource(R.string.teacher_password_needed, PASSWORD_LENGTH)
        else -> stringResource(R.string.teacher_password_short, PASSWORD_LENGTH, text.length)
    },
    helperText = stringResource(R.string.teacher_password_hint, PASSWORD_LENGTH),
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false), leftToRight = true,
)

@Composable
private fun SendingSwitches(send: MaySend, sendingOn: Boolean, idle: Boolean, onChange: (MaySend) -> Unit) {
    Heading(stringResource(R.string.teacher_can_send))
    val enabled = sendingOn && idle
    if (sendingOn) Hint(stringResource(R.string.teacher_can_send_hint), Modifier.padding(16.dp))
    else Column(Modifier.padding(16.dp), Arrangement.spacedBy(6.dp)) {
        ComingSoon()
        Hint(stringResource(UiR.string.ui_soon_why))
    }
    SendingSwitch(R.string.teacher_send_results, R.string.teacher_send_results_hint, send.results, enabled) { onChange(send.copy(results = it)) }
    SendingSwitch(R.string.teacher_send_diary, null, send.diary, enabled) { onChange(send.copy(diary = it)) }
    SendingSwitch(R.string.teacher_send_notices, null, send.notices, enabled) { onChange(send.copy(notices = it)) }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
private fun SendingSwitch(title: Int, hint: Int?, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    HorizontalDivider(color = RegisterColors.Rule)
    Row(Modifier.fillMaxWidth().toggleable(on, enabled, Role.Switch, onChange).heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(stringResource(title), color = if (enabled) RegisterColors.Ink else RegisterColors.Quiet, style = MaterialTheme.typography.titleMedium)
            if (hint != null) Hint(stringResource(hint))
        }
        Switch(on, null, enabled = enabled)
    }
}

@Composable
private fun GivePanel(d: TeacherData, state: PageState<*>, act: TeacherActions, onClose: () -> Unit) = BottomPanel(onClose) {
    var section by remember { mutableStateOf<Section?>(null) }
    var subject by remember { mutableStateOf<String?>(null) }
    val give = stringResource(if (d.given.isEmpty()) R.string.teacher_give_first else R.string.teacher_give)
    PanelTitle(give)
    if (d.sections.isEmpty()) Hint(stringResource(R.string.subjects_need_class))
    ChoiceGrid(d.sections, { it.id == section?.id }, { sectionLabel(it.className, it.name) }) { section = it; subject = null }
    section?.let { s ->
        Text(stringResource(R.string.teacher_which_subject), style = MaterialTheme.typography.titleSmall)
        val subjects = listOf(null) + d.subjects[s.classId].orEmpty()
        ChoiceGrid(subjects, { it?.subjectId == subject }, { it?.subjectName ?: stringResource(R.string.teacher_all_subjects) }, columns = 2) { subject = it?.subjectId }
    }
    Problem(state.message)
    PrimaryButton(section?.let { stringResource(R.string.teacher_give_this, sectionLabel(it.className, it.name)) } ?: give, { section?.let { act.give(it.id, subject, onClose) } }, Modifier.fillMaxWidth(), enabled = section != null, loading = state.busy)
    CancelButton(onClose)
}
