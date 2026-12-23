package com.school.sms.feature.attendance

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.Child
import com.school.sms.core.database.ClassDay
import com.school.sms.core.database.SectionRow
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

data class MarkRow(val child: Child, val choice: AttendanceStatus)

sealed interface SaveState {
    data object NotSaved : SaveState
    data class OnPhone(val at: String) : SaveState
    data class OnServer(val at: String) : SaveState
}

data class MarkUiState(
    val sections: List<SectionRow> = emptyList(),
    val section: SectionRow? = null,
    val date: LocalDate = SchoolTime.today(),
    val today: LocalDate = SchoolTime.today(),
    val choosing: Boolean = false,
    val loading: Boolean = true,
    val rows: List<MarkRow> = emptyList(),
    val save: SaveState = SaveState.NotSaved,
    /** The person changed something that is not saved. */
    val touched: Boolean = false,
    val dayOff: Boolean = false,
    val busy: Boolean = false,
    /** Number of entries that the school already has and that would change; the reason is asked while this is above zero. */
    val askReasonFor: Int = 0,
    @StringRes val message: Int? = null,
    @StringRes val empty: Int? = null,
)

/** What a child is shown as before staff touch anything. */
internal fun proposed(child: Child, day: ClassDay): AttendanceStatus = child.waiting?.status ?: child.known?.status
    // Cards were scanned but the day is not saved: who was not scanned did not come.
    ?: if (!day.saved && day.children.any { it.known != null }) AttendanceStatus.ABSENT else AttendanceStatus.PRESENT

internal fun isKept(row: MarkRow): Boolean = with(row.child) {
    if (waiting != null) waiting!!.problem == null && waiting!!.status == row.choice else known?.status == row.choice
}

internal fun saveState(rows: List<MarkRow>, day: ClassDay): SaveState {
    val waiting = rows.mapNotNull { it.child.waiting }.filter { it.problem == null }
    return when {
        rows.isEmpty() || (!day.saved && waiting.isEmpty()) || !rows.all(::isKept) -> SaveState.NotSaved
        waiting.isNotEmpty() -> SaveState.OnPhone(waiting.maxOf { Instant.parse(it.recordedAt) }.toString())
        else -> SaveState.OnServer(rows.mapNotNull { it.child.known }.maxOf { Instant.parse(it.markedAt) }.toString())
    }
}

@HiltViewModel
class MarkViewModel @Inject constructor(private val store: AttendanceStore, private val saved: SavedStateHandle) : ViewModel() {
    private val _state = MutableStateFlow(MarkUiState())
    val state: StateFlow<MarkUiState> = _state.asStateFlow()
    private var day: ClassDay? = null
    private var loading: Job? = null

    /** What the person tapped and has not saved. Kept when Android closes the app in the background. */
    private var marks: Map<String, AttendanceStatus>
        get() = saved.get<HashMap<String, String>>(MARKS).orEmpty().mapValues { (_, v) -> AttendanceStatus.valueOf(v) }
        set(value) { saved[MARKS] = HashMap(value.mapValues { it.value.name }) }

    init {
        viewModelScope.launch {
            var sections = store.sections()
            if (sections.isEmpty()) {
                val r = store.loadDayStatus()
                sections = store.sections()
                if (sections.isEmpty()) {
                    val why = if (r is ApiResult.Failure) messageFor(r.error) else R.string.att_no_classes
                    _state.update { it.copy(loading = false, empty = why) }
                    return@launch
                }
            }
            val section = sections.find { it.sectionId == saved.get<String>(SECTION) } ?: sections.singleOrNull()
            val date = saved.get<String>(DATE)?.let(LocalDate::parse) ?: SchoolTime.today()
            _state.update { it.copy(sections = sections, choosing = section == null, loading = section != null, date = date) }
            if (section != null) open(section, date, keepMarks = true)
        }
    }

    fun choose(show: Boolean) = _state.update { it.copy(choosing = show) }

    fun open(section: SectionRow, date: LocalDate) = open(section, date, keepMarks = false)

