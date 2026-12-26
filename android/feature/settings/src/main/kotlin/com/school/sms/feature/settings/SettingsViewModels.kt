package com.school.sms.feature.settings

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.database.SetupChange.Companion.add
import com.school.sms.core.database.SetupChange.Companion.change
import com.school.sms.core.database.SetupChange.Companion.remove
import com.school.sms.core.database.SetupChange.Companion.settings
import com.school.sms.core.database.SetupStep
import com.school.sms.core.database.SetupStore
import com.school.sms.core.database.fields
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
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.page.PageViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import javax.inject.Inject

/** Of a form that is saved as a whole, only what the person changed: another admin may have changed the rest. */
private fun JsonObject.newIn(shown: JsonObject) = JsonObject(filter { (f, v) -> v != shown[f] })

data class Overview(val school: School, val session: Session?, val attendance: AttendanceSettings, val nextNumber: String?)

@HiltViewModel
class OverviewViewModel @Inject constructor(private val settings: SettingsApi, private val sessions: SessionsApi) : PageViewModel<Overview>() {
    override suspend fun fetch() = coroutineScope {
        val school = async { settings.getSchoolSettings() }
        val attendance = async { settings.getAttendanceSettings() }
        val next = async { (apiCall { settings.previewAdmissionNumber() } as? ApiResult.Success)?.value?.next } // refused while there is no session
        Overview(school.await(), sessions.all().find { it.isCurrent }, attendance.await(), next.await())
    }
}

@HiltViewModel
class SchoolViewModel @Inject constructor(private val api: SettingsApi, private val setup: SetupStore) : PageViewModel<School>() {
    override val phoneFirst get() = false

    override suspend fun fetch() = api.getSchoolSettings()
    fun save(name: String, language: Language, then: () -> Unit) = change(then = then) {
        val shown = state.value.data!!.fields()
        setup.save(settings(SetupStep.PATCH, "settings/school", name.trim(), shown, SchoolSettingsUpdate(name.trim(), language).fields().newIn(shown)))
    }
}

@HiltViewModel
class SessionsViewModel @Inject constructor(private val api: SessionsApi, private val setup: SetupStore) : PageViewModel<List<Session>>() {
    override suspend fun fetch() = api.all()
    /** [id] is null for a new session. The first one becomes the current one by itself. */
    fun save(id: String?, start: LocalDate, end: LocalDate, then: () -> Unit) = change(R.string.session_taken, then = then) {
        val name = sessionName(start, end)
        if (id == null) setup.save(add("sessions", name, SessionWrite(name, "$start", "$end").fields())) else {
            val shown = shown(id)
            setup.save(change("sessions", id, name, shown.fields(), SessionPatch(name, "$start", "$end").fields().newIn(shown.fields())))
        }
    }
    fun makeCurrent(id: String, then: () -> Unit) = change(then = then) { setup.save(change("sessions", id, shown(id).name, shown(id).fields(), SessionPatch(isCurrent = true).fields())) }
    fun delete(id: String, then: () -> Unit) = change(R.string.session_in_use, then = then) { setup.save(remove("sessions", id, shown(id).name)) }
    private fun shown(id: String) = state.value.data!!.first { it.id == id }
}

data class ClassList(val session: Session?, val classes: List<Pair<SchoolClass, List<Section>>> = emptyList())

@HiltViewModel
class ClassesViewModel @Inject constructor(private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi, private val setup: SetupStore) : PageViewModel<ClassList>() {
    override suspend fun fetch(): ClassList {
        val session = sessions.all().find { it.isCurrent } ?: return ClassList(null)
        val list = classes.all(session.id)
        val rooms = if (list.isEmpty()) emptyMap() else sections.of(list).groupBy { it.classId }
        return ClassList(session, list.map { it to rooms[it.id].orEmpty() })
    }

    /** Students are put into sections, so a new class starts with one. */
    fun addClass(name: String, then: () -> Unit) = change(R.string.class_taken, then = then) {
        val now = state.value.data!!
        val made = add("classes", name.trim(), ClassWrite(now.session!!.id, name.trim(), (now.classes.maxOfOrNull { it.first.displayOrder } ?: 0) + 1).fields())
        setup.save(made, section(made.id, name.trim(), "A"))
    }
    private fun section(classId: String, className: String, name: String) = add("sections", sectionLabel(className, name), SectionWrite(classId, name).fields(), buildJsonObject { put("class_name", className) })
    private fun shown(id: String) = state.value.data!!.classes.first { it.first.id == id }.first
    private fun shownSection(id: String) = state.value.data!!.classes.flatMap { it.second }.first { it.id == id }
    fun renameClass(id: String, name: String, then: () -> Unit) = change(R.string.class_taken, then = then) { setup.save(change("classes", id, name.trim(), shown(id).fields(), ClassPatch(name.trim()).fields())) }
    fun deleteClass(id: String, then: () -> Unit) = change(R.string.class_has_sections, then = then) { setup.save(remove("classes", id, shown(id).name)) }
    fun addSection(classId: String, name: String, then: () -> Unit) = change(R.string.section_taken, then = then) { setup.save(section(classId, shown(classId).name, name.trim())) }
    fun renameSection(id: String, name: String, then: () -> Unit) = change(R.string.section_taken, then = then) {
        val shown = shownSection(id)
        setup.save(change("sections", id, sectionLabel(shown.className, name.trim()), shown.fields(), SectionPatch(name.trim()).fields()))
    }
    fun deleteSection(id: String, then: () -> Unit) = change(R.string.section_in_use, then = then) { setup.save(remove("sections", id, shownSection(id).run { sectionLabel(className, name) })) }
}

