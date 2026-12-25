package com.school.sms.feature.students

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.Saved
import com.school.sms.core.database.StudentRecord
import com.school.sms.core.database.StudentStep
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.database.summary
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.FailureException
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.AttendanceReportsApi
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.QRApi
import com.school.sms.core.network.api.QrRegenerateRequest
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.currentClasses
import com.school.sms.core.network.fromPhone
import com.school.sms.core.network.orThrow
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.page.PageViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

const val STUDENT_ID = "studentId"
const val SECTION_ID = "sectionId"
const val NO_SECTION = "none"

/**
 * With a [section], [rows] is the whole class in roll order and the search looks through it. Without one, [rows] is one class after
 * the other, of which [opened] are here; a search asks the server, page by page.
 */
data class StudentsState(
    val sections: List<Section> = emptyList(),
    val section: Section? = null,
    val query: String = "",
    val rows: List<StudentSummary> = emptyList(),
    val total: Int = 0,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
    val opened: Int = 0,
    /** Only students whose parents cannot get messages. */
    val unreachable: Boolean = false,
    /** Added or changed on this phone, and not at the school yet. */
    val waiting: Set<String> = emptySet(),
) {
    val byClass get() = section == null && query.isBlank() && !unreachable && sections.isNotEmpty()
    val more get() = if (byClass) opened < sections.size else section == null && rows.size < total
    /** They were in a class of an older school year. */
    val withoutClass get() = if (byClass && !more && !loading) (total - rows.size).coerceAtLeast(0) else 0
    val shown get() = if (section == null) rows else rows.filter { it.matches(query) }
}

private fun StudentSummary.matches(query: String) = query.trim().lowercase().let { q -> q.isEmpty() || q in name.lowercase() || q in admissionNo.lowercase() || q == "$rollNo" }

/** Messages to this student's parent are not sent. */
val StudentSummary.unreachable get() = whatsappNumberMasked.isBlank() || !whatsappOptIn

@HiltViewModel
class StudentsViewModel @Inject constructor(private val students: StudentsApi, private val store: StudentsStore, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi) : ViewModel() {
    private val _state = MutableStateFlow(StudentsState())
    val state: StateFlow<StudentsState> = _state.asStateFlow()
    private var loading: Job? = null

    init {
        viewModelScope.launch { store.steps.collect { all -> _state.update { s -> s.copy(waiting = all.filter { it.state != ChangeState.SENT }.map { it.studentId }.toSet()) } } }
    }

    /** When the screen comes back: what is shown stays until the new list is there. */
    fun refresh(unreachable: Boolean = false) = load {
        _state.update { it.copy(unreachable = unreachable) }
        val rooms = currentClasses(sessions, classes, sections).flatMap { it.second }
        // A teacher with one class starts in it.
        _state.update { s -> s.copy(sections = rooms, section = rooms.find { it.id == s.section?.id } ?: rooms.singleOrNull().takeUnless { unreachable }) }
        first()
    }

    fun choose(section: Section?) {
        _state.update { it.copy(section = section, rows = emptyList(), total = 0, opened = 0) }
        load { first() }
    }

    fun search(query: String) {
        _state.update { it.copy(query = query, opened = if (query.isBlank() != it.query.isBlank()) 0 else it.opened) }
        if (_state.value.section == null) load({ delay(300) }) { first() } // until the typing stops
    }

    fun next() {
        val s = _state.value
        if (s.byClass) load { classes(s.rows, s.opened, s.opened + 1) } else load(phoneFirst = false) { page(s.rows.size / SHOWN + 1) }
    }

    private suspend fun first() {
        val s = _state.value
        if (s.section != null) {
            val rows = whole(s.section)
            _state.update { it.copy(rows = rows, total = rows.size) }
        } else if (s.byClass) {
            val total = when (val r = apiCall { students.listStudents(1, 1).pagination.total }) {
                is ApiResult.Success -> r.value + store.of(null).size
                is ApiResult.Failure -> if (r.error == ApiFailure.Offline) store.everyone().size else throw FailureException(r.error)
            }
            _state.update { it.copy(total = total) }
            classes(emptyList(), 0, s.opened)
        } else page(1)
    }

