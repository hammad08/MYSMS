package com.school.sms.feature.exams

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.MarkBox
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.MarkText
import com.school.sms.core.database.MarksStore
import com.school.sms.core.database.Newcomers
import com.school.sms.core.database.needsPerson
import com.school.sms.core.database.with
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.fromPhone
import com.school.sms.core.ui.components.sectionLabel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.math.BigDecimal
import javax.inject.Inject

/** [value] as people write it, for an absent child "0". Without a value the box is empty. */
data class Mark(val value: String?, val absent: Boolean = false)

private fun markOf(text: String): Mark? = when (text) { MarkText.NONE -> null; MarkText.ABSENT -> Mark("0", absent = true); else -> Mark(text) }
private val Mark?.text get() = if (this == null) MarkText.NONE else MarkText.of(value, absent)

/** [waiting]: the mark is on this phone and the school does not have it yet. */
data class MarkLine(val id: String, val name: String, val roll: Int?, val mark: Mark? = null, val waiting: Boolean = false, val student: String = "")

/** [text] with [about] in it. */
data class Note(@StringRes val text: Int, val about: String = "")

private fun entered(typed: String) = Mark(typed.trimEnd('.').ifEmpty { null }?.let(::plain))

data class MarksState(
    val room: String? = null,
    val term: Int = 1,
    val subject: String? = null,
    /** Null while the admin has not set it: then nothing can be entered. */
    val max: String? = null,
    val passMark: Int = 0,
    val locked: Boolean = false,
    /** Null until the first answer. */
    val lines: List<MarkLine>? = null,
    /** The line that the keys write to, and what was typed there; null while its saved mark is untouched. */
    val current: Int? = null,
    val typed: String? = null,
    /** About the last key. */
    val note: Note? = null,
    /** Marks of this phone that the school did not take: a person has to look at them. */
    val problems: List<MarkChange> = emptyList(),
    @StringRes val failure: Int? = null,
) {
    val waiting get() = lines.orEmpty().count { it.waiting }

    /** An emptied box is not done, even before it is left. */
    val done get() = lines.orEmpty().withIndex().count { (i, l) -> l.mark != null && !(i == current && typed == "") }

    /** More than the maximum is typed. It stays to be seen and corrected, and is never saved. */
    val tooMuch get() = max != null && (typed?.trimEnd('.')?.toBigDecimalOrNull() ?: BigDecimal.ZERO) > max.toBigDecimal()
    val open get() = !locked && max != null && !lines.isNullOrEmpty()
}

/**
 * Marks of one subject and class. A mark is kept on the phone as soon as its box is left, with or without internet; there is no save
 * button. [MarksStore] brings it to the school.
 */
@HiltViewModel
class MarksViewModel @Inject constructor(private val exams: ExamsApi, private val sections: SectionsApi, private val store: MarksStore, private val newcomers: Newcomers, handle: SavedStateHandle) : ViewModel() {
    private val section: String = handle["sectionId"]!!
    private val term: Int = handle.get<String>("term")!!.toInt()
    private val subject: String = handle["classSubjectId"]!!
    private val _state = MutableStateFlow(MarksState(term = term))
    val state: StateFlow<MarksState> = _state.asStateFlow()

    /** The school's list as this phone last read it, and what was entered here since. */
    private var sheet: MarksSheet? = null
    private var changes = emptyList<MarkChange>()

    /** On the way into the storage of the phone. */
    private val writing = LinkedHashMap<String, Mark>()
    private var loading: Job? = null

    /** The box that was left by itself because its mark could not get longer; a decimal point still belongs to it. */
    private var leftBySelf: Int? = null

    init {
        viewModelScope.launch {
            store.changes.collect { all ->
                val now = all.filter(::isHere)
                // A mark that has arrived is taken off this phone's list when the school's list has it: read that before it is needed.
                if (changes.any { c -> now.none { it.enrollmentId == c.enrollmentId } }) load()
                changes = now
                render()
            }
        }
    }

    private fun isHere(c: MarkChange) = c.sectionId == section && c.termNo == term && c.classSubjectId == subject

    fun refresh() {
        if (loading?.isActive != true) loading = viewModelScope.launch { load(); render() }
    }

    private suspend fun read() = (_state.value.room ?: sections.getSection(section).let { sectionLabel(it.className, it.name) }) to exams.getMarks(section, term).with(newcomers.of(section))

    private suspend fun load() {
        _state.update { it.copy(failure = null) }
        if (sheet == null) fromPhone { read() }?.let { (room, saved) ->
            _state.update { it.copy(room = room) }
            sheet = saved
            render()
        }
        when (val r = apiCall { read() }) {
            is ApiResult.Success -> {
                _state.update { it.copy(room = r.value.first) }
                sheet = r.value.second
                store.seen(r.value.second)
            }
            is ApiResult.Failure -> _state.update { if (it.lines == null) it.copy(failure = textOf(r.error)) else it }
        }
    }

