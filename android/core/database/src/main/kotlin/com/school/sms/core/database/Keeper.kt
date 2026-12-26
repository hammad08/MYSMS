package com.school.sms.core.database

import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Connection
import com.school.sms.core.network.PAGE
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AttendanceReportsApi
import com.school.sms.core.network.api.ClassSubjectsApi
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.DiaryApi
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.GradingApi
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.MessageKind
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.NoticeStatus
import com.school.sms.core.network.api.NoticesApi
import com.school.sms.core.network.api.ResultsApi
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StaffApi
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.api.SubjectsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.currentClasses
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.YearMonth
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Reads ahead what the screens need, so that they also open without internet for classes nobody has looked at on this phone. The
 * answers are kept by the network layer; here is only what to ask for, and how often. It asks slowly: the school's server is small, and
 * the person in front of the phone comes first.
 */
@Singleton
class Keeper @Inject constructor(
    private val session: SessionStore, private val connection: Connection, private val answers: AnswerDao, private val attendance: AttendanceStore,
    private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi, private val classSubjects: ClassSubjectsApi, private val students: StudentsApi,
    private val settings: SettingsApi, private val exams: ExamsApi, private val results: ResultsApi, private val reports: AttendanceReportsApi, private val diary: DiaryApi,
    private val store: StudentsStore, private val setup: SetupDao, private val subjects: SubjectsApi, private val grading: GradingApi, private val staff: StaffApi,
    private val notices: NoticesApi, private val messages: MessagingApi,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null

    /** Does nothing while it is running already. */
    @Synchronized
    fun start() {
        if (job?.isActive != true) job = scope.launch { apiCall { refresh() } }
    }

    internal suspend fun refresh(pause: Long = PAUSE_MS) {
        val me = (session.state.value as? SessionState.SignedIn)?.me ?: return
        forgetOthers(me)
        answers.forgetOlder(connection.now().minus(OLD).toEpochMilli())
        setup.forgetSent(connection.now().minus(OLD).toEpochMilli())
        val list = currentClasses(sessions, classes, sections)
        settings.getAttendanceSettings()
        settings.getSchoolSettings()
        store.stock()
        val rooms = list.flatMap { it.second }
        val often = if (rooms.size > FEW) Duration.ofDays(1) else Duration.ofHours(1)
        suspend fun <T> ask(work: suspend () -> T): T {
            delay(pause)
            // Not when the last question was already answered from the phone: then there is nothing to be had.
            if (session.userId != me.id || connection.showing.value != null) throw Stop
            return work()
        }
        try {
            // The names first, for all classes: that is what people look for.
            for (room in rooms) if (!isKept(me, room.id, often)) apiCall { ask { students.getSectionStudents(room.id) } }
            if (me.role == Role.ADMIN && !isKept(me, SCHOOL, often)) {
                val done = apiCall {
                    ask { subjects.all() }
                    ask { all({ classSubjects.listClassSubjects(it, PAGE) }, { it.data }, { it.pagination }) }
                    for ((c) in list) ask { exams.getMaxMarks(c.id) }
                    ask { grading.getGrading() }
                    ask { grading.listGradingPresets() }
                    ask { settings.getAdmissionNumbering() }
                    ask { staff.all() }
                    ask { all({ staff.listTeacherAssignments(it, PAGE) }, { it.data }, { it.pagination }) }
                }
                if (done is ApiResult.Success) answers.write(AnswerRow(me.id, KEPT + SCHOOL, "", null, connection.now().toEpochMilli()))
            }
            if ((me.role == Role.ADMIN || "notices.send_scoped" in me.permissions) && !isKept(me, NOTICES, often)) {
                // What the list of notices shows, also to write and send one without internet.
                val done = apiCall {
                    ask { all({ notices.listNotices(it, PAGE, NoticeStatus.DRAFT) }, { it.data }, { it.pagination }) }
                    if (me.role != Role.ADMIN) ask { all({ notices.listNotices(it, PAGE, NoticeStatus.SENT) }, { it.data }, { it.pagination }) }
                    ask { messages.listMessageBatches(1, BATCHES, MessageKind.NOTICE.takeIf { me.role != Role.ADMIN }) }
                }
                if (done is ApiResult.Success) answers.write(AnswerRow(me.id, KEPT + NOTICES, "", null, connection.now().toEpochMilli()))
            }
            for ((c, own) in list) {
                val due = own.filter { !isKept(me, it.id, often) }
                if (due.isEmpty()) continue
                ask { all({ classSubjects.listClassSubjects(it, PAGE, c.id) }, { it.data }, { it.pagination }) }
                for (room in due) {
                    val done = apiCall {
                        ask { sections.getSection(room.id) }
                        ask { all({ students.listStudents(it, PAGE, sectionId = room.id) }, { it.data }, { it.pagination }) }
                        ask { exams.listTermStatus(room.id) }
                        for (term in 1..3) {
                            ask { exams.getMarks(room.id, term) }
                            ask { results.getSectionResults(room.id, term) } // also of an empty term: marks entered offline are added to it
                        }
                        val month = YearMonth.from(connection.now().atZone(ZoneId.of("Asia/Karachi")))
                        for (m in listOf(month, month.minusMonths(1))) {
                            ask { reports.getMonthlyAttendance(room.id, "$m") }
                            ask { diary.month(room.id, m) }
                        }
                    }
                    // A class that the server refuses must not hold up the others.
                    if (done is ApiResult.Failure && (done.error.isPassing || done.error.isSignedOut)) return
                    answers.write(AnswerRow(me.id, KEPT + room.id, "", null, connection.now().toEpochMilli()))
                }
            }
        } catch (_: Stop) {
        }
    }

    private object Stop : Exception() { private fun readResolve(): Any = Stop }

    private fun isKept(me: Me, room: String, often: Duration) = answers.read(me.id, KEPT + room)?.let { Duration.between(Instant.ofEpochMilli(it.at), connection.now()) < often } == true

    /** An admin gave this teacher other classes: what the phone knows of the old ones goes. */
    private suspend fun forgetOthers(me: Me) {
        val now = me.assignments.map { "${it.sectionId} ${it.subjectId}" }.sorted().joinToString("\n")
        val before = answers.read(me.id, ASSIGNED)
        if (before?.body == now) return
        if (before != null) {
            answers.forget(me.id)
            attendance.forgetLists(me.id)
        }
        answers.write(AnswerRow(me.id, ASSIGNED, now, null, Long.MAX_VALUE))
    }

    companion object {
        /** How many sends the list of notices shows at first. */
        const val BATCHES = 30
        private const val NOTICES = "notices"
        internal const val KEPT = "#kept "
        private const val SCHOOL = "school"
        private const val ASSIGNED = "#assigned"
        private const val FEW = 8
        private const val PAUSE_MS = 900L
        private val OLD: Duration = Duration.ofDays(120)
    }
}