    /** Asks the server for students of all classes; without internet the classes on this phone are looked through. */
    private suspend fun page(n: Int) {
        val s = _state.value
        when (val r = apiCall { students.listStudents(n, SHOWN, s.query.trim().ifEmpty { null }, unreachable = s.unreachable.takeIf { it }) }) {
            is ApiResult.Success -> _state.update { it.copy(rows = (if (n == 1) r.value.data else it.rows + r.value.data).distinctBy { c -> c.id }, total = r.value.pagination.total) }
            is ApiResult.Failure -> {
                val known = if (r.error == ApiFailure.Offline) store.everyone().map { it.student.summary() } else emptyList()
                if (known.isEmpty()) throw FailureException(r.error)
                val found = known.filter { it.matches(s.query) && (!s.unreachable || it.unreachable) }.sortedBy { it.name }
                _state.update { it.copy(rows = found, total = found.size) }
            }
        }
    }

    private suspend fun whole(section: Section) = store.inSection(section.id).map { it.student.summary() }

    /** Puts classes after [rows], starting with number [from]: at least up to [to], and on until there is about a screen full. */
    private suspend fun classes(rows: List<StudentSummary>, from: Int, to: Int) {
        val sections = _state.value.sections
        var list = rows
        var n = from
        while (n < sections.size && (n < to || list.size < rows.size + SCREEN)) {
            val some = sections.subList(n, minOf(sections.size, maxOf(n + 1, minOf(to, n + AT_ONCE))))
            list = list + coroutineScope { some.map { async { whole(it) } }.awaitAll() }.flatten()
            n += some.size
        }
        _state.update { it.copy(rows = list.distinctBy { r -> r.id }, opened = n) }
    }

    /** Shows what [work] finds on the phone, and then what the server says. */
    private fun load(before: suspend () -> Unit = {}, phoneFirst: Boolean = true, work: suspend () -> Unit) {
        loading?.cancel()
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            before()
            if (phoneFirst && fromPhone(work) != null) _state.update { it.copy(loading = false) }
            val failure = (apiCall { work() } as? ApiResult.Failure)?.error
            _state.update { it.copy(loading = false, failure = failure?.let { e -> if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected }) }
        }
    }

    private companion object {
        const val SHOWN = 50
        const val SCREEN = 12
        const val AT_ONCE = 4
    }
}

/** [attendance]: per cent of this month's days, null while there are none. */
data class StudentPage(val student: Student, val siblings: List<StudentSummary> = emptyList(), val attendance: String? = null, val steps: List<StudentStep> = emptyList())

@HiltViewModel
class StudentViewModel @Inject constructor(saved: SavedStateHandle, private val store: StudentsStore, private val reports: AttendanceReportsApi, private val session: SessionStore) : PageViewModel<StudentPage>() {
    private val id = saved.get<String>(STUDENT_ID)!!

    override suspend fun fetch() = coroutineScope {
        val admin = (session.state.value as? SessionState.SignedIn)?.me?.role == Role.ADMIN
        val today = SchoolTime.today()
        // The page is useful without these two, so neither of them can make it fail.
        val attendance = async { (apiCall { reports.getStudentAttendance(id, "${today.withDayOfMonth(1)}", "$today") } as? ApiResult.Success)?.value?.percentage }
        val student = store.find(id).orThrow().student
        StudentPage(student, if (admin) store.siblings(student) else emptyList(), attendance.await(), store.steps.first().filter { it.studentId == id && it.state != ChangeState.SENT })
    }

    fun drop(step: StudentStep) { viewModelScope.launch { store.drop(step); refresh() } }
    fun insist(step: StudentStep) = change { store.insist(step); store.sendNow(id) }
}

/** [student] is null for a new one; [nextNumber] is the admission number it will probably get. */
data class FormData(val student: Student?, val classes: List<Pair<SchoolClass, List<Section>>>, val language: Language, val nextNumber: String?, val start: StudentForm)

