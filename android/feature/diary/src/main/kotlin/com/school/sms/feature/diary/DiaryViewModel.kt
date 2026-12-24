package com.school.sms.feature.diary

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.PAGE
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.ClassSubjectsApi
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.DiaryCreate
import com.school.sms.core.network.api.DiaryEntry
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiaryLineWrite
import com.school.sms.core.network.api.DiaryPatch
import com.school.sms.core.network.api.DiarySendRequest
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SendAccepted
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.currentClasses
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

/** One class on one day. [ready] is false until the server has said what is written there. */
data class DiaryState(
    val today: LocalDate = SchoolTime.today(),
    val date: LocalDate = today,
    val session: ClosedRange<LocalDate> = today..today,
    val off: Set<DayOfWeek> = emptySet(),
    val sections: List<Section> = emptyList(),
    val section: Section? = null,
    val choosing: Boolean = false,
    /** What the class studies, in the school's order. */
    val subjects: List<ClassSubject> = emptyList(),
    /** The subjects this person may write here; null means all. */
    val mine: Set<String>? = emptySet(),
    val maySend: Boolean = false,
    /** How many children's parents can get a message. */
    val parents: Int = 0,
    val entry: DiaryEntry? = null,
    val ready: Boolean = false,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val draft: Draft? = null,
    val busy: Boolean = false,
    /** Why the last change or sending did not go through. */
    @StringRes val message: Int? = null,
    val sent: SendAccepted? = null,
) {
    fun mayWrite(subjectId: String) = mine == null || subjectId in mine

    /** What this person can still write something for. */
    val unwritten get() = subjects.filter { s -> mayWrite(s.subjectId) && s.subjectId != draft?.subjectId && entry?.lines.orEmpty().none { it.subjectId == s.subjectId } }

    /** Somebody else saved the subject that is being written here. */
    val theirs: DiaryLine? get() = draft?.let { d -> entry.line(d.subjectId).takeIf { it != d.from } }

    /** Somebody else took out the homework that is being changed here. */
    val gone get() = draft?.from != null && entry.line(draft.subjectId) == null
}

internal fun DiaryEntry?.line(subjectId: String) = this?.lines?.find { it.subjectId == subjectId }

