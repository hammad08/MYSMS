package com.school.sms.feature.students

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AttendanceReportsApi
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.QRApi
import com.school.sms.core.network.api.QrCard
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
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.page.PageViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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
) {
    val byClass get() = section == null && query.isBlank() && !unreachable && sections.isNotEmpty()
    val more get() = if (byClass) opened < sections.size else section == null && rows.size < total
    /** They were in a class of an older school year. */
    val withoutClass get() = if (byClass && !more && !loading) (total - rows.size).coerceAtLeast(0) else 0
    val shown get() = query.trim().let { q -> if (section == null || q.isEmpty()) rows else rows.filter { q.lowercase() in it.name.lowercase() || q.lowercase() in it.admissionNo.lowercase() || q == "${it.rollNo}" } }
}

/** Messages to this student's parent are not sent. */
val StudentSummary.unreachable get() = whatsappNumberMasked.isBlank() || !whatsappOptIn

@HiltViewModel
class StudentsViewModel @Inject constructor(private val students: StudentsApi, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi) : ViewModel() {
    private val _state = MutableStateFlow(StudentsState())
    val state: StateFlow<StudentsState> = _state.asStateFlow()
    private var loading: Job? = null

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
        if (_state.value.section == null) load {
            delay(300) // until the typing stops
            first()
        }
    }

    fun next() = load {
        val s = _state.value
        if (s.byClass) return@load classes(s.rows, s.opened, s.opened + 1)
        val page = students.listStudents(s.rows.size / SHOWN + 1, SHOWN, s.query.trim().ifEmpty { null }, unreachable = s.unreachable.takeIf { it })
        _state.update { it.copy(rows = (it.rows + page.data).distinctBy { r -> r.id }, total = page.pagination.total) }
    }

    private suspend fun first() {
        val s = _state.value
        if (s.section != null) {
            val rows = whole(s.section)
            _state.update { it.copy(rows = rows, total = rows.size) }
        } else if (s.byClass) {
            val total = students.listStudents(1, 1).pagination.total
            _state.update { it.copy(total = total) }
            classes(emptyList(), 0, s.opened)
        } else {
            val page = students.listStudents(1, SHOWN, s.query.trim().ifEmpty { null }, unreachable = s.unreachable.takeIf { it })
            _state.update { it.copy(rows = page.data, total = page.pagination.total) }
        }
    }

    private suspend fun whole(section: Section) = all({ students.listStudents(it, 200, sectionId = section.id) }, { it.data }, { it.pagination }).sortedBy { it.rollNo ?: Int.MAX_VALUE }

    /** Puts classes after [rows], starting with number [from]: at least up to [to], and on until there is about a screen full. */
    private suspend fun classes(rows: List<StudentSummary>, from: Int, to: Int) {
        val sections = _state.value.sections
        var list = rows
        var n = from
        while (n < sections.size && (n < to || list.size < rows.size + SCREEN)) list = list + whole(sections[n++])
        _state.update { it.copy(rows = list.distinctBy { r -> r.id }, opened = n) }
    }

    private fun load(work: suspend () -> Unit) {
        loading?.cancel()
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            val failure = (apiCall { work() } as? ApiResult.Failure)?.error
            _state.update { it.copy(loading = false, failure = failure?.let { e -> if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected }) }
        }
    }

    private companion object {
        const val SHOWN = 50
        const val SCREEN = 12
    }
}

/** [attendance]: per cent of this month's days, null while there are none. */
data class StudentPage(val student: Student, val siblings: List<StudentSummary> = emptyList(), val attendance: String? = null)

@HiltViewModel
class StudentViewModel @Inject constructor(saved: SavedStateHandle, private val api: StudentsApi, private val reports: AttendanceReportsApi, private val session: SessionStore) : PageViewModel<StudentPage>() {
    private val id = saved.get<String>(STUDENT_ID)!!

