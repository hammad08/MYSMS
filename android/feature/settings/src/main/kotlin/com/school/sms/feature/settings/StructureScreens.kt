package com.school.sms.feature.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Session
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.HeaderChoice
import com.school.sms.core.ui.components.WorkRow
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PickDate
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.ConfirmPanel
import com.school.sms.core.ui.page.DangerButton
import com.school.sms.core.ui.page.Delete
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.NamePanel
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.page.nameNeeded
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import com.school.sms.core.ui.R as UiR

@Composable
private fun date(d: LocalDate) = d.format(DateTimeFormatter.ofPattern("d MMMM yyyy", LocalConfiguration.current.locales[0]))

@Composable
private fun range(s: Session) = stringResource(R.string.session_range, date(LocalDate.parse(s.startDate)), date(LocalDate.parse(s.endDate)))

class SessionActions(val save: (String?, LocalDate, LocalDate, () -> Unit) -> Unit, val makeCurrent: (String, () -> Unit) -> Unit, val delete: (String, () -> Unit) -> Unit, val clear: () -> Unit)

@Composable
fun SessionsScreen(state: PageState<List<Session>>, act: SessionActions, onBack: () -> Unit, onRetry: () -> Unit, today: LocalDate = SchoolTime.today()) {
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Session?>(null) }
    var switching by remember { mutableStateOf<Session?>(null) }
    FormPage(stringResource(R.string.sessions_title), state, onBack, onRetry, subtitle = stringResource(R.string.sessions_subtitle), footer = {
        PrimaryButton(stringResource(R.string.session_add), { act.clear(); adding = true }, Modifier.fillMaxWidth(), enabled = !state.busy)
    }) { sessions ->
        if (sessions.isEmpty()) Hint(stringResource(R.string.sessions_none), Modifier.padding(16.dp))
        sessions.forEach { s ->
            PageRow(s.name, range(s), onClick = { act.clear(); editing = s }, end = {
                if (s.isCurrent) Text(stringResource(R.string.session_current), color = RegisterColors.Blue, style = MaterialTheme.typography.titleSmall)
                else SecondaryButton(stringResource(R.string.session_make_current), { act.clear(); switching = s }, enabled = !state.busy)
            })
        }
    }
    val all = state.data.orEmpty()
    if (adding) SessionPanel(null, all, nextSession(all, today), state, act) { adding = false }
    editing?.let { SessionPanel(it, all, LocalDate.parse(it.startDate) to LocalDate.parse(it.endDate), state, act) { editing = null } }
    switching?.let { s ->
        ConfirmPanel(stringResource(R.string.session_switch_title, s.name), stringResource(R.string.session_switch_text), stringResource(R.string.session_make_current), state.busy, state.message, { act.makeCurrent(s.id) { switching = null } }) { switching = null }
    }
}

@Composable
private fun SessionPanel(session: Session?, all: List<Session>, dates: Pair<LocalDate, LocalDate>, state: PageState<*>, act: SessionActions, onClose: () -> Unit) {
    var deleting by remember { mutableStateOf(false) }
    if (deleting) ConfirmPanel(stringResource(R.string.delete_title, session!!.name), stringResource(R.string.session_delete_text), stringResource(R.string.session_delete), state.busy, state.message, { act.delete(session.id, onClose) }, onClose)
    else SessionDates(session, all, dates, state, act, { deleting = true }, onClose)
}

@Composable
private fun SessionDates(session: Session?, all: List<Session>, dates: Pair<LocalDate, LocalDate>, state: PageState<*>, act: SessionActions, onDelete: () -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    var start by remember { mutableStateOf(dates.first) }
    var end by remember { mutableStateOf(dates.second) }
    var picking by remember { mutableStateOf<Boolean?>(null) } // true: the start
    val wrong = if (end <= start) R.string.session_backwards else if (overlaps(all, start, end, session?.id)) R.string.session_overlap else null
    PanelTitle(stringResource(if (session == null) R.string.session_new else R.string.session_edit, sessionName(start, end)))
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        listOf(true to start, false to end).forEach { (first, d) ->
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(stringResource(if (first) R.string.session_starts else R.string.session_ends), style = MaterialTheme.typography.titleSmall)
                SecondaryButton(date(d), { picking = first }, Modifier.fillMaxWidth())
            }
        }
    }
    Problem(wrong ?: state.message)
    PrimaryButton(stringResource(if (session == null) R.string.session_add else UiR.string.ui_save), { act.save(session?.id, start, end, onClose) }, Modifier.fillMaxWidth(), enabled = wrong == null && (session == null || start to end != dates), loading = state.busy)
    if (session != null && !session.isCurrent) DangerButton(stringResource(R.string.session_delete), onDelete, Modifier.fillMaxWidth(), !state.busy)
    CancelButton(onClose)
    picking?.let { first ->
        val shown = if (first) start else end
        PickDate(shown, shown.year - 5..shown.year + 5, { true }, { if (first) start = it else end = it; picking = null }) { picking = null }
    }
}