@HiltViewModel
class DiaryViewModel @Inject constructor(
    private val saved: SavedStateHandle, private val diary: DiaryApi, private val auth: AuthApi, private val settings: SettingsApi, private val sessions: SessionsApi, private val classes: ClassesApi,
    private val sections: SectionsApi, private val classSubjects: ClassSubjectsApi, private val students: StudentsApi,
) : ViewModel() {
    private val _state = MutableStateFlow(DiaryState())
    val state: StateFlow<DiaryState> = _state.asStateFlow()
    private var loading: Job? = null

    /** Asked again each time the screen comes back: an admin may have changed the classes or the permission to send. */
    private var me: Me? = null

    /** When the screen comes back. What is shown stays until there is an answer, and what is being written stays anyway. */
    fun refresh() {
        if (_state.value.busy) return
        load {
            coroutineScope {
                val who = async { auth.getMe() }
                val times = async { settings.getAttendanceSettings() }
                val year = async { sessions.all().find { it.isCurrent } }
                val rooms = currentClasses(sessions, classes, sections).flatMap { it.second }
                val session = year.await()?.let { LocalDate.parse(it.startDate)..LocalDate.parse(it.endDate) }
                val off = daysOff(times.await().weeklyOff)
                me = who.await()
                _state.update { s ->
                    val today = SchoolTime.today()
                    val section = rooms.find { it.id == (s.section?.id ?: saved.get<String>("sectionId")) } ?: rooms.singleOrNull()
                    // Left open overnight, the screen moves on to the new day, unless something is being written.
                    val date = (if (s.date == s.today && s.draft == null) today else s.date).let { d -> if (session == null) d else d.coerceIn(session) }
                    val next = s.copy(today = today, session = session ?: today..today, off = off, sections = rooms, choosing = s.choosing && rooms.size > 1 || section == null && rooms.isNotEmpty())
                    if (section?.id == s.section?.id && date == s.date) next.copy(section = section) else next.emptied(section, date)
                }
            }
            day()
        }
    }

    fun choose(open: Boolean) = _state.update { it.copy(choosing = open) }

    /** Another class or day. The screen has asked first when something was being written. */
    fun open(section: Section, date: LocalDate) {
        val s = _state.value
        if (s.busy) return
        if (section.id == s.section?.id && date == s.date) return _state.update { it.copy(choosing = false) }
        _state.update { it.emptied(section, date).copy(choosing = false) }
        load { day() }
    }

    private fun DiaryState.emptied(section: Section?, date: LocalDate) = copy(section = section, date = date, subjects = emptyList(), entry = null, ready = false, draft = null, message = null, sent = null)

    private suspend fun day() = coroutineScope {
        val s = _state.value
        val section = s.section ?: return@coroutineScope
        val studies = async { all({ classSubjects.listClassSubjects(it, PAGE, section.classId) }, { it.data }, { it.pagination }) }
        val children = async { all({ students.listStudents(it, PAGE, sectionId = section.id) }, { it.data }, { it.pagination }) }
        val entry = find(section, s.date)
        val who = me
        val subjects = studies.await()
        val parents = children.await().count { it.reachable }
        _state.update {
            it.copy(
                subjects = subjects, mine = if (who == null) emptySet() else who.subjectsIn(section.id), maySend = who?.maySendDiary == true, parents = parents, entry = entry, ready = true,
                sent = it.sent.takeIf { _ -> entry?.version == it.entry?.version },
            )
        }
    }

    private suspend fun find(section: Section, date: LocalDate) = diary.listDiary(sectionId = section.id, date = "$date").data.firstOrNull()

    private fun load(work: suspend () -> Unit) {
        loading?.cancel()
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            val r = apiCall { work() }
            _state.update { it.copy(loading = false, failure = if (r is ApiResult.Failure && !it.ready) textFor(r.error) else null) }
        }
    }

    fun write(draft: Draft?) = _state.update { if (it.busy) it else it.copy(draft = draft, message = null, sent = null) }

    /** Saves what is being written. Nothing goes to parents. */
    fun save() {
        val s = _state.value
        val d = s.draft ?: return
        if (d.homework.isBlank() || !d.changed) return
        change { put(d.subjectId, d.from, d.line()) }
    }

    /** Takes the homework that is being edited out of the diary. */
    fun remove() {
        val d = _state.value.draft ?: return
        if (d.from != null) change { put(d.subjectId, d.from, null) }
    }

    /** Runs [work], which returns why it did not happen or null. The draft is closed only when it is saved. */
    private fun change(work: suspend () -> Int?) = act {
        val problem = work()
        _state.update { if (problem == null) it.copy(draft = null) else it.copy(message = problem) }
    }

    private fun act(work: suspend () -> Unit) {
        val s = _state.value
        if (s.busy || !s.ready) return
        loading?.cancel() // an older answer must not replace the one that comes now
        _state.update { it.copy(busy = true, loading = false, message = null, sent = null) }
        viewModelScope.launch {
            work()
            _state.update { it.copy(busy = false) }
        }
    }

    /**
     * Puts [line] in the diary, or takes the subject out when it is null. Several teachers write in one diary: when another subject was
     * saved in between, this goes on from there. Only when someone changed this same subject since [before], the person has to look first.
     */
    private suspend fun put(subjectId: String, before: DiaryLine?, line: DiaryLineWrite?): Int? {
        var look = line == null // the last subject takes the whole diary with it, so what others added meanwhile is read first
        repeat(TRIES) {
            if (look) {
                val s = _state.value
                val now = when (val r = apiCall { find(s.section!!, s.date) }) {
                    is ApiResult.Success -> r.value
                    is ApiResult.Failure -> return textFor(r.error)
                }
                _state.update { it.copy(entry = now) }
                val theirs = now.line(subjectId)
                if (theirs?.write() == line) return null // an earlier try arrived, although its answer did not
                if (theirs != before) return R.string.diary_changed_same
                if (line == null && now?.lastSentVersion != null && now.lines.size == 1) return R.string.diary_only_line_sent
            }
            when (val r = apiCall { request(_state.value, subjectId, line) }) {
                is ApiResult.Success -> {
                    _state.update { it.copy(entry = r.value) }
                    return null
                }
                is ApiResult.Failure -> r.error.let { if (it !is ApiFailure.Refused || it.status != 409 && it.status != 404) return whyNotSaved(it) }
            }
            look = true
        }
        return R.string.diary_changed
    }

    private suspend fun request(s: DiaryState, subjectId: String, line: DiaryLineWrite?): DiaryEntry? {
        val e = s.entry ?: return if (line == null) null else diary.createDiary(DiaryCreate(s.section!!.id, "${s.date}", listOf(line)))
        if (line == null && e.lines.all { it.subjectId == subjectId }) {
            diary.deleteDiary(e.id)
            return null
        }
        // The server keeps the subjects of other teachers; the rest of what this person may write has to be repeated.
        val rest = e.lines.filter { it.subjectId != subjectId && s.mayWrite(it.subjectId) }.map { it.write() }
        return diary.updateDiary(e.id, DiaryPatch(rest + listOfNotNull(line), e.version))
    }

    /** Sends the diary that is on the screen, never a newer one that nobody here has read. */
    fun send() {
        val shown = _state.value.entry ?: return
        if (_state.value.draft != null) return
        act {
            when (val r = apiCall { diary.sendDiary(shown.id, DiarySendRequest(version = shown.version)) }) {
                is ApiResult.Success -> _state.update { it.copy(entry = if (r.value.queued + r.value.duplicates > 0) shown.copy(lastSentVersion = shown.version) else shown, sent = r.value) }
                is ApiResult.Failure -> {
                    val e = r.error
                    // Changed or deleted by someone else: show what is there now.
                    val now = if (e is ApiFailure.Refused && (e.status == 409 || e.status == 404)) apiCall { find(_state.value.section!!, _state.value.date) } else null
                    _state.update { it.copy(entry = if (now is ApiResult.Success) now.value else it.entry, message = whyNotSent(e)) }
                }
            }
        }
    }

    private fun whyNotSaved(e: ApiFailure) = when {
        e !is ApiFailure.Refused -> textFor(e)
        e.status == 403 -> R.string.diary_not_yours
        e.fields.any { it.code == "outside_session" } -> R.string.diary_outside_session
        e.fields.any { it.code == "before_date" } -> R.string.diary_deadline_wrong
        else -> UiR.string.ui_unexpected
    }

    private fun whyNotSent(e: ApiFailure) = when {
        e == ApiFailure.Offline -> R.string.diary_send_unknown
        e !is ApiFailure.Refused -> textFor(e)
        e.status == 403 -> UiR.string.ui_not_allowed
        e.status == 409 || e.status == 404 -> R.string.diary_changed_before_send
        else -> R.string.diary_send_failed
    }

    private fun textFor(e: ApiFailure) = if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected

    private companion object { const val TRIES = 3 }
}