    override suspend fun fetch() = coroutineScope {
        val admin = (session.state.value as? SessionState.SignedIn)?.me?.role == Role.ADMIN
        val today = SchoolTime.today()
        // The page is useful without these two, so neither of them can make it fail.
        val attendance = async { (apiCall { reports.getStudentAttendance(id, "${today.withDayOfMonth(1)}", "$today") } as? ApiResult.Success)?.value?.percentage }
        val family = async { if (admin) (apiCall { api.getStudentFamily(id) } as? ApiResult.Success)?.value?.members.orEmpty().filter { it.id != id } else emptyList() }
        StudentPage(api.getStudent(id), family.await(), attendance.await())
    }
}

/** [student] is null for a new one; [nextNumber] is the admission number it will probably get. */
data class FormData(val student: Student?, val classes: List<Pair<SchoolClass, List<Section>>>, val language: Language, val nextNumber: String?, val start: StudentForm)

@HiltViewModel
class StudentFormViewModel @Inject constructor(
    private val saved: SavedStateHandle, private val api: StudentsApi, private val settings: SettingsApi, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi,
) : PageViewModel<FormData>() {
    /** Read once: what the person changes is compared with what they were shown. */
    private var shown: FormData? = null

    override suspend fun fetch() = shown ?: read().also { shown = it }

    private suspend fun read() = coroutineScope {
        val id = saved.get<String>(STUDENT_ID)
        val student = async { id?.let { api.getStudent(it) } }
        val rooms = async { currentClasses(sessions, classes, sections) }
        val next = async { if (id == null) (apiCall { settings.previewAdmissionNumber() } as? ApiResult.Success)?.value?.next else null }
        val language = settings.getSchoolSettings().defaultLanguage
        val s = student.await()
        val section = saved.get<String>(SECTION_ID)?.takeIf { it != NO_SECTION }
        FormData(s, rooms.await(), language, next.await(), s?.let { formOf(it, language) } ?: StudentForm(sectionId = section, language = language))
    }

    fun save(form: StudentForm, then: () -> Unit) {
        val data = state.value.data ?: return
        change(::whyRefused, then) {
            if (data.student == null) api.createStudent(form.toCreate()) else api.updateStudent(data.student.id, form.toPatch(data.start))
        }
    }

    fun remove(then: () -> Unit) = change(then = then) { api.deleteStudent(state.value.data!!.student!!.id) }

    private fun whyRefused(r: ApiFailure.Refused): Int = when (r.code) {
        ErrorCode.DUPLICATE -> if (r.fields.any { it.field == "name" }) R.string.student_exists else R.string.student_number_taken
        ErrorCode.CONFLICT -> R.string.student_stopped
        else -> when (r.fields.firstOrNull()?.field) {
            "whatsapp_number" -> R.string.student_phone_wrong
            "father_cnic" -> R.string.student_cnic_wrong
            "date_of_birth" -> R.string.student_born_wrong
            else -> UiR.string.ui_unexpected
        }
    }
}

data class CardData(val card: QrCard, val sectionId: String?)

@HiltViewModel
class CardViewModel @Inject constructor(saved: SavedStateHandle, private val api: QRApi, private val students: StudentsApi) : PageViewModel<CardData>() {
    private val id = saved.get<String>(STUDENT_ID)!!

    override suspend fun fetch() = coroutineScope {
        val student = async { students.getStudent(id) }
        CardData(api.getStudentQr(id), student.await().enrollment.sectionId)
    }

    fun replace(then: () -> Unit) = change(then = then) { api.regenerateStudentQr(id) }

    /** Gets the sheet to print: this card, or those of [everyone] in the section. */
    fun sheet(everyone: Boolean, then: (ByteArray) -> Unit) {
        val section = state.value.data?.sectionId ?: return
        var pdf = ByteArray(0)
        change(then = { then(pdf) }) { pdf = withContext(Dispatchers.IO) { api.getSectionQrCards(section, if (everyone) null else id).use { it.bytes() } } }
    }
}

internal fun longDate(date: LocalDate, locale: java.util.Locale): String = date.format(java.time.format.DateTimeFormatter.ofPattern("d MMMM yyyy", locale))
