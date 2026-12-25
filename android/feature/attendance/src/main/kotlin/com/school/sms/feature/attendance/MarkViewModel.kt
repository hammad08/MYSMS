package com.school.sms.feature.attendance

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.Card
import com.school.sms.core.database.Child
import com.school.sms.core.database.ClassDay
import com.school.sms.core.database.ScanAnswer
import com.school.sms.core.database.SectionRow
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.AttendanceSource
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

/**
 * [open]: no entry and no mark yet, so a card is still expected while scanning. [joinedLater]: the child joined the class after
 * this day was saved. Nothing is missing, and nothing is saved unless staff mark the child.
 */
data class MarkRow(val child: Child, val choice: AttendanceStatus, val open: Boolean = false, val joinedLater: Boolean = false)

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
    val scanning: Boolean = false,
    val canScan: Boolean = false,
    val lastScan: ScanAnswer? = null,
    /** The screen stayed open past midnight with marks that are not saved: they belong to [date], not to today. */
    val dayPassed: Boolean = false,
    /** Attendance of this day was taken already, on the server or on this phone. */
    val taken: Boolean = false,
    /** Number of entries that the school already has and that would change; the reason is asked while this is above zero. */
    val askReasonFor: Int = 0,
    @StringRes val message: Int? = null,
    @StringRes val empty: Int? = null,
)

/** What a child is shown as before staff touch anything. [scanned]: staff scanned cards for this class just now. */
internal fun proposed(child: Child, day: ClassDay, scanned: Boolean = false): AttendanceStatus = child.waiting?.status ?: child.known?.status
    ?: child.without?.proposed?.takeIf { day.saved }
    // Cards were scanned but the day is not saved: who was not scanned did not come.
    ?: if (!day.saved && (scanned || day.children.any { it.known != null || it.waiting?.source == AttendanceSource.QR })) AttendanceStatus.ABSENT else AttendanceStatus.PRESENT

/** Only for a child whom nobody marked here. */
internal fun joinedLater(child: Child, day: ClassDay) = day.saved && child.known == null && child.waiting == null && child.without != null && child.without!!.proposed == null

internal fun isKept(row: MarkRow): Boolean = row.joinedLater || with(row.child) {
    if (waiting != null) waiting!!.problem == null && waiting!!.status == row.choice else known?.status == row.choice
}

internal fun saveState(rows: List<MarkRow>, day: ClassDay): SaveState {
    val waiting = rows.mapNotNull { it.child.waiting }.filter { it.problem == null }
    // Scanned cards are kept at once, but the day is taken only when staff save it.
    val byHand = waiting.filter { it.source == AttendanceSource.MANUAL }
    val corrected = rows.mapNotNull { it.child.correction }
    return when {
        rows.all { it.joinedLater } || (!day.saved && day.saving == null && byHand.isEmpty()) || !rows.all(::isKept) -> SaveState.NotSaved
        day.saving != null || waiting.isNotEmpty() || corrected.isNotEmpty() ->
            SaveState.OnPhone(day.saving ?: (byHand.ifEmpty { waiting }.map { it.recordedAt } + corrected.map { it.at }).maxOf(Instant::parse).toString())
        else -> SaveState.OnServer(rows.mapNotNull { it.child.known }.maxOf { Instant.parse(it.changedAt ?: it.markedAt) }.toString())
    }
}

@HiltViewModel
class MarkViewModel @Inject constructor(private val store: AttendanceStore, private val saved: SavedStateHandle) : ViewModel() {
    private val _state = MutableStateFlow(MarkUiState())
    val state: StateFlow<MarkUiState> = _state.asStateFlow()
    private var day: ClassDay? = null
    private var loading: Job? = null
    /** What the phone knows of the class is not on the screen yet. */
    private var opening = false
    /** Counts how often a class was opened: work that began before belongs to another screen, even if the class is the same. */
    private var openings = 0

    /** What the person tapped and has not saved. Kept when Android closes the app in the background. */
    private var marks: Map<String, AttendanceStatus>
        get() = saved.get<HashMap<String, String>>(MARKS).orEmpty().mapValues { (_, v) -> AttendanceStatus.valueOf(v) }
        set(value) { saved[MARKS] = HashMap(value.mapValues { it.value.name }) }

    private val cards = Mutex()
    private var scanning: Boolean
        get() = saved[SCANNING] ?: false
        set(value) { saved[SCANNING] = value }
    private var scanned: Boolean
        get() = saved[SCANNED] ?: false
        set(value) { saved[SCANNED] = value }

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

    /** A phone may lie overnight with the class open. The next morning must not go into yesterday. */
    fun resumed() {
        if (!opening) checkDay() // else it is checked as soon as the class is shown
    }

    /** True when the class was opened again for the new day. */
    private fun checkDay(): Boolean {
        val s = _state.value
        val today = SchoolTime.today()
        val openedOn = saved.get<String>(OPENED_ON)
        if (s.section == null || openedOn == null || openedOn == today.toString()) return false
        if (s.touched || marks.isNotEmpty() || s.busy || s.date.toString() != openedOn) {
            scanning = false
            _state.update { it.copy(scanning = false, canScan = s.date == today, dayPassed = s.date.toString() == openedOn) }
            return false
        }
        open(s.section, today)
        return true
    }

