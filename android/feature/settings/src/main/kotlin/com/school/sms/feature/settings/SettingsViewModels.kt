package com.school.sms.feature.settings

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.PAGE
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AdmissionNumberPreview
import com.school.sms.core.network.api.AdmissionNumbering
import com.school.sms.core.network.api.AssignmentWrite
import com.school.sms.core.network.api.AttendanceSettings
import com.school.sms.core.network.api.ClassPatch
import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.ClassSubjectWrite
import com.school.sms.core.network.api.ClassSubjectsApi
import com.school.sms.core.network.api.ClassWrite
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.School
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.SchoolSettingsUpdate
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionPatch
import com.school.sms.core.network.api.SectionWrite
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionPatch
import com.school.sms.core.network.api.SessionWrite
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StaffApi
import com.school.sms.core.network.api.StaffUser
import com.school.sms.core.network.api.Subject
import com.school.sms.core.network.api.SubjectWrite
import com.school.sms.core.network.api.SubjectsApi
import com.school.sms.core.network.api.TeacherAssignment
import com.school.sms.core.network.api.TeacherCreate
import com.school.sms.core.network.api.TeacherUpdate
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.of
import com.school.sms.core.ui.page.PageViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import javax.inject.Inject

data class Overview(
    val school: School, val session: Session?, val classes: Int, val sections: Int, val subjects: Int, val teachers: Int,
    val attendance: AttendanceSettings, val nextNumber: String?,
)

@HiltViewModel
class OverviewViewModel @Inject constructor(
    private val settings: SettingsApi, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi,
    private val subjects: SubjectsApi, private val staff: StaffApi,
) : PageViewModel<Overview>() {
    override suspend fun fetch() = coroutineScope {
        val school = async { settings.getSchoolSettings() }
        val attendance = async { settings.getAttendanceSettings() }
        val next = async { (apiCall { settings.previewAdmissionNumber() } as? ApiResult.Success)?.value?.next } // refused while there is no session
        val subjectCount = async { subjects.listSubjects(1, 1).pagination.total }
        val teacherCount = async { staff.listTeachers(1, 1).pagination.total }
        val session = sessions.all().find { it.isCurrent }
        val list = session?.let { classes.all(it.id) }.orEmpty()
        Overview(school.await(), session, list.size, if (list.isEmpty()) 0 else sections.of(list).size, subjectCount.await(), teacherCount.await(), attendance.await(), next.await())
    }
}

@HiltViewModel
class SchoolViewModel @Inject constructor(private val api: SettingsApi) : PageViewModel<School>() {
    override suspend fun fetch() = api.getSchoolSettings()
    fun save(name: String, language: Language, then: () -> Unit) = change(then = then) { api.updateSchoolSettings(SchoolSettingsUpdate(name.trim(), language)) }
}

@HiltViewModel
class SessionsViewModel @Inject constructor(private val api: SessionsApi) : PageViewModel<List<Session>>() {
    override suspend fun fetch() = api.all()
    /** [id] is null for a new session. The first one becomes the current one by itself. */
    fun save(id: String?, start: LocalDate, end: LocalDate, then: () -> Unit) = change(R.string.session_taken, then = then) {
        val name = sessionName(start, end)
        if (id == null) api.createSession(SessionWrite(name, "$start", "$end")) else api.updateSession(id, SessionPatch(name, "$start", "$end"))
    }
    fun makeCurrent(id: String, then: () -> Unit) = change(then = then) { api.updateSession(id, SessionPatch(isCurrent = true)) }
    fun delete(id: String, then: () -> Unit) = change(R.string.session_in_use, then = then) { api.deleteSession(id) }
}

data class ClassList(val session: Session?, val classes: List<Pair<SchoolClass, List<Section>>> = emptyList())

@HiltViewModel
class ClassesViewModel @Inject constructor(private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi) : PageViewModel<ClassList>() {
    override suspend fun fetch(): ClassList {
        val session = sessions.all().find { it.isCurrent } ?: return ClassList(null)
        val list = classes.all(session.id)
        val rooms = if (list.isEmpty()) emptyMap() else sections.of(list).groupBy { it.classId }
        return ClassList(session, list.map { it to rooms[it.id].orEmpty() })
    }

