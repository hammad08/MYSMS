package com.school.sms.feature.attendance

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.AttendanceStore
import com.school.sms.core.database.Card
import com.school.sms.core.database.ScanAnswer
import com.school.sms.core.database.SectionRow
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

/** One child whose card was read since the scanner was opened. */
data class ScannedChild(val studentId: String, val name: String?, val section: SectionRow?, val status: AttendanceStatus)

/** One class after scanning. [arriving]: most of its cards are still missing, so nobody should be made absent by one tap. */
data class ScannedClass(val section: SectionRow, val rows: List<MarkRow>, val arriving: Boolean, val saved: Boolean = false) {
    val here get() = rows.count { it.choice == AttendanceStatus.PRESENT || it.choice == AttendanceStatus.LATE }
    val absent get() = rows.filter { it.choice == AttendanceStatus.ABSENT }.map { it.child.name }
}

data class CardsState(
    /** Null until the phone knows them. */
    val sections: List<SectionRow>? = null,
    val date: LocalDate = SchoolTime.today(),
    val dayOff: Boolean = false,
    val last: ScanAnswer? = null,
    /** The newest first. */
    val scanned: List<ScannedChild> = emptyList(),
    val checking: Boolean = false,
    /** Null while they are read. */
    val classes: List<ScannedClass>? = null,
    /** The class that is being saved. */
    val busy: String? = null,
    @StringRes val empty: Int? = null,
)

/** Scans cards of every class the person may mark, for today. Which class it is stands on the card. */
@HiltViewModel
class CardsViewModel @Inject constructor(private val store: AttendanceStore) : ViewModel() {
    private val _state = MutableStateFlow(CardsState())
    val state: StateFlow<CardsState> = _state.asStateFlow()
    private val cards = Mutex()
    /** Saved from this screen: they stay in the list with a tick. */
    private val saved = mutableSetOf<String>()

    init {
        viewModelScope.launch {
            val known = store.sections()
            if (known.isNotEmpty()) _state.update { it.copy(sections = known) }
            val answer = store.loadDayStatus()
            val sections = store.sections()
            _state.update {
                it.copy(
                    sections = sections, dayOff = (answer as? ApiResult.Success)?.value?.dayOff == true,
                    empty = when {
                        sections.isNotEmpty() -> null
                        answer is ApiResult.Failure -> if (answer.error == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected
                        else -> R.string.att_no_classes
                    },
                )
            }
            store.fetchAhead(sections.map { it.sectionId }, _state.value.date.toString())
        }
    }

    /** A phone may lie overnight with the scanner open: cards always count for the day on which they are shown. */
    fun resumed() {
        val today = SchoolTime.today()
        if (_state.value.date != today) {
            saved.clear()
            _state.update { it.copy(date = today, last = null, scanned = emptyList(), checking = false, classes = null) }
        } else if (_state.value.checking) check()
    }

    /** Cards are handled one after the other, in the order in which the camera saw them. */
    fun card(text: String) {
        if (_state.value.dayOff) return
        viewModelScope.launch {
            cards.withLock {
                resumed()
                val answer = store.scan(text, section = null, _state.value.date.toString(), Instant.now())
                val id = Card.read(text)?.studentId
                val child = if (answer is ScanAnswer.Marked && id != null) ScannedChild(id, answer.name, answer.section, answer.status) else null
                _state.update { s -> s.copy(last = answer, scanned = if (child == null) s.scanned else listOf(child) + s.scanned.filter { it.studentId != id }) }
            }
        }
    }

    fun scanMore() = _state.update { it.copy(checking = false, last = null) }

    /** "Done": the classes with cards today that are not saved yet. */
    fun check() {
        _state.update { it.copy(checking = true) }
        viewModelScope.launch {
            cards.withLock { } // a card is still being read, and the child on it must not be shown as absent
            show()
            val date = _state.value.date.toString()
            // Another phone or the gate may have scanned some of these children.
            val rooms = (_state.value.classes.orEmpty().filterNot { it.saved }.map { it.section.sectionId } + _state.value.scanned.mapNotNull { it.section?.sectionId }).distinct()
            for (room in rooms) if (store.refreshDay(room, date) == ApiFailure.Offline) break
            show()
        }
    }

    private suspend fun show() {
        val date = _state.value.date.toString()
        val classes = _state.value.sections.orEmpty().mapNotNull { section ->
            val day = store.day(section.sectionId, date) ?: return@mapNotNull null
            val done = day.saved || day.saving != null
            val marked = day.children.count { it.known != null || it.waiting != null }
            if (marked == 0 || (done && section.sectionId !in saved)) return@mapNotNull null
            val rows = day.children.map { MarkRow(it, proposed(it, day, scanned = true), joinedLater = joinedLater(it, day)) }
            ScannedClass(section, rows, arriving = !done && marked * 2 < rows.size, saved = done)
        }
        _state.update { it.copy(classes = classes) }
    }

    /** Who was not scanned is absent. The same as "Save attendance" in the list of the class. */
    fun save(section: SectionRow) {
        if (_state.value.busy != null) return
        _state.update { it.copy(busy = section.sectionId) }
        viewModelScope.launch {
            val date = _state.value.date.toString()
            val shown = _state.value.classes?.find { it.section == section }
            if (shown != null && !shown.saved) {
                saved += section.sectionId
                store.save(section.sectionId, date, shown.rows.filter { it.child.known == null && !isKept(it) }.associate { it.child to it.choice }, Instant.now())
            }
            show()
            _state.update { it.copy(busy = null) }
            store.upload()
            show()
        }
    }
}