    fun choose(show: Boolean) = _state.update { it.copy(choosing = show) }

    fun open(section: SectionRow, date: LocalDate) = open(section, date, keepMarks = false)

    private fun open(section: SectionRow, date: LocalDate, keepMarks: Boolean) {
        val today = date == SchoolTime.today()
        if (!keepMarks) {
            if (!today) scanning = false
            marks = emptyMap()
            scanned = scanning
        }
        saved[SECTION] = section.sectionId
        saved[DATE] = date.toString()
        // Android may have closed the app overnight: the day on which the person opened the class still counts.
        if (!keepMarks || saved.get<String>(OPENED_ON) == null) saved[OPENED_ON] = SchoolTime.today().toString()
        day = null
        opening = true
        openings++
        _state.update { MarkUiState(sections = it.sections, section = section, date = date, scanning = scanning && today, canScan = today) }
        loading?.cancel()
        loading = viewModelScope.launch {
            show(section, date) // what the phone knows comes at once
            opening = false
            if (checkDay()) return@launch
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
        val rows = d.children.map { MarkRow(it, m[it.studentId] ?: proposed(it, d, scanned), open = it.known == null && (it.waiting == null || it.waiting!!.problem != null) && it.studentId !in m, joinedLater = it.studentId !in m && joinedLater(it, d)) }
        val save = saveState(rows, d)
        _state.update { it.copy(rows = rows, taken = d.saved || d.saving != null, touched = m.isNotEmpty() || (scanned && save == SaveState.NotSaved), save = save) }
    }

    /** For the screen that opens with the camera. Only the first time: after going back to the list the camera stays off. */
    fun startScanning() {
        if (saved.get<Boolean>(SCANNING) == null) scan(true)
    }

    fun scan(on: Boolean) {
        scanning = on
        if (on) scanned = true
        _state.update { it.copy(scanning = on, lastScan = null) }
        render()
    }

    /** Cards are handled one after the other, in the order in which the camera saw them. */
    fun card(text: String) {
        val section = _state.value.section ?: return
        if (_state.value.dayOff || !_state.value.canScan) return
        viewModelScope.launch {
            cards.withLock {
                val answer = store.scan(text, section.sectionId, _state.value.date.toString(), Instant.now())
                // The card counts, not what was tapped before it and not saved: the child is here.
                val here = answer is ScanAnswer.Marked || (answer is ScanAnswer.Already && (answer.status == AttendanceStatus.PRESENT || answer.status == AttendanceStatus.LATE))
                if (here && _state.value.section == section) Card.read(text)?.let { marks = marks - it.studentId }
                show(section, _state.value.date)
                if (_state.value.section == section) _state.update { it.copy(lastScan = answer) }
            }
        }
    }

    /** The child is here but forgot the card. Saved with the rest of the class. */
    fun present(studentId: String) {
        marks = marks + (studentId to AttendanceStatus.PRESENT)
        render()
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
        val mine = openings
        if (cards.isLocked) { // a card is still being read, and the child on it must not be saved as absent
            _state.update { it.copy(busy = true, askReasonFor = 0, message = null) }
            viewModelScope.launch {
                cards.withLock { }
                if (openings != mine) return@launch // left without saving
                _state.update { it.copy(busy = false) }
                save(reason, then)
            }
            return
        }
        val changes = s.rows.filter { !isKept(it) && it.child.known != null && it.child.known!!.status != it.choice }
        if (changes.isNotEmpty() && reason == null) {
            _state.update { it.copy(askReasonFor = changes.size) }
            return
        }
        _state.update { it.copy(busy = true, askReasonFor = 0, message = null) }
        viewModelScope.launch {
            val date = s.date.toString()
            // Back to what the school already has: the other entry on this phone is no longer wanted.
            cards.withLock {
                s.rows.filter { !isKept(it) && it.child.known?.status == it.choice }.forEach { r -> r.child.waiting?.let { store.dismiss(it) } }
                val fresh = s.rows.filter { it.child.known == null && !isKept(it) }
                store.save(section.sectionId, date, fresh.associate { it.child to it.choice }, Instant.now())
                if (openings == mine) marks = marks.filterKeys { id -> changes.any { it.child.studentId == id } }
            }

            for (c in changes) {
                store.change(c.child, c.choice, reason!!.trim())
                if (openings == mine) marks = marks - c.child.studentId
            }
            show(section, s.date)
            if (openings == mine) {
                _state.update { it.copy(busy = false) }
                then()
            }
            // The entries are safe on the phone. Uploading now only shows the result sooner; the scheduled upload does the rest.
            store.upload()
            show(section, s.date)
            val refused = store.corrections.first().any { c -> c.problem != null && changes.any { it.child.known!!.entryId == c.entryId } }
            if (refused && openings == mine) _state.update { it.copy(message = R.string.att_change_refused) }
        }
    }

    private fun messageFor(e: ApiFailure) = if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected

    private companion object {
        const val MARKS = "marks"
        const val SECTION = "section"
        const val DATE = "date"
        const val OPENED_ON = "openedOn"
        const val SCANNING = "scanning"
        const val SCANNED = "scanned"
    }
}