    /** Students are put into sections, so a new class starts with one. */
    fun addClass(name: String, then: () -> Unit) = change(R.string.class_taken, then = then) {
        val now = state.value.data!!
        val made = classes.createSchoolClass(ClassWrite(now.session!!.id, name.trim(), (now.classes.maxOfOrNull { it.first.displayOrder } ?: 0) + 1))
        sections.createSection(SectionWrite(made.id, "A"))
    }
    fun renameClass(id: String, name: String, then: () -> Unit) = change(R.string.class_taken, then = then) { classes.updateSchoolClass(id, ClassPatch(name.trim())) }
    fun deleteClass(id: String, then: () -> Unit) = change(R.string.class_has_sections, then = then) { classes.deleteSchoolClass(id) }
    fun addSection(classId: String, name: String, then: () -> Unit) = change(R.string.section_taken, then = then) { sections.createSection(SectionWrite(classId, name.trim())) }
    fun renameSection(id: String, name: String, then: () -> Unit) = change(R.string.section_taken, then = then) { sections.updateSection(id, SectionPatch(name.trim())) }
    fun deleteSection(id: String, then: () -> Unit) = change(R.string.section_in_use, then = then) { sections.deleteSection(id) }
}

data class SubjectList(val classes: List<SchoolClass>, val subjects: List<Subject>, val studied: Map<String, List<ClassSubject>>)

@HiltViewModel
class SubjectsViewModel @Inject constructor(private val sessions: SessionsApi, private val classes: ClassesApi, private val subjects: SubjectsApi, private val classSubjects: ClassSubjectsApi) : PageViewModel<SubjectList>() {
    override suspend fun fetch(): SubjectList {
        val list = sessions.all().find { it.isCurrent }?.let { classes.all(it.id) }.orEmpty()
        return SubjectList(list, subjects.all(), all({ classSubjects.listClassSubjects(it, PAGE) }, { it.data }, { it.pagination }).groupBy { it.classId })
    }

    fun add(name: String, then: () -> Unit) = change(R.string.subject_taken, then = then) {
        subjects.createSubject(SubjectWrite(name.trim(), (state.value.data!!.subjects.maxOfOrNull { it.displayOrder } ?: 0) + 1))
    }

    fun save(classId: String, ticked: Set<String>, then: () -> Unit) = change(then = then) {
        val now = state.value.data!!
        val had = now.studied[classId].orEmpty()
        now.subjects.filter { s -> s.id in ticked && had.none { it.subjectId == s.id } }.forEach { classSubjects.createClassSubject(ClassSubjectWrite(classId, it.id, it.displayOrder)) }
        had.filter { it.subjectId !in ticked }.forEach { classSubjects.deleteClassSubject(it.id) }
    }
}

/** A teacher and the classes given to them in the current session. */
data class TeacherRow(val teacher: StaffUser, val given: List<TeacherAssignment>)

@HiltViewModel
class TeachersViewModel @Inject constructor(private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi, private val staff: StaffApi) : PageViewModel<List<TeacherRow>>() {
    override suspend fun fetch() = coroutineScope {
        val given = async { all({ staff.listTeacherAssignments(it, PAGE) }, { it.data }, { it.pagination }) }
        val teachers = async { staff.all() }
        val now = sessions.all().find { it.isCurrent }?.let { sections.of(classes.all(it.id)) }.orEmpty().map { it.id }.toSet()
        val mine = given.await().filter { it.sectionId in now }.groupBy { it.userId }
        teachers.await().map { TeacherRow(it, mine[it.id].orEmpty()) }
    }
}

/** What a teacher may send to the parents of their own classes. Nothing, unless the admin says so. */
data class MaySend(val results: Boolean = false, val diary: Boolean = false, val notices: Boolean = false)
internal val StaffUser.maySend get() = MaySend(canSendResults, canSendDiary, canSendNotices)