@HiltViewModel
class StudentFormViewModel @Inject constructor(
    private val saved: SavedStateHandle, private val store: StudentsStore, private val settings: SettingsApi, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi,
) : PageViewModel<FormData>() {
    /** An empty form can open at once. One with a student waits for what the school has now, because that is what the changes are compared with. */
    override val phoneFirst get() = saved.get<String>(STUDENT_ID) == null

    /** Read once: what the person changes is compared with what they were shown. */
    private var shown: FormData? = null

    override suspend fun fetch() = shown ?: read().also { shown = it }

    private suspend fun read() = coroutineScope {
        val id = saved.get<String>(STUDENT_ID)
        val student = async { id?.let { store.find(it).orThrow().student } }
        val rooms = async { currentClasses(sessions, classes, sections) }
        val next = async { if (id != null) null else store.nextNumber() ?: (apiCall { settings.previewAdmissionNumber() } as? ApiResult.Success)?.value?.next }
        val language = settings.getSchoolSettings().defaultLanguage
        val s = student.await()
        val section = saved.get<String>(SECTION_ID)?.takeIf { it != NO_SECTION }
        FormData(s, rooms.await(), language, next.await(), s?.let { formOf(it, language) } ?: StudentForm(sectionId = section, language = language))
    }

    fun save(form: StudentForm, then: () -> Unit) {
        val data = state.value.data ?: return
        val room = data.classes.flatMap { it.second }.find { it.id == form.sectionId }
        change(::whyRefused, then) {
            if (data.student == null) send(store.add(listOf(form.toCreate() to room!!)).single())
            else {
                store.edit(data.student, form.toPatch(data.start), room.takeIf { form.sectionId != data.start.sectionId })
                send(data.student.id)
            }
        }
    }

    fun remove(then: () -> Unit) = change(then = then) { state.value.data!!.student!!.let { store.remove(it); store.sendNow(it.id) } }

    /** What the school does not take while the person is here goes back to them: it is still on the form. When somebody else changed the same, the student's page shows both. */
    private suspend fun send(id: String) {
        val step = (store.sendNow(id) as? Saved.Refused)?.step?.takeIf { it.state == ChangeState.REFUSED } ?: return
        store.drop(step)
        throw FailureException(ApiFailure.Refused(409, ErrorCode.CONFLICT, step.problem.orEmpty()))
    }

    private fun whyRefused(r: ApiFailure.Refused): Int = when (r.message) {
        "student_exists" -> R.string.student_exists
        "number_taken", "roll_no_taken" -> R.string.student_number_taken
        "said_stop" -> R.string.student_stopped
        "wrong_whatsapp_number" -> R.string.student_phone_wrong
        "wrong_father_cnic" -> R.string.student_cnic_wrong
        "wrong_date_of_birth" -> R.string.student_born_wrong
        else -> UiR.string.ui_unexpected
    }
}

/** [token]: what the QR code says. */
data class CardData(val student: Student, val token: String, val record: StudentRecord = StudentRecord(student, token))

@HiltViewModel
class CardViewModel @Inject constructor(saved: SavedStateHandle, private val api: QRApi, private val store: StudentsStore, private val settings: SettingsApi, private val session: SessionStore) : PageViewModel<CardData>() {
    private val id = saved.get<String>(STUDENT_ID)!!

    override suspend fun fetch(): CardData {
        val record = store.find(id).orThrow()
        return CardData(record.student, record.card ?: api.getStudentQr(id).token, record)
    }

    /** With a card that the server signed in advance this works without internet. */
    fun replace(then: () -> Unit) = change(then = then) {
        if (store.replaceCard(state.value.data!!.record)) store.sendNow(id) else api.regenerateStudentQr(id, QrRegenerateRequest())
    }

    /** Makes the sheet to print on this phone: this card, or those of [everyone] in the section. */
    fun sheet(everyone: Boolean, draw: (CardSheet) -> ByteArray, then: (ByteArray) -> Unit) {
        val data = state.value.data ?: return
        val room = data.student.enrollment
        var pdf = ByteArray(0)
        change(then = { then(pdf) }) {
            val cards = if (everyone) store.inSection(room.sectionId) else listOf(data.record.copy(card = data.token))
            pdf = if (cards.any { it.card == null }) withContext(Dispatchers.IO) { api.getSectionQrCards(room.sectionId, null).use { it.bytes() } } // the server signs those it has not handed out
            else {
                val school = (session.state.value as? SessionState.SignedIn)?.me?.schoolName.orEmpty()
                val urdu = settings.getSchoolSettings().defaultLanguage == Language.UR
                withContext(Dispatchers.Default) { draw(CardSheet(school, urdu, room.className, room.sectionName, cards.map { PrintedCard(it.student.name, it.student.enrollment.rollNo, it.student.admissionNo, it.card!!) })) }
            }
        }
    }
}

internal fun longDate(date: LocalDate, locale: java.util.Locale): String = date.format(java.time.format.DateTimeFormatter.ofPattern("d MMMM yyyy", locale))
