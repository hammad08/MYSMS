package com.school.sms.feature.attendance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.SectionDayStatus
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.all
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.notRunning
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.notRunningText
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.theme.RegisterColors
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

/** [known]: the server said today which classes are saved. Without internet only the names of the classes are shown. [year]: today is not in it. */
data class AttendanceTabState(val sections: List<SectionDayStatus>? = null, val known: Boolean = false, val dayOff: Boolean = false, val message: Int? = null, val year: Session? = null)

@HiltViewModel
class AttendanceTabViewModel @Inject constructor(private val store: AttendanceStore, private val sessions: SessionsApi) : ViewModel() {
    private val _state = MutableStateFlow(AttendanceTabState())
    val state: StateFlow<AttendanceTabState> = _state.asStateFlow()

    fun refresh() {
        viewModelScope.launch {
            if (_state.value.sections == null) names().takeIf { it.isNotEmpty() }?.let { list -> _state.update { it.copy(sections = list) } }
            store.upload() // first, so that a class saved just now counts
            when (val r = store.loadDayStatus()) {
                is ApiResult.Success -> {
                    val none = r.value.sections.isEmpty()
                    val year = if (none) (apiCall { sessions.all() } as? ApiResult.Success)?.value?.notRunning(SchoolTime.today()) else null
                    _state.value = AttendanceTabState(r.value.sections, known = true, dayOff = r.value.dayOff, message = R.string.att_no_classes.takeIf { none && year == null }, year = year)
                }
                is ApiResult.Failure -> _state.value = AttendanceTabState(names(), message = if (r.error == ApiFailure.Offline) R.string.tab_offline else UiR.string.ui_unexpected)
            }
        }
    }

    private suspend fun names() = store.sections().map { SectionDayStatus(it.sectionId, it.className, it.sectionName, saved = false, counts = null) }
}

@Composable
fun AttendanceTabRoute(go: (String) -> Unit, onBack: () -> Unit) {
    val model = hiltViewModel<AttendanceTabViewModel>()
    val state by model.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        model.refresh()
        onPauseOrDispose { }
    }
    AttendanceTabScreen(state, go, onBack)
}

@Composable
fun AttendanceTabScreen(state: AttendanceTabState, go: (String) -> Unit, onBack: () -> Unit, today: LocalDate = SchoolTime.today()) = Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
    SchoolTopAppBar(stringResource(R.string.att_title), onNavigateBack = onBack, subtitle = SchoolTime.shortDate(today, LocalConfiguration.current.locales[0]))
    PageBody {
        val sections = state.sections
        if (sections == null) LoadingState(Modifier.weight(1f)) else LazyColumn(Modifier.weight(1f).navigationBarsPadding()) {
            item {
                if (state.dayOff) Note(stringResource(R.string.att_day_off), RegisterColors.Quiet)
                else if (state.year != null) Note(notRunningText(state.year, today), RegisterColors.Amber)
                else PrimaryButton(stringResource(R.string.scan_title), { go(Route.Scanner.pattern) }, Modifier.fillMaxWidth().padding(16.dp))
            }
            state.message?.let { item { Note(messageText(it), if (sections.isEmpty()) RegisterColors.Quiet else RegisterColors.Amber) } }
            if (sections.isNotEmpty()) item { Heading(stringResource(R.string.tab_by_hand)) }
            items(sections, key = { it.sectionId }) { s ->
                val counts = s.counts
                val detail = when {
                    !state.known || state.dayOff -> null
                    !s.saved -> stringResource(R.string.tab_not_marked)
                    counts == null || counts.absent == 0 -> stringResource(R.string.tab_all_here)
                    else -> pluralStringResource(R.plurals.tab_absent, counts.absent, counts.absent)
                }
                PageRow(sectionLabel(s.className, s.sectionName), detail, alert = state.known && !state.dayOff && !s.saved, onClick = { go(Route.AttendanceTake.path(s.sectionId)) })
            }
            item {
                Heading(stringResource(R.string.tab_earlier))
                PageRow(stringResource(R.string.rep_title), stringResource(R.string.tab_history_detail), onClick = { go(Route.AttendanceReports.pattern) })
            }
        }
    }
}

@Composable
private fun Note(text: String, color: Color) = Text(text, Modifier.padding(16.dp), color = color, style = MaterialTheme.typography.bodyLarge)
