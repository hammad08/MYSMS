package com.school.sms.feature.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.AuditLog
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.BottomPanel
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.ChoiceGrid
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PanelTitle
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.CancelButton
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.RegisterColors
import java.time.LocalDate

@Composable
fun AuditScreen(state: AuditUiState, onFilter: (AuditFilter) -> Unit, onMore: () -> Unit, onBack: () -> Unit, today: LocalDate = SchoolTime.today()) {
    val locale = LocalConfiguration.current.locales[0]
    val f = state.filter
    val everyone = stringResource(R.string.log_everyone)
    var panel by remember { mutableStateOf<Int?>(null) }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).navigationBarsPadding()) {
        SchoolTopAppBar(stringResource(R.string.log_title), onNavigateBack = onBack, subtitle = stringResource(R.string.log_subtitle))
        PageBody {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(R.string.log_who to (state.people.find { it.first == f.who }?.second ?: everyone), R.string.log_what to stringResource(f.what.label), R.string.log_when to stringResource(f.period.label)).forEach { (title, value) ->
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(stringResource(title), style = MaterialTheme.typography.labelMedium)
                        ChoiceButton(value, false, Modifier.fillMaxWidth()) { panel = title }
                    }
                }
            }
            HorizontalDivider(color = RegisterColors.Rule)
            when {
                state.entries.isNotEmpty() -> LazyColumn(Modifier.weight(1f)) {
                    byDay(state.entries).forEach { (day, entries) ->
                        item(key = "$day") { Heading(if (day == today) stringResource(R.string.log_today) else SchoolTime.shortDate(day, locale)) }
                        items(entries, key = { it.id }) { Entry(it) }
                    }
                    item {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Problem(state.failure)
                            if (state.more) SecondaryButton(stringResource(R.string.log_more), onMore, Modifier.fillMaxWidth(), enabled = !state.loading)
                            Hint(stringResource(R.string.log_safe))
                        }
                    }
                }
                state.loading -> LoadingState(Modifier.weight(1f))
                state.failure != null -> ErrorState(messageText(state.failure), Modifier.weight(1f), onRetry = onMore)
                else -> Hint(stringResource(R.string.log_empty), Modifier.padding(16.dp))
            }
        }
    }
    val close = { panel = null }
    when (panel) {
        R.string.log_who -> Choose(R.string.log_who, listOf<Pair<String?, String>>(null to everyone) + state.people, { it.first == f.who }, { it.second }, { onFilter(f.copy(who = it.first)) }, close)
        R.string.log_what -> Choose(R.string.log_what, AuditWhat.entries, { it == f.what }, { stringResource(it.label) }, { onFilter(f.copy(what = it)) }, close)
        R.string.log_when -> Choose(R.string.log_when, AuditWhen.entries, { it == f.period }, { stringResource(it.label) }, { onFilter(f.copy(period = it)) }, close)
    }
}

@Composable
private fun <T> Choose(title: Int, options: List<T>, chosen: (T) -> Boolean, label: @Composable (T) -> String, onChoose: (T) -> Unit, onClose: () -> Unit) = BottomPanel(onClose) {
    PanelTitle(stringResource(title))
    ChoiceGrid(options, chosen, label, columns = 2) { onChoose(it); onClose() }
    CancelButton(onClose)
}

@Composable
private fun Entry(entry: AuditLog) {
    val time = SchoolTime.clock(entry.createdAt, LocalConfiguration.current.locales[0])
    val text = stringResource(actionText(entry.action))
    val name = nameOf(entry, stringResource(R.string.list_separator), stringResource(R.string.log_term))
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 9.dp)) {
        Text(if (name == null) text else stringResource(R.string.log_named, text, "\u2068$name\u2069"), style = MaterialTheme.typography.titleMedium)
        Hint(stringResource(R.string.log_by, entry.actorName ?: stringResource(R.string.log_system), time))
        entry.reason?.let { Hint(stringResource(R.string.log_reason, it)) }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}
