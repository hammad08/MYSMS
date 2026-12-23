package com.school.sms.feature.exams

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.MarkAutosave
import com.school.sms.core.network.api.MarkEntry
import com.school.sms.core.network.api.MarkEntryView
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.ui.components.sectionLabel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.math.BigDecimal
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

/** [value] as people write it, for an absent child "0". Without a value the box is empty. */
data class Mark(val value: String?, val absent: Boolean = false)

/** [waiting]: the school does not have [mark] yet. */
data class MarkLine(val id: String, val name: String, val roll: Int?, val mark: Mark? = null, val waiting: Boolean = false)

/** [text] with [about] in it, or with the names and marks of [lines]. */
data class Note(@StringRes val text: Int, val about: String = "", val lines: List<MarkLine> = emptyList())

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
    val saving: Boolean = false,
    /** About the last key. */
    val note: Note? = null,
    /** A mark that the school did not take. It stays until another line is touched, because the person may be looking at the paper. */
    val refused: Note? = null,
    /** The school could not be reached: marks need internet, so nothing more is taken until it is back. */
    val cutOff: Boolean = false,
    val trying: Boolean = false,
    @StringRes val failure: Int? = null,
) {
    val waiting get() = lines.orEmpty().filter { it.waiting }

    /** Everything the school does not have yet, also what is typed in the open box. */
    val unsaved get() = lines.orEmpty().mapIndexedNotNull { i, l ->
        val open = typed?.takeIf { i == current }?.let(::entered)
        if (open != null && open != (l.mark ?: Mark(null))) l.copy(mark = open.takeIf { it.value != null }) else l.takeIf { it.waiting }
    }

    /** An emptied box is not done, even before it is left. */
    val done get() = lines.orEmpty().withIndex().count { (i, l) -> l.mark != null && !(i == current && typed == "") }

    /** More than the maximum is typed. It stays to be seen and corrected, and is never saved. */
    val tooMuch get() = max != null && (typed?.trimEnd('.')?.toBigDecimalOrNull() ?: BigDecimal.ZERO) > max.toBigDecimal()
    val open get() = !locked && max != null && !lines.isNullOrEmpty()
}

/**
 * Marks of one subject and class. A mark is sent as soon as its box is left; there is no save button. They go one after the other,
 * so that an older value never arrives after a newer one.
 */
@HiltViewModel
class MarksViewModel @Inject constructor(private val exams: ExamsApi, private val sections: SectionsApi, handle: SavedStateHandle) : ViewModel() {
    private val section: String = handle["sectionId"]!!
    private val term: Int = handle.get<String>("term")!!.toInt()
    private val subject: String = handle["classSubjectId"]!!
    private val _state = MutableStateFlow(MarksState(term = term))
    val state: StateFlow<MarksState> = _state.asStateFlow()

    private val waiting = LinkedHashMap<String, Mark>()

    /**
     * When the marks were last changed, as the person saw them. The server refuses a mark that somebody else changed after that, so
     * the time of a mark that is typed or waits here stays as it was, whatever is loaded meanwhile.
     */
    private var seen = emptyMap<String, String>()
    private var sent = 0

    /** A mark was refused and what the school has instead is not known yet. */
    private var behind = false
    private var loading: Job? = null
    private var sending: Job? = null
    private var leave: (() -> Unit)? = null

    /** The box that was left by itself because its mark could not get longer; a decimal point still belongs to it. */
    private var leftBySelf: Int? = null

    fun refresh() {
        if (_state.value.cutOff) return retry()
        if (loading?.isActive != true) loading = viewModelScope.launch { load() }
    }

    fun retry() {
        if (_state.value.trying) return
        _state.update { it.copy(trying = true, failure = null) }
        commit()
        if (waiting.isNotEmpty() || behind) send() else loading = viewModelScope.launch { load() }
    }

    /** Whether the marks shown are now the school's. After a mark was [refused] they have to be, before anything else is entered. */
    private suspend fun load(refused: Note? = null): Boolean {
        while (true) {
            val before = sent
            val answer = apiCall { (_state.value.room ?: sections.getSection(section).let { sectionLabel(it.className, it.name) }) to exams.getMarks(section, term) }
            if (before != sent) continue // a mark arrived meanwhile, so this answer may be older
            when (answer) {
                is ApiResult.Success -> show(answer.value.first, answer.value.second, refused)
                is ApiResult.Failure -> _state.update {
                    when {
                        behind || cutOff(answer.error) && (it.lines == null || it.cutOff) -> it.copy(cutOff = true, trying = false, refused = refused ?: it.refused)
                        it.lines == null -> it.copy(failure = UiR.string.ui_unexpected, trying = false)
                        else -> it.copy(trying = false)
                    }
                }
            }
            return answer is ApiResult.Success
        }
    }

    private fun markOf(e: MarkEntryView) = Mark(e.obtained?.let(::plain), e.isAbsent)