class ClassActions(
    val addClass: (String, () -> Unit) -> Unit, val renameClass: (String, String, () -> Unit) -> Unit, val deleteClass: (String, () -> Unit) -> Unit,
    val addSection: (String, String, () -> Unit) -> Unit, val renameSection: (String, String, () -> Unit) -> Unit, val deleteSection: (String, () -> Unit) -> Unit, val clear: () -> Unit,
)

private sealed interface ClassPanel {
    data object NewClass : ClassPanel
    data class OneClass(val c: SchoolClass) : ClassPanel
    data class NewSection(val c: SchoolClass, val name: String) : ClassPanel
    data class OneSection(val s: Section) : ClassPanel
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ClassesScreen(state: PageState<ClassList>, act: ClassActions, onSessions: () -> Unit, onSubjects: () -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    var panel by remember { mutableStateOf<ClassPanel?>(null) }
    fun open(p: ClassPanel) { act.clear(); panel = p }
    val close = { panel = null }
    val session = state.data?.session
    FormPage(stringResource(R.string.classes_title), state, onBack, onRetry, subtitle = session?.let { stringResource(R.string.classes_subtitle, it.name) }, footer = if (session == null) null else ({
        PrimaryButton(stringResource(R.string.class_add), { open(ClassPanel.NewClass) }, Modifier.fillMaxWidth(), enabled = !state.busy)
    })) { list ->
        if (list.session == null) NeedsSession(onSessions)
        else if (list.classes.isEmpty()) Hint(stringResource(R.string.classes_none), Modifier.padding(16.dp))
        else {
            WorkRow(painterResource(UiR.drawable.ic_diary), stringResource(R.string.classes_subjects), stringResource(R.string.classes_subjects_detail), onClick = onSubjects)
            Heading(stringResource(R.string.classes_title))
        }
        list.classes.forEach { (c, sections) ->
            Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { open(ClassPanel.OneClass(c)) }.heightIn(min = 48.dp).padding(start = 16.dp, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(c.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                Icon(painterResource(UiR.drawable.ic_chevron), contentDescription = null, Modifier.size(20.dp), tint = RegisterColors.Quiet)
            }
            FlowRow(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                sections.forEach { s -> SecondaryButton(s.name, { open(ClassPanel.OneSection(s)) }, Modifier.widthIn(min = 60.dp)) }
                val add = stringResource(R.string.section_add_to, c.name)
                OutlinedButton({ open(ClassPanel.NewSection(c, nextSection(sections.map { it.name }))) }, Modifier.heightIn(min = 48.dp).semantics { contentDescription = add }, shape = MaterialTheme.shapes.small, border = BorderStroke(1.5.dp, RegisterColors.Rule)) { Text("+", style = MaterialTheme.typography.titleLarge) }
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
    }
    when (val p = panel) {
        null -> Unit
        ClassPanel.NewClass -> NamePanel(stringResource(R.string.class_add), stringResource(R.string.class_name), "", stringResource(R.string.class_hint), state.busy, state.message, { act.addClass(it, close) }, close)
        is ClassPanel.OneClass -> NamePanel(p.c.name, stringResource(R.string.class_name), p.c.name, null, state.busy, state.message, { act.renameClass(p.c.id, it, close) }, close, Delete(stringResource(R.string.class_delete), stringResource(R.string.delete_title, p.c.name), stringResource(R.string.class_delete_text)) { act.deleteClass(p.c.id, close) })
        is ClassPanel.NewSection -> SectionPanel(p, state, act, close)
        is ClassPanel.OneSection -> NamePanel("${p.s.className} ${p.s.name}", stringResource(R.string.section_name), p.s.name, null, state.busy, state.message, { act.renameSection(p.s.id, it, close) }, close, Delete(stringResource(R.string.section_delete), stringResource(R.string.delete_title, "${p.s.className} ${p.s.name}"), stringResource(R.string.section_delete_text)) { act.deleteSection(p.s.id, close) })
    }
}

/** The next letter is already filled in, so one more tap is enough. */
@Composable
private fun SectionPanel(p: ClassPanel.NewSection, state: PageState<*>, act: ClassActions, onClose: () -> Unit) = BottomPanel(onClose) {
    var name by remember { mutableStateOf(p.name) }
    var checked by remember { mutableStateOf(false) }
    PanelTitle(stringResource(R.string.section_add_to, p.c.name))
    SchoolTextField(name, { name = it.take(100) }, stringResource(R.string.section_name), error = nameNeeded(checked && name.isBlank()))
    Problem(state.message)
    PrimaryButton(stringResource(UiR.string.ui_save), { checked = true; if (name.isNotBlank()) act.addSection(p.c.id, name, onClose) }, Modifier.fillMaxWidth(), loading = state.busy)
    CancelButton(onClose)
}

@Composable
private fun NeedsSession(onSessions: () -> Unit) = Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Text(stringResource(R.string.needs_session), style = MaterialTheme.typography.bodyLarge)
    SecondaryButton(stringResource(R.string.session_add), onSessions, Modifier.fillMaxWidth())
}

@Composable
fun SubjectsScreen(state: PageState<SubjectList>, onAdd: (String, () -> Unit) -> Unit, onSave: (String, Set<String>, () -> Unit) -> Unit, onClear: () -> Unit, onClasses: () -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    val data = state.data
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val current = data?.classes?.let { list -> list.find { it.id == chosen } ?: list.firstOrNull() }
    val had = data?.studied?.get(current?.id).orEmpty().map { it.subjectId }.toSet()
    var ticked by remember(current?.id, had) { mutableStateOf(had) }
    var choosing by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    val gone = data?.subjects.orEmpty().filter { it.id in had && it.id !in ticked }
    val save = { current?.let { onSave(it.id, ticked) { removing = false } } ?: Unit }
    FormPage(
        stringResource(R.string.subjects_title), state, onBack, onRetry, subtitle = stringResource(R.string.classes_subjects_detail), unsaved = ticked != had,
        actions = { if (current != null) HeaderChoice("\u2066${current.name}\u2069", stringResource(R.string.subjects_choose), Modifier.padding(end = 12.dp)) { choosing = true } },
        footer = if (current == null) null else ({
            PrimaryButton(stringResource(if (ticked == had) R.string.subjects_saved else R.string.subjects_save), { onClear(); if (gone.isEmpty()) save() else removing = true }, Modifier.fillMaxWidth(), enabled = ticked != had, loading = state.busy)
        }),
    ) { d ->
        if (current == null) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.subjects_need_class), style = MaterialTheme.typography.bodyLarge)
                SecondaryButton(stringResource(R.string.class_add), onClasses, Modifier.fillMaxWidth())
            }
        } else {
            Text(stringResource(R.string.subjects_hint, current.name), Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(16.dp, 12.dp), style = MaterialTheme.typography.bodyMedium)
            d.subjects.forEach { s ->
                Row(
                    Modifier.fillMaxWidth().toggleable(s.id in ticked, !state.busy, Role.Checkbox) { on -> ticked = if (on) ticked + s.id else ticked - s.id }.heightIn(min = 58.dp).padding(start = 16.dp, end = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(s.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                    Checkbox(s.id in ticked, null, enabled = !state.busy)
                }
                HorizontalDivider(color = RegisterColors.Rule)
            }
            SecondaryButton(stringResource(R.string.subject_add), { onClear(); adding = true }, Modifier.fillMaxWidth().padding(16.dp), enabled = !state.busy && ticked == had)
        }
    }
    if (choosing) ClassPanel(data!!.classes, current, ticked != had, { chosen = it.id; choosing = false }) { choosing = false }
    if (adding) NamePanel(stringResource(R.string.subject_add), stringResource(R.string.subject_name), "", stringResource(R.string.subject_hint), state.busy, state.message, { onAdd(it) { adding = false } }, { adding = false })
    if (removing) ConfirmPanel(stringResource(R.string.subjects_remove_title, gone.joinToString(stringResource(R.string.list_separator)) { it.name }), stringResource(R.string.subjects_remove_text, current?.name.orEmpty()), stringResource(R.string.subjects_remove), state.busy, state.message, save) { removing = false }
}

@Composable
private fun ClassPanel(classes: List<SchoolClass>, current: SchoolClass?, unsaved: Boolean, onChoose: (SchoolClass) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    PanelTitle(stringResource(R.string.subjects_choose))
    if (unsaved) Problem(R.string.subjects_unsaved)
    ChoiceGrid(classes, { it.id == current?.id }, { it.name }, onChoose = onChoose)
    CancelButton(onClose)
}
