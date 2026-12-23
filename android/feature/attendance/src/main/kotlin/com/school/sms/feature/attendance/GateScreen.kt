package com.school.sms.feature.attendance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.ScanAnswer
import com.school.sms.core.database.WaitingEntry
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.HeaderButton
import com.school.sms.core.ui.components.LanguageSwitch
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import javax.inject.Inject

@HiltViewModel
class GateViewModel @Inject constructor(private val store: AttendanceStore) : ViewModel() {
    private val _last = MutableStateFlow<ScanAnswer?>(null)
    val last: StateFlow<ScanAnswer?> = _last.asStateFlow()
    val waiting: StateFlow<List<WaitingEntry>> = store.waiting.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())
    private val cards = Mutex()

    fun card(text: String) {
        viewModelScope.launch {
            cards.withLock {
                val now = Instant.now()
                _last.value = store.scan(text, section = null, SchoolTime.today(now).toString(), now)
            }
        }
    }

    /** The gate cannot do anything about them: the class teacher sees these children as not scanned. */
    fun clearProblems() {
        viewModelScope.launch { waiting.value.filter { it.problem != null }.forEach { store.dismiss(it) } }
    }
}

/** The phone at the school gate: it scans and does nothing else. */
@Composable
fun GateScreen(last: ScanAnswer?, waiting: List<WaitingEntry>, camera: CardCamera, onCard: (String) -> Unit, onClearProblems: () -> Unit, onSignOut: () -> Unit, onLanguage: (String) -> Unit) {
    val problems = waiting.count { it.problem != null }
    val queued = waiting.size - problems
    Column(Modifier.fillMaxSize().background(Night).statusBarsPadding()) {
        Row(Modifier.heightIn(min = 64.dp).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.scan_title), Modifier.weight(1f).semantics { heading() }, color = Color.White, style = MaterialTheme.typography.headlineSmall)
            LanguageSwitch(onLanguage)
            HeaderButton(onSignOut) { Text(stringResource(R.string.gate_sign_out), style = MaterialTheme.typography.titleSmall) }
        }
        CameraWithAnswer(camera, onCard, last)
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(
                if (queued == 0) stringResource(R.string.gate_all_sent) else pluralStringResource(R.plurals.gate_waiting, queued, queued),
                color = NightQuiet, style = MaterialTheme.typography.bodyMedium,
            )
            if (problems > 0) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(pluralStringResource(R.plurals.gate_problems, problems, problems), Modifier.weight(1f), color = Color(0xFFFFC9D2), style = MaterialTheme.typography.bodyMedium)
                    TextButton(onClearProblems) { Text(stringResource(R.string.gate_ok), color = Color.White) }
                }
            }
        }
    }
}