    private fun show(room: String, sheet: MarksSheet, refused: Note?) {
        val info = sheet.subjects.find { it.classSubjectId == subject }
        val entries = sheet.entries.filter { it.classSubjectId == subject }.associateBy { it.enrollmentId }
        val now = _state.value
        val mine = waiting.keys + setOfNotNull(now.current?.takeIf { now.typed != null }?.let { now.lines!![it].id })
        seen = entries.filterKeys { it !in mine }.mapValues { it.value.updatedAt } + seen.filterKeys { it in mine }
        behind = false
        // One can have arrived although its answer did not.
        val lost = if (sheet.locked) now.unsaved.filter { it.mark != entries[it.id]?.let(::markOf) } else emptyList()
        if (sheet.locked) waiting.clear()
        _state.update { s ->
            val lines = sheet.students.map { c ->
                val own = waiting[c.enrollmentId]
                val mark = own ?: entries[c.enrollmentId]?.let(::markOf)
                MarkLine(c.enrollmentId, c.name, c.rollNo, mark?.takeIf { it.value != null }, own != null)
            }
            val next = s.copy(
                room = room, subject = info?.name, max = info?.maxMarks?.let(::plain), passMark = sheet.passMark, locked = sheet.locked, lines = lines,
                cutOff = false, trying = false, failure = null,
                refused = if (lost.isNotEmpty()) Note(R.string.marks_locked_meanwhile, lines = lost) else refused ?: s.refused,
            )
            // The first box without a mark is ready to be filled. Later the person's own place is kept.
            val at = if (s.lines == null) lines.indexOfFirst { it.mark == null }.takeIf { it >= 0 } else s.current?.let { i -> lines.indexOfFirst { it.id == s.lines.getOrNull(i)?.id }.takeIf { it >= 0 } }
            if (next.open) next.copy(current = at, typed = s.typed.takeIf { at != null }) else next.copy(current = null, typed = null)
        }
    }

    // ---------------------------------------------------------------- keys

    fun select(line: Int) {
        if (!_state.value.open || _state.value.tooMuch) return
        commit()
        moveTo(line)
        _state.update { it.copy(refused = null) }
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

    /** Sends what was typed in the current box. Also when the screen goes away. */
    fun commit() {
        val s = _state.value
        val at = s.current ?: return
        val typed = s.typed ?: return
        if (s.tooMuch) return
        put(at, entered(typed))
    }

    private fun put(at: Int, mark: Mark) {
        val line = _state.value.lines!![at]
        if ((line.mark ?: Mark(null)) == mark) return
        waiting[line.id] = mark
        _state.update { s -> s.copy(typed = if (mark.absent) null else s.typed, saving = true, lines = s.lines!!.mapIndexed { i, l -> if (i == at) l.copy(mark = mark.takeIf { it.value != null }, waiting = true) else l }) }
        send()
    }

    private fun send() {
        if (sending?.isActive == true) return
        sending = viewModelScope.launch {
            val wasCutOff = _state.value.cutOff
            if (behind && !load()) return@launch stopped()
            while (waiting.isNotEmpty()) {
                val (id, mark) = waiting.entries.first().toPair()
                var answer = save(id, mark)
                if (answer is ApiResult.Failure && cutOff(answer.error) && !_state.value.cutOff) {
                    delay(AGAIN) // a short gap in the connection is not worth a message
                    if (waiting[id] != mark) continue
                    answer = save(id, mark)
                }
                val error = (answer as? ApiResult.Failure)?.error
                if (error != null && cutOff(error)) {
                    return@launch stopped()
                }
                sent++
                val refusal = (answer as? ApiResult.Success)?.value?.rejected?.firstOrNull()?.code
                if (error == null && refusal == null) {
                    if (waiting[id] == mark) arrived(id)
                    continue
                }
                // The school did not take it. Show what the school has, and say whose mark is missing.
                leave = null
                behind = true
                if ((error as? ApiFailure.Refused)?.code == ErrorCode.LOCKED) {
                    // Then none of them is taken. Loading finds the lock and names them all.
                    if (!load()) return@launch stopped()
                    if (id !in waiting) continue
                }
                waiting.remove(id)
                val line = _state.value.lines.orEmpty().filter { it.id == id }
                _state.update { s -> if (s.current?.let { s.lines!![it].id } == id) s.copy(typed = null) else s }
                behind = true
                if (!load(refusal(if (refusal == "stale") R.string.marks_stale else R.string.marks_refused, line))) return@launch stopped()
            }
            _state.update { it.copy(saving = false, cutOff = false, trying = false) }
            leave?.invoke()
            leave = null
            if (wasCutOff) load() // others may have entered marks meanwhile
        }
    }

    /** Several can be refused in a row; none of the names may get lost. */
    private fun refusal(@StringRes text: Int, line: List<MarkLine>): Note {
        val before = _state.value.refused ?: return Note(text, lines = line)
        val all = before.lines.filter { b -> line.none { it.id == b.id } } + line
        return Note(if (before.text == text) text else R.string.marks_refused, lines = all)
    }

    private fun stopped() {
        leave = null
        _state.update { it.copy(cutOff = true, trying = false, saving = false) }
    }

    private fun arrived(id: String) {
        waiting.remove(id)
        _state.update { s -> s.copy(lines = s.lines!!.map { if (it.id == id) it.copy(waiting = false) else it }) }
    }

    private suspend fun save(id: String, mark: Mark) = apiCall {
        exams.autosaveMark(MarkAutosave(section, term, MarkEntry(id, subject, mark.value, mark.absent), seen[id] ?: NEVER))
    }

    /** Leaves once everything has arrived. When the school cannot be reached, the screen stays and says so. */
    fun leave(then: () -> Unit) {
        if (!_state.value.cutOff) commit()
        if (waiting.isEmpty() || _state.value.cutOff) then() else leave = then
    }

    private companion object {
        const val AGAIN = 1500L

        /** For a box that was empty here: whatever somebody else wrote there since is newer. */
        const val NEVER = "1970-01-01T00:00:00Z"

        /** No answer, or one that says nothing about this mark: it is kept and sent again. */
        fun cutOff(e: ApiFailure) = e !is ApiFailure.Refused || e.status >= 500 || e.status == 429 || e.status == 408
    }
}