/** [teacher] is null while the account is not made yet. [subjects] are those of each class. */
data class TeacherData(val teacher: StaffUser?, val given: List<TeacherAssignment> = emptyList(), val sections: List<Section> = emptyList(), val subjects: Map<String, List<ClassSubject>> = emptyMap())

@HiltViewModel
class TeacherViewModel @Inject constructor(
    private val saved: SavedStateHandle, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi,
    private val classSubjects: ClassSubjectsApi, private val staff: StaffApi,
) : PageViewModel<TeacherData>() {
    private val id get() = saved.get<String>(ID).takeIf { it != NEW }

    override suspend fun fetch(): TeacherData {
        val id = id ?: return TeacherData(null)
        return coroutineScope {
            val teacher = async { staff.getTeacher(id) }
            val given = async { all({ staff.listTeacherAssignments(it, PAGE, userId = id) }, { it.data }, { it.pagination }) }
            val subjects = async { all({ classSubjects.listClassSubjects(it, PAGE) }, { it.data }, { it.pagination }).groupBy { it.classId } }
            val rooms = sessions.all().find { it.isCurrent }?.let { sections.of(classes.all(it.id)) }.orEmpty()
            val now = rooms.map { it.id }.toSet()
            TeacherData(teacher.await(), given.await().filter { it.sectionId in now }, rooms, subjects.await())
        }
    }

    /** Stays on the screen afterwards: the next step is to give the teacher a class. */
    fun create(name: String, email: String, password: String, send: MaySend) = change(R.string.teacher_email_taken, R.string.teacher_invalid) {
        saved[ID] = staff.createTeacher(TeacherCreate(name.trim(), email.trim(), temporaryPassword = password, canSendResults = send.results, canSendDiary = send.diary, canSendNotices = send.notices)).id
    }
    fun rename(name: String) = update(TeacherUpdate(name = name.trim()))
    /** Only what was changed here goes out: another admin may have changed the rest since this page was loaded. */
    fun allowSending(send: MaySend) {
        val now = state.value.data?.teacher?.maySend ?: return
        update(TeacherUpdate(canSendResults = send.results.takeIf { it != now.results }, canSendDiary = send.diary.takeIf { it != now.diary }, canSendNotices = send.notices.takeIf { it != now.notices }))
    }
    fun allowSignIn(allowed: Boolean, then: () -> Unit) = update(TeacherUpdate(isActive = allowed), then)
    fun setPassword(password: String, then: () -> Unit) = update(TeacherUpdate(temporaryPassword = password), then)
    private fun update(body: TeacherUpdate, then: () -> Unit = {}) = change(invalid = R.string.teacher_password_weak, then = then) { staff.updateTeacher(id!!, body) }

    fun give(section: String, subject: String?, then: () -> Unit) = change(R.string.teacher_has_it, then = then) {
        staff.createTeacherAssignment(AssignmentWrite(id!!, section, subject?.let { Clearable(it) }))
    }
    fun take(assignment: String, then: () -> Unit) = change(then = then) { staff.deleteTeacherAssignment(assignment) }

    companion object {
        const val ID = "teacherId"
        const val NEW = "new"
    }
}

@HiltViewModel
class AttendanceTimesViewModel @Inject constructor(private val api: SettingsApi) : PageViewModel<AttendanceSettings>() {
    override suspend fun fetch() = api.getAttendanceSettings()
    fun save(cutoff: String, off: List<Int>, then: () -> Unit) = change(then = then) { api.putAttendanceSettings(AttendanceSettings(cutoff, off.sorted())) }
}

/** [preview] is null while the school has no session. */
data class Numbering(val saved: AdmissionNumbering, val preview: AdmissionNumberPreview?)

@HiltViewModel
class NumberingViewModel @Inject constructor(private val api: SettingsApi) : PageViewModel<Numbering>() {
    override suspend fun fetch() = Numbering(api.getAdmissionNumbering(), (apiCall { api.previewAdmissionNumber() } as? ApiResult.Success)?.value)
    fun save(numbering: AdmissionNumbering, then: () -> Unit) = change(then = then) { api.putAdmissionNumbering(numbering) }
}