    private fun render() {
        val sheet = sheet ?: return
        val info = sheet.subjects.find { it.classSubjectId == subject }
        val entries = sheet.entries.filter { it.classSubjectId == subject }.associate { it.enrollmentId to MarkText.of(it.obtained, it.isAbsent) }
        val mine = changes.associateBy { it.enrollmentId }
        _state.update { s ->
            val lines = sheet.students.map { c ->
                val change = mine[c.enrollmentId]
                val text = when (change?.state) {
                    ChangeState.WAITING, ChangeState.SENT -> change.value
                    ChangeState.DIFFERS -> change.theirs.orEmpty()
                    else -> entries[c.enrollmentId].orEmpty()
                }
                val typed = writing[c.enrollmentId]
                MarkLine(c.enrollmentId, c.name, c.rollNo, if (typed != null) typed.takeIf { it.value != null } else markOf(text), typed != null || change?.state == ChangeState.WAITING, c.studentId)
            }
            val next = s.copy(subject = info?.name, max = info?.maxMarks?.let(::plain), passMark = sheet.passMark, locked = sheet.locked, lines = lines, failure = null, problems = changes.filter { it.needsPerson })
            // The first box without a mark is ready to be filled. Later the person's own place is kept.
            val at = if (s.lines == null) lines.indexOfFirst { it.mark == null }.takeIf { it >= 0 } else s.current?.let { i -> lines.indexOfFirst { it.id == s.lines.getOrNull(i)?.id }.takeIf { it >= 0 } }
            if (next.open) next.copy(current = at, typed = s.typed.takeIf { at != null }) else next.copy(current = null, typed = null)
        }
    }

    /** The school's mark stays, or the person has read why theirs was not taken. */
    fun drop(change: MarkChange) { viewModelScope.launch { store.drop(change) } }

    /** The person looked at both marks and wants their own. */
    fun insist(change: MarkChange) { viewModelScope.launch { store.insist(change) } }

    // ---------------------------------------------------------------- keys

    fun select(line: Int) {
        if (!_state.value.open || _state.value.tooMuch) return
        commit()
        moveTo(line)
    }

    fun digit(d: Int) {
        val s = _state.value
        val max = s.max?.toBigDecimal() ?: return
        if (s.current == null || s.tooMuch) return
        leftBySelf = null
        val old = s.typed.orEmpty()
        val text = if (old == "0") "$d" else "$old$d"
        if (typedNumber(text, 4) == null) return
        val number = text.toBigDecimal()
        _state.update { it.copy(typed = text, note = if (number > max) Note(R.string.marks_most, s.max) else null) }
        if (number > max) return
        if ('.' in text || number * BigDecimal.TEN <= max) return
        commit()
        val next = nextEmpty(s.current)
        if (next != null) {
            moveTo(next)
            leftBySelf = s.current
        }
    }

    fun point() {
        val s = _state.value
        if (s.tooMuch) return
        val back = leftBySelf
        leftBySelf = null
        if (s.typed == null && back != null) return _state.update { it.copy(current = back, typed = it.lines!![back].mark?.value.orEmpty() + ".", note = null) }
        val mark = s.lines?.getOrNull(s.current ?: return)?.mark?.takeIf { !it.absent }
        val text = s.typed ?: mark?.value.orEmpty()
        if ('.' !in text) _state.update { it.copy(typed = text.ifEmpty { "0" } + ".", note = null) }
    }

    /** Takes the last digit away. In an empty box it goes back to the one before. */
    fun delete() {
        val s = _state.value
        val at = s.current ?: return
        leftBySelf = null
        val mark = s.lines!![at].mark
        val text = s.typed ?: if (mark?.absent == true) "0" else mark?.value.orEmpty()
        if (text.isNotEmpty()) return _state.update { it.copy(typed = text.dropLast(1), note = it.note.takeIf { _ -> it.copy(typed = text.dropLast(1)).tooMuch }) }
        commit()
        if (at > 0) moveTo(at - 1)
    }

    fun absent() {
        val at = _state.value.current ?: return
        put(at, Mark("0", absent = true))
        moveTo(nextEmpty(at))
    }

    /** On to the next box without a mark. After the last one the keys go away. */
    fun next() {
        val at = _state.value.current ?: return
        if (_state.value.tooMuch) return // the reason is on the screen
        commit()
        moveTo(nextEmpty(at))
    }

    private fun nextEmpty(after: Int): Int? = _state.value.lines!!.withIndex().firstOrNull { (i, l) -> i > after && l.mark == null }?.index

    private fun moveTo(line: Int?) {
        leftBySelf = null
        _state.update { it.copy(current = line, typed = null, note = null) }
    }

    // ---------------------------------------------------------------- saving

    /** Keeps what was typed in the current box. Also when the screen goes away. */
    fun commit() {
        val s = _state.value
        val at = s.current ?: return
        val typed = s.typed ?: return
        if (s.tooMuch) return
        put(at, entered(typed))
    }

    private fun put(at: Int, mark: Mark) {
        val s = _state.value
        val line = s.lines!![at]
        if ((line.mark ?: Mark(null)) == mark) return
        writing[line.id] = mark
        if (mark.absent) _state.update { it.copy(typed = null) }
        render()
        val box = MarkBox(section, term, subject, line.id, line.student, line.name, line.roll, s.subject.orEmpty(), s.room.orEmpty())
        // Also when the screen is closed in this moment.
        viewModelScope.launch(NonCancellable) {
            store.save(box, mark.text, line.mark.text)
            changes = store.changes.first().filter(::isHere)
            if (writing[line.id] === mark) writing.remove(line.id)
            render()
        }
    }
}