    private fun open(section: SectionRow, date: LocalDate, keepMarks: Boolean) {
        if (!keepMarks) marks = emptyMap()
        saved[SECTION] = section.sectionId
        saved[DATE] = date.toString()
        day = null
        _state.update { MarkUiState(sections = it.sections, section = section, date = date) }
        loading?.cancel()
        loading = viewModelScope.launch {
            show(section, date) // what the phone knows comes at once
            val failure = store.refreshDay(section.sectionId, date.toString())
            val status = if (failure == null) store.loadDayStatus(date.toString()) else null
            show(section, date)
            _state.update {
                it.copy(
                    loading = false, dayOff = (status as? ApiResult.Success)?.value?.dayOff == true,
                    empty = when {
                        it.rows.isNotEmpty() -> null
                        failure == null -> R.string.att_empty
                        failure == ApiFailure.Offline -> R.string.att_no_list
                        else -> messageFor(failure)
                    },
                )
            }
        }
    }

    private suspend fun show(section: SectionRow, date: LocalDate) {
        val d = store.day(section.sectionId, date.toString()) ?: return
        // The class may have been changed while the phone was reading.
        if (_state.value.section?.sectionId != section.sectionId || _state.value.date != date) return
        day = d
        render()
        _state.update { it.copy(loading = false) }
    }

    private fun render() {
        val d = day ?: return
        val m = marks
        val rows = d.children.map { MarkRow(it, m[it.studentId] ?: proposed(it, d)) }
        _state.update { it.copy(rows = rows, touched = m.isNotEmpty(), save = saveState(rows, d)) }
    }

    /** Tapping the status that is on takes it off: present again. */
    fun mark(studentId: String, status: AttendanceStatus) {
        val row = _state.value.rows.find { it.child.studentId == studentId } ?: return
        if (_state.value.busy) return
        val choice = if (row.choice == status) AttendanceStatus.PRESENT else status
        marks = if (isKept(MarkRow(row.child, choice))) marks - studentId else marks + (studentId to choice)
        _state.update { it.copy(message = null) }
        render()
    }

    fun cancelReason() = _state.update { it.copy(askReasonFor = 0) }

    /** [then] runs when everything on the screen is saved. */
    fun save(reason: String? = null, then: () -> Unit = {}) {
        val s = _state.value
        val section = s.section ?: return
        if (s.busy || s.dayOff || s.rows.isEmpty()) return
        val changes = s.rows.filter { !isKept(it) && it.child.known != null && it.child.known!!.status != it.choice }
        if (changes.isNotEmpty() && reason == null) {
            _state.update { it.copy(askReasonFor = changes.size) }
            return
        }
        _state.update { it.copy(busy = true, askReasonFor = 0, message = null) }
        viewModelScope.launch {
            val date = s.date.toString()
            // Back to what the school already has: the other entry on this phone is no longer wanted.
            s.rows.filter { !isKept(it) && it.child.known?.status == it.choice }.forEach { r -> r.child.waiting?.let { store.dismiss(it) } }
            var fresh = s.rows.filter { it.child.known == null && !isKept(it) }
            // Everyone was scanned: one entry that repeats what is known tells the server that the day is saved.
            if (fresh.isEmpty() && day?.saved == false && s.rows.none { it.child.waiting?.problem == null && it.child.waiting != null }) fresh = (s.rows - changes.toSet()).take(1)
            if (fresh.isNotEmpty()) store.save(section.sectionId, date, fresh.associate { it.child to it.choice }, Instant.now())
            marks = marks.filterKeys { id -> changes.any { it.child.studentId == id } }

            var failure: ApiFailure? = null
            for (c in changes) {
                val f = store.correct(c.child.known!!.entryId, c.choice, reason!!.trim())
                if (f == null) marks = marks - c.child.studentId else failure = f
                if (f == ApiFailure.Offline) break
            }
            if (changes.isNotEmpty() && failure != ApiFailure.Offline) store.refreshDay(section.sectionId, date)
            show(section, s.date)
            _state.update { it.copy(busy = false, message = failure?.let { f -> if (f == ApiFailure.Offline) R.string.att_change_offline else R.string.att_change_refused }) }
            if (failure == null) then()
            // The entries are safe on the phone. Uploading now only shows the result sooner; the scheduled upload does the rest.
            store.upload()
            show(section, s.date)
        }
    }

    private fun messageFor(e: ApiFailure) = if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected

    private companion object {
        const val MARKS = "marks"
        const val SECTION = "section"
        const val DATE = "date"
    }
}
