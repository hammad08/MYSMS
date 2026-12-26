package com.school.sms.feature.attendance

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.Correction
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.DiaryStore
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.MarksStore
import com.school.sms.core.database.SendStep
import com.school.sms.core.database.SendsStore
import com.school.sms.core.database.SetupStep
import com.school.sms.core.database.SetupStore
import com.school.sms.core.database.StudentStep
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.database.Uploads
import com.school.sms.core.database.WaitingEntry
import com.school.sms.core.database.needsPerson
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.AttendanceConflict
import com.school.sms.core.network.api.AttendanceStatus
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class WaitingUiState(
    val waiting: List<WaitingEntry> = emptyList(),
    val problems: List<WaitingEntry> = emptyList(),
    val corrections: List<Correction> = emptyList(),
    val marks: List<MarkChange> = emptyList(),
    val homework: List<DiaryChange> = emptyList(),
    val students: List<StudentStep> = emptyList(),
    val setup: List<SetupStep> = emptyList(),
    val sends: List<SendStep> = emptyList(),
    /** Null while unknown: loading, or no internet. */
    val twice: List<AttendanceConflict>? = null,
    val twiceFailed: Boolean = false,
    val busy: Boolean = false,
    @StringRes val message: Int? = null,
) {
    val waitingCount get() = waiting.size + corrections.count { it.problem == null } + marks.count { it.state == ChangeState.WAITING } + homework.count { it.state == ChangeState.WAITING } + students.count { it.state == ChangeState.WAITING } + setup.count { it.state == ChangeState.WAITING } + sends.count { it.state == ChangeState.WAITING }
    val problemCount get() = problems.size + corrections.count { it.problem != null } + marks.count { it.needsPerson } + homework.count { it.needsPerson } + students.count { it.needsPerson } + setup.count { it.needsPerson } + sends.count { it.needsPerson }
}

@HiltViewModel
class WaitingViewModel @Inject constructor(private val store: AttendanceStore, private val marks: MarksStore, private val diary: DiaryStore, private val students: StudentsStore, private val setup: SetupStore, private val sends: SendsStore, private val uploads: Uploads) : ViewModel() {
    private val online = MutableStateFlow(WaitingUiState())
    val state: StateFlow<WaitingUiState> = combine(store.waiting, store.corrections, marks.changes, diary.changes, online) { rows, corrections, marks, homework, s ->
        s.copy(waiting = rows.filter { it.problem == null }, problems = rows.filter { it.problem != null }, corrections = corrections, marks = marks, homework = homework)
    }.combine(students.steps) { s, steps -> s.copy(students = steps) }.combine(setup.steps) { s, steps -> s.copy(setup = steps) }.combine(sends.steps) { s, steps -> s.copy(sends = steps) }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), WaitingUiState())

    fun refresh() {
        viewModelScope.launch {
            uploads.upload()
            load()
        }
    }

    private suspend fun load() {
        val r = store.markedTwice()
        online.update { if (r is ApiResult.Success) it.copy(twice = r.value.data, twiceFailed = false) else it.copy(twiceFailed = true) }
    }

    /** Keeping the first entry is also a decision: it closes the case for everybody. */
    fun settle(conflict: AttendanceConflict, status: AttendanceStatus) {
        if (online.value.busy) return
        online.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val reason = if (status == conflict.kept.status) "Marked twice: first entry kept" else "Marked twice: second entry used"
            val failure = store.correct(conflict.kept.id, status, reason)
            load()
            online.update { it.copy(busy = false, message = R.string.wait_twice_failed.takeIf { failure != null }) }
        }
    }

    fun remove(entry: WaitingEntry) {
        viewModelScope.launch { store.dismiss(entry) }
    }

    fun remove(correction: Correction) { viewModelScope.launch { store.dismiss(correction) } }
    fun drop(change: MarkChange) { viewModelScope.launch { marks.drop(change) } }
    fun insist(change: MarkChange) { viewModelScope.launch { marks.insist(change) } }
    fun drop(change: DiaryChange) { viewModelScope.launch { diary.drop(change) } }
    fun drop(step: StudentStep) { viewModelScope.launch { students.drop(step) } }
    fun drop(step: SetupStep) { viewModelScope.launch { setup.drop(step) } }
    fun drop(step: SendStep) { viewModelScope.launch { sends.drop(step) } }
    fun again(step: SendStep) { viewModelScope.launch { sends.again(step) } }
    fun insist(step: SetupStep) { viewModelScope.launch { setup.insist(step) } }
    fun insist(step: StudentStep) { viewModelScope.launch { students.insist(step) } }
    fun insist(change: DiaryChange) { viewModelScope.launch { diary.insist(change) } }
}
