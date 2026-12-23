package com.school.sms.feature.students

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.HeaderButton
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolSearchBar
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors

class StudentsActions(val search: (String) -> Unit, val choose: (Section?) -> Unit, val more: () -> Unit, val open: (String) -> Unit, val add: () -> Unit, val retry: () -> Unit, val fromExcel: () -> Unit = {})

private val Section.label get() = sectionLabel(className, name)

@Composable
fun StudentsScreen(state: StudentsState, admin: Boolean, act: StudentsActions, onBack: () -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    var onlyUnreachable by rememberSaveable(state.section?.id) { mutableStateOf(false) }
    val unreachable = if (state.section == null) 0 else state.rows.count { it.unreachable }
    val shown = if (onlyUnreachable && unreachable > 0) state.shown.filter { it.unreachable } else state.shown
    val count = pluralStringResource(R.plurals.student_count, state.total, state.total)
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding()) {
        SchoolTopAppBar(
            stringResource(R.string.students_title), onNavigateBack = onBack,
            subtitle = if (state.rows.isEmpty() && state.loading) state.section?.label ?: " " else state.section?.let { stringResource(R.string.students_in, it.label, count) } ?: count,
            actions = { if (state.sections.size > 1) HeaderButton({ choosing = true }, Modifier.padding(end = 12.dp)) { Text(stringResource(R.string.students_class), style = MaterialTheme.typography.titleSmall) } },
        )
        PageBody {
            Column(Modifier.fillMaxWidth().background(RegisterColors.Ground).padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SchoolSearchBar(state.query, act.search, placeholder = stringResource(R.string.students_search))
                if (unreachable > 0) Surface({ onlyUnreachable = !onlyUnreachable }, Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small, color = RegisterColors.LightAmber, contentColor = RegisterColors.Amber) {
                    Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 14.dp, vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        Text(pluralStringResource(R.plurals.students_unreachable, unreachable, unreachable), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                        Text(stringResource(if (onlyUnreachable) R.string.students_show_all else R.string.students_show), textDecoration = TextDecoration.Underline, style = MaterialTheme.typography.titleSmall)
                    }
                }
            }
            HorizontalDivider(color = RegisterColors.Rule)
            when {
                shown.isNotEmpty() -> LazyColumn(Modifier.weight(1f).then(if (state.section != null) Modifier.marginLine(46.dp) else Modifier)) {
                    items(shown, key = { it.id }) { Line(it, state.section != null) { act.open(it.id) } }
                    if (state.more || state.failure != null) item {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Problem(state.failure)
                            SecondaryButton(stringResource(R.string.students_more), if (state.failure != null) act.retry else act.more, Modifier.fillMaxWidth(), enabled = !state.loading)
                        }
                    }
                }
                state.loading -> LoadingState(Modifier.weight(1f))
                state.failure != null -> ErrorState(messageText(state.failure), Modifier.weight(1f), onRetry = act.retry)
                else -> Column(Modifier.weight(1f).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    val searched = state.query.isNotBlank()
                    Hint(stringResource(if (searched) R.string.students_no_match else if (state.sections.isEmpty() && !admin) R.string.students_no_class else R.string.students_none))
                    if (searched && state.section != null && state.sections.size > 1) SecondaryButton(stringResource(R.string.students_search_all), { act.choose(null) }, Modifier.fillMaxWidth())
                }
            }
            if (admin) {
                HorizontalDivider(color = RegisterColors.Rule)
                Row(Modifier.navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    SecondaryButton(stringResource(R.string.import_short), act.fromExcel, Modifier.heightIn(min = 54.dp))
                    PrimaryButton(stringResource(R.string.student_add), act.add, Modifier.weight(1f))
                }
            }
        }
    }
    if (choosing) SectionPanel(state.sections, state.section?.id, everything = true, { act.choose(it); choosing = false }) { choosing = false }
}

@Composable
private fun Line(s: StudentSummary, inClass: Boolean, onClick: () -> Unit) {
    val amber = s.unreachable
    val detail = when {
        s.whatsappNumberMasked.isBlank() -> stringResource(R.string.student_no_number)
        amber -> stringResource(R.string.student_not_agreed)
        else -> null
    }
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = 64.dp), verticalAlignment = Alignment.CenterVertically) {
        if (inClass) Text(s.rollNo?.toString() ?: "–", Modifier.width(46.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall)
        Column(Modifier.weight(1f).padding(start = if (inClass) 12.dp else 16.dp, top = 6.dp, bottom = 6.dp)) {
            Text(s.name, style = MaterialTheme.typography.titleMedium)
            if (!inClass) Hint(sectionLabel(s.className, s.sectionName))
            if (detail != null) Text(detail, color = RegisterColors.Amber, style = MaterialTheme.typography.bodyMedium)
        }
        Text("\u2066${s.admissionNo}\u2069", Modifier.padding(start = 8.dp, end = 16.dp), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
internal fun SectionPanel(sections: List<Section>, chosen: String?, everything: Boolean, onChoose: (Section?) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    PanelTitle(stringResource(R.string.students_choose_class))
    if (everything) ChoiceButton(stringResource(R.string.students_all_classes), chosen == null, Modifier.fillMaxWidth()) { onChoose(null) }
    ChoiceGrid(sections, { it.id == chosen }, { it.label }, onChoose = onChoose)
    CancelButton(onClose)
}
