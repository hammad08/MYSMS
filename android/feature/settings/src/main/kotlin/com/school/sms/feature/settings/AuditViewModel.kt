package com.school.sms.feature.settings

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.SessionState
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AuditApi
import com.school.sms.core.network.api.AuditLog
import com.school.sms.core.network.api.StaffApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.ui.SchoolTime
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

enum class AuditWhen(@StringRes val label: Int, val days: Long?) {
    TODAY(R.string.log_today, 0), WEEK(R.string.log_week, 6), MONTH(R.string.log_month, 29), ALL(R.string.log_all_time, null)
}

/** [entity]: the server's words for what was changed. */
enum class AuditWhat(@StringRes val label: Int, val entity: String?) {
    ALL(R.string.log_everything, null), SENT(R.string.log_what_sent, "message_batch,message"), MARKS(R.string.log_what_marks, "mark,subject_term_max"), RESULTS(R.string.log_what_results, "result_publication"),
    ATTENDANCE(R.string.log_what_attendance, "attendance,attendance_day"), STUDENTS(R.string.log_what_students, "student"), DIARY(R.string.log_what_diary, "diary"), NOTICES(R.string.log_what_notices, "notice"),
    STAFF(R.string.log_what_staff, "staff,teacher_assignment"), SETTINGS(R.string.log_what_settings, "school,school_settings,session,class,section,subject,class_subject,grading_scheme"),
}

data class AuditFilter(val who: String? = null, val what: AuditWhat = AuditWhat.ALL, val period: AuditWhen = AuditWhen.WEEK)

data class AuditUiState(
    val people: List<Pair<String, String>> = emptyList(),
    val filter: AuditFilter = AuditFilter(),
    val entries: List<AuditLog> = emptyList(),
    val more: Boolean = false,
    val loading: Boolean = true,
    @StringRes val failure: Int? = null,
)

@HiltViewModel
class AuditViewModel @Inject constructor(private val api: AuditApi, private val staff: StaffApi, private val session: SessionStore) : ViewModel() {
    private val _state = MutableStateFlow(AuditUiState())
    val state: StateFlow<AuditUiState> = _state.asStateFlow()
    private var loading: Job? = null
    private var page = 0

    init {
        filter(AuditFilter())
        viewModelScope.launch {
            val me = (session.state.value as? SessionState.SignedIn)?.me
            val teachers = (apiCall { staff.all() } as? ApiResult.Success)?.value.orEmpty().map { it.id to it.name }
            _state.update { it.copy(people = listOfNotNull(me?.let { m -> m.id to m.name }) + teachers) }
        }
    }

    fun filter(filter: AuditFilter) {
        loading?.cancel()
        page = 0
        _state.update { it.copy(filter = filter, entries = emptyList(), more = false) }
        next()
    }

