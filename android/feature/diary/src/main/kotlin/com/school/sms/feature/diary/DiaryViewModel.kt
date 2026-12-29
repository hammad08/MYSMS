package com.school.sms.feature.diary

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.DiaryChange
import com.school.sms.core.database.DiaryStore
import com.school.sms.core.database.SendStep
import com.school.sms.core.database.SendsStore
import com.school.sms.core.database.isPassing
import com.school.sms.core.database.Homework
import com.school.sms.core.database.homework
import com.school.sms.core.database.month
import com.school.sms.core.database.needsPerson
import com.school.sms.core.database.subjectsIn
import com.school.sms.core.database.with
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.PAGE
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AuthApi
import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.ClassSubjectsApi
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.DiaryEntry
import com.school.sms.core.network.api.DiaryLine
import com.school.sms.core.network.api.DiarySendRequest
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SendAccepted
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.isSendingOn
import com.school.sms.core.network.fromPhone
import com.school.sms.core.network.currentClasses
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.sectionLabel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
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
    /** False until WhatsApp is connected: the button is there, but grey. */
    val sendingOn: Boolean = true,
    /** How many children's parents can get a message. */
    val parents: Int = 0,
    /** With what was changed on this phone and has not reached the school yet. */
    val entry: DiaryEntry? = null,
    /** What waits for this day, and what the school did not take. */
    val waiting: Int = 0,
    val problems: List<DiaryChange> = emptyList(),
    val ready: Boolean = false,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val draft: Draft? = null,
    val busy: Boolean = false,
    /** Why the last change or sending did not go through. */
    @StringRes val message: Int? = null,
    val sent: SendAccepted? = null,
    /** The school year, only when today is outside it. */
    val notRunning: Session? = null,
    /** This day waits on the phone and goes to parents when there is internet. */
    val queued: Boolean = false,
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
    private val sections: SectionsApi, private val classSubjects: ClassSubjectsApi, private val students: StudentsApi, private val store: DiaryStore, private val sends: SendsStore, private val session: SessionStore,
) : ViewModel() {
    private val _state = MutableStateFlow(DiaryState())
    val state: StateFlow<DiaryState> = _state.asStateFlow()
    private var loading: Job? = null

    private val me get() = (session.state.value as? SessionState.SignedIn)?.me

    /** The school's diary of this day as the phone last read it, and what was changed here since. */
    private var school: DiaryEntry? = null
    private var changes = emptyList<DiaryChange>()
    private var queue = emptyList<SendStep>()

    init {
        viewModelScope.launch {
            store.changes.collect { all ->
                // Homework that has arrived is taken off this phone's list when the school's diary has it: read that before it is needed.
                val gone = changes.filter(::isHere).any { c -> all.none { it.subjectId == c.subjectId && it.sectionId == c.sectionId && it.date == c.date } }
                if (gone && _state.value.ready) read()
                changes = all
                render()
            }
        }
        viewModelScope.launch {
            sends.steps.collect { all ->
                val before = _state.value.queued
                queue = all
                render()
                if (before && !_state.value.queued) { read(); render() } // it went out
            }
        }
        viewModelScope.launch { session.state.collect { render() } }
    }

    private fun isHere(c: DiaryChange) = _state.value.let { c.sectionId == it.section?.id && c.date == "${it.date}" }

    private fun render() = _state.update { s ->
        val section = s.section
        if (!s.ready || section == null) return@update s
        val here = changes.filter(::isHere)
        val who = me
        val entry = school.with(here, section.id, "${s.date}")
        s.copy(
            entry = entry, waiting = here.count { it.state == ChangeState.WAITING }, problems = here.filter { it.needsPerson },
            queued = queue.any { it.kind == SendStep.DIARY && it.itemId == "${section.id}:${s.date}" && it.state == ChangeState.WAITING },
            mine = if (who == null) emptySet() else who.subjectsIn(section.id), maySend = who?.maySendDiary == true, sendingOn = who?.isSendingOn == true, sent = s.sent.takeIf { _ -> entry?.version == s.entry?.version },
        )
    }

    /** Reads the day again; without an answer what is known stays. */
    private suspend fun read() {
        val s = _state.value
        val section = s.section ?: return
        val r = apiCall { find(section, s.date) }
        if (r is ApiResult.Success && _state.value.let { it.section?.id == section.id && it.date == s.date }) school = r.value
    }

    /** When the screen comes back. What is shown stays until there is an answer, and what is being written stays anyway. */
    fun refresh() {
        if (_state.value.busy) return
        // An admin may have changed the classes or the permission to send. Nobody waits for that.
        viewModelScope.launch { (apiCall { auth.getMe() } as? ApiResult.Success)?.let { session.update(it.value) } }
        load {
            coroutineScope {
                val times = async { settings.getAttendanceSettings() }
                val year = async { sessions.all().find { it.isCurrent } }
                val rooms = currentClasses(sessions, classes, sections).flatMap { it.second }
                val current = year.await()
                val session = current?.let { LocalDate.parse(it.startDate)..LocalDate.parse(it.endDate) }
                val off = daysOff(times.await().weeklyOff)
                _state.update { s ->
                    val today = SchoolTime.today()
                    val section = rooms.find { it.id == (s.section?.id ?: saved.get<String>("sectionId")) } ?: rooms.singleOrNull()
                    // Left open overnight, the screen moves on to the new day, unless something is being written.
                    val date = (if (s.date == s.today && s.draft == null) today else s.date).let { d -> if (session == null) d else d.coerceIn(session) }
                    val next = s.copy(today = today, session = session ?: today..today, notRunning = current?.takeIf { today !in session!! }, off = off, sections = rooms, choosing = s.choosing && rooms.size > 1 || section == null && rooms.isNotEmpty())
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

    private fun DiaryState.emptied(section: Section?, date: LocalDate) = copy(section = section, date = date, subjects = emptyList(), entry = null, waiting = 0, problems = emptyList(), ready = false, draft = null, message = null, sent = null)

    private suspend fun day() = coroutineScope {
        val s = _state.value
        val section = s.section ?: return@coroutineScope
        val studies = async { all({ classSubjects.listClassSubjects(it, PAGE, section.classId) }, { it.data }, { it.pagination }) }
        val children = async { all({ students.listStudents(it, PAGE, sectionId = section.id) }, { it.data }, { it.pagination }) }
        val entry = find(section, s.date)
        val subjects = studies.await()
        val parents = children.await().count { it.reachable }
        school = entry
        _state.update { it.copy(subjects = subjects, parents = parents, ready = true) }
        render()
    }

    private suspend fun find(section: Section, date: LocalDate) = diary.month(section.id, YearMonth.from(date)).find { it.date == "$date" }

    private fun load(work: suspend () -> Unit) {
        loading?.cancel()
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            if (!_state.value.ready) fromPhone(work)
            val r = apiCall { work() }
            _state.update { it.copy(loading = false, failure = if (r is ApiResult.Failure && !it.ready) textFor(r.error) else null) }
        }
    }

    fun write(draft: Draft?) = _state.update { if (it.busy) it else it.copy(draft = draft, message = null, sent = null) }

    /** Keeps what is being written on this phone; the store brings it to the school. Nothing goes to parents. */
    fun save() {
        val d = _state.value.draft ?: return
        if (d.homework.isBlank() || !d.changed) return
        keep(d, d.line())
    }

    /** Takes the homework that is being edited out of the diary. */
    fun remove() {
        val s = _state.value
        val d = s.draft ?: return
        if (d.from == null) return
        if (school?.lastSentVersion != null && s.entry?.lines?.size == 1) return _state.update { it.copy(message = R.string.diary_only_line_sent) }
        keep(d, null)
    }

    private fun keep(d: Draft, line: Homework?) {
        val s = _state.value
        val section = s.section ?: return
        act {
            // What the screen shows now is what the person has seen, also when somebody else changed it while they were writing.
            store.save(section.id, sectionLabel(section.className, section.name), "${s.date}", d.subjectId, d.subject, line, s.entry.line(d.subjectId)?.homework())
            changes = store.changes.first()
            _state.update { it.copy(draft = null) }
            render()
        }
    }

    /** The school's homework stays, or the person has read why theirs was not taken. */
    fun drop(change: DiaryChange) { viewModelScope.launch { store.drop(change) } }

    fun insist(change: DiaryChange) { viewModelScope.launch { store.insist(change) } }

    private fun act(work: suspend () -> Unit) {
        val s = _state.value
        if (s.busy || !s.ready) return
        loading?.cancel() // an older answer must not replace the one that comes now
        _state.update { it.copy(busy = true, loading = false, message = null, sent = null) }
        viewModelScope.launch(NonCancellable) {
            work()
            _state.update { it.copy(busy = false) }
        }
    }

    /** Sends the diary that is on the screen, never a newer one that nobody here has read. Without internet it waits on the phone. */
    fun send() {
        val seen = _state.value.entry ?: return
        if (_state.value.draft != null) return
        act {
            suspend fun later() {
                val s = _state.value
                val section = s.section!!
                sends.diary(section.id, "${s.date}", "${sectionLabel(section.className, section.name)}, ${s.date}", seen.lines)
            }
            // Parents get what the school has, so what waits here goes there first.
            if (_state.value.waiting > 0) {
                store.upload()
                read()
                changes = store.changes.first()
                render()
                val now = _state.value
                if (now.waiting > 0 && now.problems.isEmpty()) return@act later()
                if (now.problems.isNotEmpty()) return@act _state.update { it.copy(message = R.string.diary_send_waits) }
                if (now.entry?.lines != seen.lines) return@act _state.update { it.copy(message = R.string.diary_changed_before_send) }
            }
            val shown = school ?: return@act
            when (val r = apiCall { diary.sendDiary(shown.id, DiarySendRequest(version = shown.version)) }) {
                is ApiResult.Success -> {
                    school = if (r.value.queued + r.value.duplicates > 0) shown.copy(lastSentVersion = shown.version) else shown
                    render()
                    _state.update { it.copy(sent = r.value) }
                }
                is ApiResult.Failure -> {
                    val e = r.error
                    // Should it have arrived after all, nobody gets it twice.
                    if (e.isPassing) return@act later()
                    // Changed or deleted by someone else: show what is there now.
                    if (e is ApiFailure.Refused && (e.status == 409 || e.status == 404)) read()
                    render()
                    _state.update { it.copy(message = whyNotSent(e)) }
                }
            }
        }
    }

    private fun whyNotSent(e: ApiFailure) = when {
        e !is ApiFailure.Refused -> textFor(e)
        e.status == 403 -> UiR.string.ui_not_allowed
        e.status == 409 || e.status == 404 -> R.string.diary_changed_before_send
        else -> R.string.diary_send_failed
    }

    private fun textFor(e: ApiFailure) = if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected
}
