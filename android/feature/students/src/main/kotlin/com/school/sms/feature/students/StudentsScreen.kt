package com.school.sms.feature.students

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolSearchBar
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.WorkRow
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R as UiR

class StudentsActions(val search: (String) -> Unit, val choose: (Section?) -> Unit, val more: () -> Unit, val open: (String) -> Unit, val add: () -> Unit, val retry: () -> Unit, val fromExcel: () -> Unit = {})

private val Section.label get() = sectionLabel(className, name)

@Composable
fun StudentsScreen(state: StudentsState, admin: Boolean, act: StudentsActions, onBack: () -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var onlyUnreachable by rememberSaveable(state.section?.id) { mutableStateOf(false) }
    val unreachable = if (state.section == null) 0 else state.rows.count { it.unreachable }
    val shown = if (onlyUnreachable && unreachable > 0) state.shown.filter { it.unreachable } else state.shown
    val count = pluralStringResource(R.plurals.student_count, state.total, state.total)
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding()) {
        SchoolTopAppBar(
            stringResource(if (state.unreachable) R.string.students_no_messages else R.string.students_title), onNavigateBack = onBack,
            subtitle = if (state.rows.isEmpty() && state.loading) state.section?.label ?: " " else state.section?.let { stringResource(R.string.students_in, it.label, count) } ?: count,
        )
        PageBody {
            if (!state.unreachable) Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SchoolSearchBar(state.query, act.search, placeholder = stringResource(R.string.students_search))
                if (state.sections.size > 1) ClassFilter(state.section) { choosing = true }
                if (unreachable > 0) Surface({ onlyUnreachable = !onlyUnreachable }, Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small, color = RegisterColors.LightAmber, contentColor = RegisterColors.Amber) {
                    Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 14.dp, vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        Text(pluralStringResource(R.plurals.students_unreachable, unreachable, unreachable), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                        Text(stringResource(if (onlyUnreachable) R.string.students_show_all else R.string.students_show), textDecoration = TextDecoration.Underline, style = MaterialTheme.typography.titleSmall)
                    }
                }
            }
            HorizontalDivider(color = RegisterColors.Rule)
            when {
                shown.isNotEmpty() -> StudentLines(state, shown, act, Modifier.weight(1f))
                state.loading -> LoadingState(Modifier.weight(1f))
                state.failure != null -> ErrorState(messageText(state.failure), Modifier.weight(1f), onRetry = act.retry)
                else -> Column(Modifier.weight(1f).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    val searched = state.query.isNotBlank()
                    Hint(stringResource(if (searched) R.string.students_no_match else if (state.sections.isEmpty() && !admin) R.string.students_no_class else R.string.students_none))
                    if (searched && state.section != null && state.sections.size > 1) SecondaryButton(stringResource(R.string.students_search_all), { act.choose(null) }, Modifier.fillMaxWidth())
                    WithoutClass(state.withoutClass)
                }
            }
            if (admin && !state.unreachable) {
                HorizontalDivider(color = RegisterColors.Rule)
                PrimaryButton(stringResource(R.string.students_add), { adding = true }, Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 16.dp, top = 10.dp, end = 16.dp, bottom = 10.dp))
            }
        }
    }
    if (choosing) SectionPanel(state.sections, state.section?.id, everything = true, { act.choose(it); choosing = false }) { choosing = false }
    if (adding) BottomPanel({ adding = false }) {
        PanelTitle(stringResource(R.string.students_add))
        Column {
            WorkRow(painterResource(UiR.drawable.ic_add), stringResource(R.string.student_add_one), stringResource(R.string.student_add_one_detail)) { adding = false; act.add() }
            WorkRow(painterResource(UiR.drawable.ic_table), stringResource(R.string.student_add_many), stringResource(R.string.student_add_many_detail)) { adding = false; act.fromExcel() }
        }
        CancelButton { adding = false }
    }
}