data class SubjectList(val classes: List<SchoolClass>, val subjects: List<Subject>, val studied: Map<String, List<ClassSubject>>)

@HiltViewModel
class SubjectsViewModel @Inject constructor(private val sessions: SessionsApi, private val classes: ClassesApi, private val subjects: SubjectsApi, private val classSubjects: ClassSubjectsApi, private val setup: SetupStore) : PageViewModel<SubjectList>() {
    override suspend fun fetch(): SubjectList {
        val list = sessions.all().find { it.isCurrent }?.let { classes.all(it.id) }.orEmpty()
        return SubjectList(list, subjects.all(), all({ classSubjects.listClassSubjects(it, PAGE) }, { it.data }, { it.pagination }).groupBy { it.classId })
    }

    fun add(name: String, then: () -> Unit) = change(R.string.subject_taken, then = then) {
        setup.save(add("subjects", name.trim(), SubjectWrite(name.trim(), (state.value.data!!.subjects.maxOfOrNull { it.displayOrder } ?: 0) + 1).fields()))
    }

    fun save(classId: String, ticked: Set<String>, then: () -> Unit) = change(then = then) {
        val now = state.value.data!!
        val had = now.studied[classId].orEmpty()
        val room = now.classes.first { it.id == classId }.name
        val new = now.subjects.filter { s -> s.id in ticked && had.none { it.subjectId == s.id } }
            .map { add("class-subjects", "${it.name}, $room", ClassSubjectWrite(classId, it.id, it.displayOrder).fields(), buildJsonObject { put("subject_name", it.name) }) }
        setup.save(*(new + had.filter { it.subjectId !in ticked }.map { remove("class-subjects", it.id, "${it.subjectName}, $room") }).toTypedArray())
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
    private val classSubjects: ClassSubjectsApi, private val staff: StaffApi, private val setup: SetupStore,
) : PageViewModel<TeacherData>() {
    override val phoneFirst get() = false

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
        val body = TeacherCreate(name.trim(), email.trim(), temporaryPassword = password, canSendResults = send.results, canSendDiary = send.diary, canSendNotices = send.notices)
        val made = add("teachers", name.trim(), body.fields())
        setup.save(made)
        saved[ID] = made.id
    }
    fun rename(name: String) = update(TeacherUpdate(name = name.trim()))
    /** Only what was changed here goes out: another admin may have changed the rest since this page was loaded. */
    fun allowSending(send: MaySend) {
        val now = state.value.data?.teacher?.maySend ?: return
        update(TeacherUpdate(canSendResults = send.results.takeIf { it != now.results }, canSendDiary = send.diary.takeIf { it != now.diary }, canSendNotices = send.notices.takeIf { it != now.notices }))
    }
    fun allowSignIn(allowed: Boolean, then: () -> Unit) = update(TeacherUpdate(isActive = allowed), then)
    fun setPassword(password: String, then: () -> Unit) = update(TeacherUpdate(temporaryPassword = password), then)
    private fun update(body: TeacherUpdate, then: () -> Unit = {}) = change(invalid = R.string.teacher_password_weak, then = then) {
        val shown = state.value.data!!.teacher!!
        setup.save(change("teachers", shown.id, shown.name, shown.fields(), body.fields()))
    }

    fun give(section: String, subject: String?, then: () -> Unit) = change(R.string.teacher_has_it, then = then) {
        val now = state.value.data!!
        val room = now.sections.first { it.id == section }.let { "${it.className} ${it.name}" }
        val name = now.subjects.values.flatten().find { it.subjectId == subject }?.subjectName
        setup.save(add("teacher-assignments", listOfNotNull(now.teacher!!.name, room, name).joinToString(), AssignmentWrite(now.teacher.id, section, subject?.let { Clearable(it) }).fields(), buildJsonObject {
            put("teacher_name", now.teacher.name)
            put("section_label", room)
            put("subject_name", name)
        }))
    }
    fun take(assignment: String, then: () -> Unit) = change(then = then) {
        val given = state.value.data!!.given.first { it.id == assignment }
        setup.save(remove("teacher-assignments", assignment, listOfNotNull(given.teacherName, given.sectionLabel, given.subjectName).joinToString()))
    }

    companion object {
        const val ID = "teacherId"
        const val NEW = "new"
    }
}

@HiltViewModel
class AttendanceTimesViewModel @Inject constructor(private val api: SettingsApi, private val setup: SetupStore) : PageViewModel<AttendanceSettings>() {
    override val phoneFirst get() = false

    override suspend fun fetch() = api.getAttendanceSettings()
    fun save(cutoff: String, off: List<Int>, then: () -> Unit) = change(then = then) { setup.save(settings(SetupStep.PUT, "settings/attendance", "", state.value.data!!.fields(), AttendanceSettings(cutoff, off.sorted()).fields())) }
}

/** [preview] is null while the school has no session. */
data class Numbering(val saved: AdmissionNumbering, val preview: AdmissionNumberPreview?)

@HiltViewModel
class NumberingViewModel @Inject constructor(private val api: SettingsApi, private val setup: SetupStore) : PageViewModel<Numbering>() {
    override val phoneFirst get() = false

    override suspend fun fetch() = Numbering(api.getAdmissionNumbering(), (apiCall { api.previewAdmissionNumber() } as? ApiResult.Success)?.value)
    fun save(numbering: AdmissionNumbering, then: () -> Unit) = change(then = then) { setup.save(settings(SetupStep.PUT, "settings/admission-numbering", "", state.value.data!!.saved.fields(), numbering.fields())) }
}