    fun next() {
        if (loading?.isActive == true) return
        val f = _state.value.filter
        _state.update { it.copy(loading = true, failure = null) }
        loading = viewModelScope.launch {
            val from = f.period.days?.let { SchoolTime.today().minusDays(it).atStartOfDay(SchoolTime.zone).toInstant().toString() }
            when (val r = apiCall { api.listAuditLogs(page + 1, 50, f.what.entity, f.who, from) }) {
                is ApiResult.Success -> {
                    page++
                    // Something logged meanwhile moves the pages on: the last lines of one come again on the next.
                    _state.update { s -> s.copy(entries = (s.entries + r.value.data).distinctBy { it.id }, more = page < r.value.pagination.totalPages, loading = false) }
                }
                is ApiResult.Failure -> _state.update { it.copy(loading = false, failure = if (r.error == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected) }
            }
        }
    }
}

internal fun byDay(entries: List<AuditLog>): Map<LocalDate, List<AuditLog>> = entries.groupBy { SchoolTime.today(java.time.Instant.parse(it.createdAt)) }

/** What was changed, by name, as far as the server noted one: a teacher with the class and subject, a section with its class, marks with class, subject and term. */
internal fun nameOf(entry: AuditLog, separator: String, term: String): String? = listOfNotNull(entry.after, entry.before).firstNotNullOfOrNull { o ->
    fun word(key: String) = (o[key] as? JsonPrimitive)?.contentOrNull
    when (entry.entity) {
        "teacher_assignment" -> listOfNotNull(word("teacher_name"), word("section_label"), word("subject_name")).ifEmpty { null }?.joinToString(separator)
        "section" -> listOfNotNull(word("class_name"), word("name")).ifEmpty { null }?.joinToString(" ")
        "mark", "result_publication" -> word("section_label")?.let { listOfNotNull(it, word("subject_name"), word("term_no")?.toIntOrNull()?.let { term.format(it) }).joinToString(separator) }
        else -> word("subject_name") ?: word("name") ?: word("title")
    }
}

/** Admins come from the platform owner, with the same actions as teachers. */
@StringRes
internal fun actionText(entry: AuditLog): Int {
    val admin = (entry.after?.get("role") as? JsonPrimitive)?.contentOrNull == "admin"
    return when {
        admin && entry.action == "staff.create" -> R.string.log_admin_create
        admin && entry.action == "staff.password_reset" -> R.string.log_admin_password
        else -> actionText(entry.action)
    }
}

/** Every action the server writes to its log; a new one shows as "something was changed" until it is added here. */
@StringRes
internal fun actionText(action: String): Int = when (action) {
    "assignment.create" -> R.string.log_assignment_create
    "assignment.update" -> R.string.log_assignment_update
    "assignment.delete" -> R.string.log_assignment_delete
    "attendance.save" -> R.string.log_attendance_save
    "attendance.sync" -> R.string.log_attendance_sync
    "attendance.correct" -> R.string.log_attendance_correct
    "class.create" -> R.string.log_class_create
    "class.update" -> R.string.log_class_update
    "class.delete" -> R.string.log_class_delete
    "section.create" -> R.string.log_section_create
    "section.update" -> R.string.log_section_update
    "section.delete" -> R.string.log_section_delete
    "session.create" -> R.string.log_session_create
    "session.update" -> R.string.log_session_update
    "session.set_current" -> R.string.log_session_current
    "session.delete" -> R.string.log_session_delete
    "subject.create" -> R.string.log_subject_create
    "subject.update" -> R.string.log_subject_update
    "subject.delete" -> R.string.log_subject_delete
    "class_subject.create" -> R.string.log_class_subject_create
    "class_subject.update" -> R.string.log_class_subject_update
    "class_subject.delete" -> R.string.log_class_subject_delete
    "diary.create" -> R.string.log_diary_create
    "diary.update" -> R.string.log_diary_update
    "diary.delete" -> R.string.log_diary_delete
    "diary.send" -> R.string.log_diary_send
    "notice.create" -> R.string.log_notice_create
    "notice.update" -> R.string.log_notice_update
    "notice.send" -> R.string.log_notice_send
    "exams.max_marks_update" -> R.string.log_max_marks
    "marks.set" -> R.string.log_marks_set
    "marks.update" -> R.string.log_marks_update
    "marks.clear" -> R.string.log_marks_clear
    "results.publish" -> R.string.log_results_publish
    "results.unpublish" -> R.string.log_results_unpublish
    "results.send" -> R.string.log_results_send
    "message.retry", "message.batch_retry_failed" -> R.string.log_message_retry
    "message.cancel", "message.batch_cancel" -> R.string.log_message_cancel
    "school.create" -> R.string.log_school_create
    "school.update", "settings.school_update" -> R.string.log_school_update
    "settings.admission_numbering" -> R.string.log_numbering
    "settings.attendance" -> R.string.log_attendance_times
    "settings.pass_mark_preset" -> R.string.log_pass_mark
    "staff.create" -> R.string.log_staff_create
    "staff.update" -> R.string.log_staff_update
    "staff.can_send_change" -> R.string.log_staff_can_send
    "staff.password_reset" -> R.string.log_staff_password
    "staff.delete" -> R.string.log_staff_delete
    "student.created" -> R.string.log_student_create
    "student.updated" -> R.string.log_student_update
    "student.deleted" -> R.string.log_student_delete
    "student.restored" -> R.string.log_student_restore
    "students.import" -> R.string.log_students_import
    "student.guardians_replaced" -> R.string.log_student_guardians
    "student.whatsapp_opt_in_changed" -> R.string.log_student_opt_in
    "student.qr_regenerate" -> R.string.log_student_card
    else -> if (action.startsWith("grading")) R.string.log_grading else R.string.log_other
}