/** Blue while it leaves something out, so that nobody misses that the list is not the whole school. */
@Composable
private fun ClassFilter(section: Section?, onClick: () -> Unit) {
    val label = stringResource(R.string.students_class)
    val chosen = section?.label ?: stringResource(R.string.students_all_classes)
    Surface(
        onClick, Modifier.fillMaxWidth().semantics { contentDescription = "$label: $chosen" }, shape = MaterialTheme.shapes.small,
        color = if (section == null) Color.White else RegisterColors.LightBlue, contentColor = RegisterColors.Ink, border = BorderStroke(1.5.dp, if (section == null) RegisterColors.ControlBorder else RegisterColors.Blue),
    ) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Text(label, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyLarge)
            Text(chosen, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Icon(painterResource(UiR.drawable.ic_chevron), contentDescription = null, Modifier.size(18.dp).rotate(if (LocalLayoutDirection.current == LayoutDirection.Rtl) -90f else 90f), tint = RegisterColors.Blue)
        }
    }
}

@Composable
private fun StudentLines(state: StudentsState, shown: List<StudentSummary>, act: StudentsActions, modifier: Modifier) = LazyColumn(modifier) {
    val inClass = state.section != null || state.byClass
    val line: LazyListScope.(List<StudentSummary>) -> Unit = { rows -> items(rows, key = { it.id }) { Line(it, inClass, it.id in state.waiting) { act.open(it.id) } } }
    if (state.byClass) shown.groupBy { it.sectionId }.forEach { (id, rows) ->
        item(key = "class $id") { ClassTitle(rows) }
        line(rows)
    } else line(shown)
    if (state.failure != null) item {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Problem(state.failure)
            SecondaryButton(stringResource(R.string.students_more), act.retry, Modifier.fillMaxWidth(), enabled = !state.loading)
        }
    } else if (state.more && state.byClass) item(key = "more ${state.opened}") {
        // The next class comes by itself when the end of the list is in sight.
        LaunchedEffect(state.loading) { if (!state.loading) act.more() }
        LoadingState(Modifier.fillMaxWidth().height(72.dp))
    } else if (state.more) item {
        SecondaryButton(stringResource(R.string.students_more), act.more, Modifier.fillMaxWidth().padding(16.dp), enabled = !state.loading)
    }
    if (state.withoutClass > 0) item { WithoutClass(state.withoutClass, Modifier.padding(16.dp)) }
}

@Composable
private fun WithoutClass(count: Int, modifier: Modifier = Modifier) { if (count > 0) Hint(pluralStringResource(R.plurals.students_without_class, count, count), modifier) }

@Composable
private fun ClassTitle(rows: List<StudentSummary>) = Row(Modifier.fillMaxWidth().background(RegisterColors.Ground).padding(horizontal = 16.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(rows.first().run { sectionLabel(className, sectionName) }, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
    Text(pluralStringResource(R.plurals.student_count, rows.size, rows.size), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun Line(s: StudentSummary, inClass: Boolean, waiting: Boolean, onClick: () -> Unit) {
    val problem = if (s.whatsappNumberMasked.isBlank()) R.string.student_no_number else if (s.unreachable) R.string.student_not_agreed else null
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).then(if (inClass) Modifier.marginLine(46.dp) else Modifier).heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
        if (inClass) Text(s.rollNo?.toString() ?: "–", Modifier.width(46.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall)
        Column(Modifier.weight(1f).padding(start = if (inClass) 12.dp else 16.dp, top = 6.dp, bottom = 6.dp)) {
            Text(s.name, style = MaterialTheme.typography.titleMedium)
            if (!inClass) Hint(stringResource(R.string.students_in, sectionLabel(s.className, s.sectionName), "\u2066${s.admissionNo}\u2069"))
            val father = s.fatherName
            if (problem != null) Text(stringResource(problem), color = RegisterColors.Red, style = MaterialTheme.typography.bodyMedium)
            else if (inClass && father != null) Hint(stringResource(R.string.student_father_is, father))
            if (waiting) Text(stringResource(R.string.student_waiting), color = RegisterColors.Amber, style = MaterialTheme.typography.bodyMedium)
        }
        Icon(painterResource(UiR.drawable.ic_chevron), contentDescription = null, Modifier.padding(horizontal = 14.dp).size(20.dp), tint = RegisterColors.Quiet)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
internal fun SectionPanel(sections: List<Section>, chosen: String?, everything: Boolean, onChoose: (Section?) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    PanelTitle(stringResource(if (everything) R.string.students_show_of else R.string.students_choose_class))
    if (everything) ChoiceButton(stringResource(R.string.students_all_classes), chosen == null, Modifier.fillMaxWidth()) { onChoose(null) }
    ChoiceGrid(sections, { it.id == chosen }, { it.label }, onChoose = onChoose)
    CancelButton(onClose)
}
