// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
@file:Suppress("unused")

package com.school.sms.core.network.api

import com.school.sms.core.network.Clearable
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable
data class AdminCreate(
    val name: String,
    val email: String,
    val phone: String? = null,
    @SerialName("preferred_language") val preferredLanguage: Language? = null,
    /** If omitted, the identity provider sends an invite. */
    @SerialName("temporary_password") val temporaryPassword: String? = null,
)

@Serializable
data class AdminUpdate(
    /** A new password from the platform owner, for an admin who forgot theirs. */
    @SerialName("temporary_password") val temporaryPassword: String,
)

/** What the next generated number would look like. Read only: does not consume the counter. */
@Serializable
data class AdmissionNumberPreview(
    val next: String,
    val year: Int,
    @SerialName("example_after") val exampleAfter: List<String>,
    val counter: Int,
)

@Serializable
data class AdmissionNumbering(
    val prefix: String?,
    @SerialName("include_year") val includeYear: Boolean,
    val digits: Int,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
data class ApplyPresetRequest(
    @SerialName("pass_mark") val passMark: Int,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
data class AssignmentPatch(
    @SerialName("section_id") val sectionId: String? = null,
    @SerialName("subject_id") val subjectId: Clearable<String>? = null,
)

@Serializable
data class AssignmentWrite(
    @SerialName("user_id") val userId: String,
    @SerialName("section_id") val sectionId: String,
    @SerialName("subject_id") val subjectId: Clearable<String>? = null,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

@Serializable
data class AttendanceConflict(
    val id: String,
    @SerialName("student_id") val studentId: String,
    @SerialName("student_name") val studentName: String,
    val date: String,
    val kept: AttendanceEntry,
    @SerialName("rejected_status") val rejectedStatus: AttendanceStatus,
    @SerialName("rejected_source") val rejectedSource: AttendanceSource,
    @SerialName("rejected_at") val rejectedAt: String,
    val resolved: Boolean,
)

@Serializable
data class AttendanceConflictPage(
    val data: List<AttendanceConflict>,
    val pagination: Pagination,
)

/** Sections of the session on that day that have children. day_off: a weekly holiday, so no attendance is taken. */
@Serializable
data class AttendanceDayStatus(
    val date: String,
    @SerialName("day_off") val dayOff: Boolean,
    val sections: List<SectionDayStatus>,
)

@Serializable
data class AttendanceEntry(
    val id: String,
    @SerialName("enrollment_id") val enrollmentId: String,
    @SerialName("student_id") val studentId: String,
    @SerialName("student_name") val studentName: String,
    @SerialName("roll_no") val rollNo: Int?,
    val date: String,
    val status: AttendanceStatus,
    val source: AttendanceSource,
    @SerialName("marked_at") val markedAt: String,
    @SerialName("marked_by") val markedBy: String,
    @SerialName("marked_by_name") val markedByName: String?,
    @SerialName("client_uuid") val clientUuid: String?,
    val corrected: Boolean,
    /** When the entry was last corrected. */
    @SerialName("corrected_at") val correctedAt: String?,
    @SerialName("correction_reason") val correctionReason: String?,
)

/** late_cutoff default 08:30. weekly_off uses 0=Sunday. */
@Serializable
data class AttendanceSettings(
    @SerialName("late_cutoff") val lateCutoff: String,
    @SerialName("weekly_off") val weeklyOff: List<Int>,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
enum class AttendanceSource(val value: String) {
    @SerialName("qr") QR("qr"),
    @SerialName("manual") MANUAL("manual"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
enum class AttendanceStatus(val value: String) {
    @SerialName("present") PRESENT("present"),
    @SerialName("absent") ABSENT("absent"),
    @SerialName("late") LATE("late"),
    @SerialName("leave") LEAVE("leave"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class Audience(
    @SerialName("audience_type") val audienceType: AudienceType,
    /** class id, section id or student id; null for all. */
    @SerialName("audience_ref") val audienceRef: Clearable<String>? = null,
)

@Serializable
enum class AudienceType(val value: String) {
    @SerialName("all") ALL("all"),
    @SerialName("class") CLASS("class"),
    @SerialName("section") SECTION("section"),
    @SerialName("student") STUDENT("student"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class AuditLog(
    val id: String,
    @SerialName("school_id") val schoolId: String?,
    @SerialName("actor_id") val actorId: String?,
    @SerialName("actor_name") val actorName: String?,
    val action: String,
    val entity: String,
    @SerialName("entity_id") val entityId: String?,
    /** Sanitised: secrets, CNIC and full phone numbers removed. */
    val before: JsonObject?,
    val after: JsonObject?,
    val reason: String?,
    @SerialName("request_id") val requestId: String?,
    @SerialName("created_at") val createdAt: String,
)

@Serializable
data class AuditLogPage(
    val data: List<AuditLog>,
    val pagination: Pagination,
)

@Serializable
data class BatchCancelResult(
    @SerialName("batch_id") val batchId: String,
    val cancelled: Int,
)

@Serializable
data class BatchDetail(
    val id: String,
    val kind: MessageKind,
    val label: String?,
    /** What was sent: section_id and term_no, diary_id and version, or notice_id and audience. */
    val ref: JsonObject,
    @SerialName("created_by_name") val createdByName: String?,
    @SerialName("created_at") val createdAt: String,
    val status: BatchStatus,
    val total: Int,
    @SerialName("skipped_at_enqueue") val skippedAtEnqueue: Int,
    val duplicates: Int,
    val counts: BatchDetailCounts,
    @SerialName("cancelled_at") val cancelledAt: String?,
    val messages: List<Message>,
)

@Serializable
data class BatchDetailCounts(
    val pending: Int,
    val sent: Int,
    val delivered: Int,
    val read: Int,
    val failed: Int,
    val skipped: Int,
    val cancelled: Int,
)

@Serializable
enum class BatchStatus(val value: String) {
    @SerialName("sending") SENDING("sending"),
    @SerialName("completed") COMPLETED("completed"),
    @SerialName("cancelled") CANCELLED("cancelled"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class ClassPatch(
    val name: String? = null,
    @SerialName("display_order") val displayOrder: Int? = null,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
data class ClassSubject(
    val id: String,
    @SerialName("class_id") val classId: String,
    @SerialName("subject_id") val subjectId: String,
    @SerialName("subject_name") val subjectName: String,
    @SerialName("display_order") val displayOrder: Int,
)

@Serializable
data class ClassSubjectPage(
    val data: List<ClassSubject>,
    val pagination: Pagination,
)

@Serializable
data class ClassSubjectPatch(
    @SerialName("class_id") val classId: String? = null,
    @SerialName("subject_id") val subjectId: String? = null,
    @SerialName("display_order") val displayOrder: Int? = null,
)

@Serializable
data class ClassSubjectWrite(
    @SerialName("class_id") val classId: String,
    @SerialName("subject_id") val subjectId: String,
    @SerialName("display_order") val displayOrder: Int? = null,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

@Serializable
data class ClassWrite(
    @SerialName("session_id") val sessionId: String,
    val name: String,
    @SerialName("display_order") val displayOrder: Int? = null,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

/** base_status is the status that the person saw. With it, the same correction may be sent again, and it is refused (409) when somebody else changed the entry meanwhile. */
@Serializable
data class CorrectionRequest(
    val status: AttendanceStatus,
    val reason: String,
    @SerialName("base_status") val baseStatus: AttendanceStatus? = null,
)

/** Term 3 only: (O1+O2+O3)/(T1+T2+T3). Passes on its own cumulative percentage. Values are null while a mark or maximum of any term is missing. */
@Serializable
data class CumulativeSubject(
    val subject: String,
    @SerialName("max_total") val maxTotal: String?,
    @SerialName("obtained_total") val obtainedTotal: String?,
    val percentage: String?,
    val grade: String?,
    val passed: Boolean?,
    @SerialName("term_max") val termMax: List<String?>,
    @SerialName("term_obtained") val termObtained: List<String?>,
    /** The student was absent in that term. It counts as 0. */
    @SerialName("term_absent") val termAbsent: List<Boolean>,
)

@Serializable
data class DailyReport(
    @SerialName("section_id") val sectionId: String,
    val date: String,
    /** False until Save attendance. Until then counts are zero and entries is empty; see /attendance/review for scans. */
    val taken: Boolean,
    val counts: DailyReportCounts,
    val entries: List<AttendanceEntry>,
)

@Serializable
data class DailyReportCounts(
    val present: Int,
    val absent: Int,
    val late: Int,
    val leave: Int,
    val unmarked: Int,
)

/** One diary per section per day (409 if it exists; PATCH it). */
@Serializable
data class DiaryCreate(
    @SerialName("section_id") val sectionId: String,
    val date: String,
    val lines: List<DiaryLineWrite>,
)

@Serializable
data class DiaryEntry(
    val id: String,
    @SerialName("section_id") val sectionId: String,
    @SerialName("section_label") val sectionLabel: String,
    val date: String,
    val lines: List<DiaryLine>,
    val version: Int,
    @SerialName("last_sent_version") val lastSentVersion: Int?,
    @SerialName("created_by") val createdBy: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class DiaryEntryPage(
    val data: List<DiaryEntry>,
    val pagination: Pagination,
)

@Serializable
data class DiaryLine(
    @SerialName("subject_id") val subjectId: String,
    @SerialName("subject_name") val subjectName: String?,
    val homework: String,
    val notes: String?,
    val deadline: String?,
)

@Serializable
data class DiaryLineWrite(
    @SerialName("subject_id") val subjectId: String,
    val homework: String,
    val notes: Clearable<String>? = null,
    val deadline: Clearable<String>? = null,
)

/** Replaces lines; raises version unless nothing changed. A subject teacher replaces only the lines of their own subjects. */
@Serializable
data class DiaryPatch(
    val lines: List<DiaryLineWrite>,
    /** The version being edited; 409 if the diary has changed since. */
    @SerialName("base_version") val baseVersion: Int? = null,
)

/** Omit student_ids for all eligible students of the section. Teacher: own sections only. */
@Serializable
data class DiarySendRequest(
    @SerialName("student_ids") val studentIds: List<String>? = null,
    /** The version the sender has read; 409 and nothing is sent if the diary has changed since. */
    val version: Int? = null,
)

@Serializable
data class DiaryVersion(
    val version: Int,
    val lines: List<DiaryLine>,
    @SerialName("edited_by") val editedBy: String,
    @SerialName("edited_at") val editedAt: String,
    @SerialName("sent_at") val sentAt: String?,
)

@Serializable
data class DiaryVersionList(
    val data: List<DiaryVersion>,
)

@Serializable
data class Enrollment(
    val id: String,
    @SerialName("session_id") val sessionId: String,
    @SerialName("class_id") val classId: String,
    @SerialName("class_name") val className: String,
    @SerialName("section_id") val sectionId: String,
    @SerialName("section_name") val sectionName: String,
    @SerialName("roll_no") val rollNo: Int?,
)

/** Single error envelope used by every non-2xx response. */
@Serializable
data class ErrorBody(
    val error: ErrorDetail,
)

/** Stable machine code. */
@Serializable
enum class ErrorCode(val value: String) {
    @SerialName("validation_failed") VALIDATION_FAILED("validation_failed"),
    @SerialName("unauthenticated") UNAUTHENTICATED("unauthenticated"),
    @SerialName("invalid_credentials") INVALID_CREDENTIALS("invalid_credentials"),
    @SerialName("forbidden") FORBIDDEN("forbidden"),
    @SerialName("not_found") NOT_FOUND("not_found"),
    @SerialName("conflict") CONFLICT("conflict"),
    @SerialName("duplicate") DUPLICATE("duplicate"),
    @SerialName("locked") LOCKED("locked"),
    @SerialName("incomplete_results") INCOMPLETE_RESULTS("incomplete_results"),
    @SerialName("rate_limited") RATE_LIMITED("rate_limited"),
    @SerialName("unprocessable") UNPROCESSABLE("unprocessable"),
    @SerialName("upstream_error") UPSTREAM_ERROR("upstream_error"),
    @SerialName("internal_error") INTERNAL_ERROR("internal_error"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class ErrorDetail(
    val code: ErrorCode,
    val message: String,
    /** Field-level validation errors, or other structured context (for example the blocking students of a refused send). */
    val details: List<FieldError>,
    @SerialName("request_id") val requestId: String,
)

/** Admin only. */
@Serializable
data class FamilyView(
    @SerialName("family_id") val familyId: String?,
    val members: List<StudentSummary>,
)

@Serializable
data class FieldError(
    val field: String,
    val code: String,
    val message: String,
)

@Serializable
enum class Gender(val value: String) {
    @SerialName("M") M("M"),
    @SerialName("F") F("F"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class GradeBand(
    val grade: String,
    @SerialName("min_pct") val minPct: String,
    @SerialName("max_pct") val maxPct: String,
    @SerialName("is_fail") val isFail: Boolean,
)

@Serializable
data class GradingPreset(
    @SerialName("pass_mark") val passMark: Int,
    val bands: List<GradeBand>,
)

@Serializable
data class GradingPresetList(
    val data: List<GradingPreset>,
)

@Serializable
data class GradingScheme(
    val id: String,
    val name: String,
    @SerialName("pass_mark") val passMark: Int,
    @SerialName("is_active") val isActive: Boolean,
    /** True when a published result uses this scheme version; edits then need unpublish. */
    val frozen: Boolean,
    val bands: List<GradeBand>,
)

/** Bands must cover 0-100 with no gaps/overlaps; fail band must end just below the pass mark. */
@Serializable
data class GradingUpdate(
    val name: String? = null,
    @SerialName("pass_mark") val passMark: Int,
    val bands: List<GradeBand>,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

/** Contact for a student. Messages go to the primary guardian number only. */
@Serializable
data class Guardian(
    val id: String,
    val relation: Relation,
    val name: String,
    /** Full number only for admin. */
    @SerialName("whatsapp_number") val whatsappNumber: String?,
    @SerialName("whatsapp_number_masked") val whatsappNumberMasked: String,
    @SerialName("is_primary") val isPrimary: Boolean,
    @SerialName("whatsapp_opt_in") val whatsappOptIn: Boolean,
    /** The parent replied STOP on WhatsApp. */
    @SerialName("opted_out_by_stop") val optedOutByStop: Boolean,
)

@Serializable
data class GuardianList(
    val data: List<Guardian>,
)

@Serializable
data class GuardianReplace(
    val guardians: List<GuardianWrite>,
)

@Serializable
data class GuardianWrite(
    val relation: Relation,
    val name: String,
    @SerialName("whatsapp_number") val whatsappNumber: String,
    @SerialName("is_primary") val isPrimary: Boolean,
    @SerialName("whatsapp_opt_in") val whatsappOptIn: Boolean,
)

/** Today's diary of a class - how many of the caller's subjects there are and have homework. */
@Serializable
data class HomeDiary(
    @SerialName("section_id") val sectionId: String,
    @SerialName("class_name") val className: String,
    @SerialName("section_name") val sectionName: String,
    val subjects: Int,
    val written: Int,
)

/** The earliest term with maximum marks in which children still have no mark in this subject. */
@Serializable
data class HomeMarks(
    @SerialName("section_id") val sectionId: String,
    @SerialName("class_name") val className: String,
    @SerialName("section_name") val sectionName: String,
    @SerialName("class_subject_id") val classSubjectId: String,
    @SerialName("subject_name") val subjectName: String,
    @SerialName("term_no") val termNo: Int,
    val left: Int,
    val total: Int,
)

/** How far the school is set up, and what waits for an admin. */
@Serializable
data class HomeSchool(
    @SerialName("has_session") val hasSession: Boolean,
    val sections: Int,
    @SerialName("sections_with_subjects") val sectionsWithSubjects: Int,
    val teachers: Int,
    val students: Int,
    @SerialName("unreachable_students") val unreachableStudents: Int,
    @SerialName("notices_to_check") val noticesToCheck: Int,
    /** Who wrote the newest of these notices. */
    @SerialName("notice_from") val noticeFrom: String?,
)

/** Work that is left today. Attendance itself comes from /attendance/status. */
@Serializable
data class HomeSummary(
    val date: String,
    val diary: List<HomeDiary>,
    /** Teachers only: subjects with marks left to enter. */
    val marks: List<HomeMarks>,
    /** Null for a teacher. */
    val school: HomeSchool?,
)

@Serializable
data class ImportCommitRequest(
    @SerialName("import_job_id") val importJobId: String,
    @SerialName("on_existing") val onExisting: ImportCommitRequestOnExisting,
    /** If false and any row has errors, nothing is imported (422). If true, the rows without errors are imported, all of them or none. */
    @SerialName("only_valid_rows") val onlyValidRows: Boolean,
)

@Serializable
enum class ImportCommitRequestOnExisting(val value: String) {
    @SerialName("skip") SKIP("skip"),
    @SerialName("update") UPDATE("update"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class ImportJob(
    val id: String,
    @SerialName("file_name") val fileName: String,
    /** failed means the last try to import was undone completely; it can be tried again. */
    val status: ImportJobStatus,
    @SerialName("total_rows") val totalRows: Int,
    @SerialName("created_rows") val createdRows: Int,
    @SerialName("updated_rows") val updatedRows: Int,
    @SerialName("skipped_rows") val skippedRows: Int,
    @SerialName("error_rows") val errorRows: Int,
    @SerialName("created_by") val createdBy: String,
    @SerialName("created_at") val createdAt: String,
    @SerialName("committed_at") val committedAt: String?,
)

/** failed means the last try to import was undone completely; it can be tried again. */
@Serializable
enum class ImportJobStatus(val value: String) {
    @SerialName("previewed") PREVIEWED("previewed"),
    @SerialName("committed") COMMITTED("committed"),
    @SerialName("failed") FAILED("failed"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class ImportPreview(
    @SerialName("import_job_id") val importJobId: String,
    @SerialName("file_name") val fileName: String,
    @SerialName("total_rows") val totalRows: Int,
    /** New students without errors. ready_rows, existing_rows and error_rows add up to total_rows. */
    @SerialName("ready_rows") val readyRows: Int,
    @SerialName("error_rows") val errorRows: Int,
    /** Rows without errors about a student the school already has; on_existing decides what happens to them. */
    @SerialName("existing_rows") val existingRows: Int,
    /** New students who will get the next admission number. */
    @SerialName("generated_admission_rows") val generatedAdmissionRows: Int,
    val errors: List<ImportRowError>,
    /** The first 10 new students. */
    @SerialName("sample_ready") val sampleReady: List<ImportRowPreview>,
    /** Every row counted in existing_rows, with the admission number the student has now. */
    val existing: List<ImportRowPreview>,
)

@Serializable
data class ImportRowError(
    val row: Int,
    val column: String,
    val code: String,
    val message: String,
    /** What the message names, to say it in another language: the other rows ("5, 12"), a class or section, an admission number or a student. Null when there is nothing to name */
    val detail: String?,
)

@Serializable
data class ImportRowPreview(
    val row: Int,
    @SerialName("admission_no") val admissionNo: String?,
    val name: String,
    val `class`: String,
    val section: String,
    @SerialName("will_generate_admission_no") val willGenerateAdmissionNo: Boolean,
    @SerialName("existing_student_id") val existingStudentId: String?,
)

@Serializable
data class ImportUpload(
    /** .xlsx, max 3000 data rows, max 5 MB. */
    val file: String,
)

@Serializable
enum class Language(val value: String) {
    @SerialName("en") EN("en"),
    @SerialName("ur") UR("ur"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class LoginRequest(
    val email: String,
    val password: String,
    @SerialName("school_hint") val schoolHint: String? = null,
)

@Serializable
data class LogoutRequest(
    @SerialName("refresh_token") val refreshToken: String? = null,
)

@Serializable
data class ManualItem(
    @SerialName("student_id") val studentId: String,
    val status: AttendanceStatus,
    @SerialName("client_uuid") val clientUuid: String? = null,
)

/** Save attendance. Nothing counts as marked until this is called. Existing entries for the day are not overwritten (use PATCH /attendance/{id}); they are returned in duplicates. */
@Serializable
data class ManualRequest(
    @SerialName("section_id") val sectionId: String,
    val date: String,
    val entries: List<ManualItem>,
)

@Serializable
data class ManualResult(
    val saved: Int,
    val duplicates: List<AttendanceEntry>,
    /** Children of the section still without an entry for the day. */
    val unmarked: Int,
)

@Serializable
data class MarkAutosave(
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
    val entry: MarkEntry,
    @SerialName("client_updated_at") val clientUpdatedAt: String? = null,
)

/** Absent is stored as obtained 0 with is_absent true. obtained null with is_absent false means not entered yet. */
@Serializable
data class MarkEntry(
    @SerialName("enrollment_id") val enrollmentId: String,
    @SerialName("class_subject_id") val classSubjectId: String,
    val obtained: String?,
    @SerialName("is_absent") val isAbsent: Boolean,
    /** What the cell held when the phone last heard from the server; obtained null = it was empty. With it, the save is refused as stale when the cell holds something else by now. */
    val base: MarkEntryBase? = null,
)

/** What the cell held when the phone last heard from the server; obtained null = it was empty. With it, the save is refused as stale when the cell holds something else by now. */
@Serializable
data class MarkEntryBase(
    val obtained: String?,
    @SerialName("is_absent") val isAbsent: Boolean,
)

/** A saved mark, with who changed it last (for the stale check of autosave). */
@Serializable
data class MarkEntryView(
    @SerialName("enrollment_id") val enrollmentId: String,
    @SerialName("class_subject_id") val classSubjectId: String,
    val obtained: String?,
    @SerialName("is_absent") val isAbsent: Boolean,
    @SerialName("updated_by_name") val updatedByName: String?,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class MarksBulkUpdate(
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
    val entries: List<MarkEntry>,
)

@Serializable
data class MarksSaveResult(
    val saved: Int,
    val rejected: List<MarksSaveResultRejected>,
    val remaining: Int,
)

@Serializable
data class MarksSaveResultRejected(
    @SerialName("enrollment_id") val enrollmentId: String,
    @SerialName("class_subject_id") val classSubjectId: String,
    val code: String,
    val message: String,
    /** Only with code stale. The mark that stands in the cell now. */
    val current: MarksSaveResultRejectedCurrent? = null,
)

/** Only with code stale. The mark that stands in the cell now. */
@Serializable
data class MarksSaveResultRejectedCurrent(
    val obtained: String?,
    @SerialName("is_absent") val isAbsent: Boolean,
    @SerialName("updated_by_name") val updatedByName: String?,
)

@Serializable
data class MarksSheet(
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
    val locked: Boolean,
    val students: List<MarksSheetStudent>,
    val subjects: List<MarksSheetSubject>,
    val entries: List<MarkEntryView>,
    /** Cells not yet entered. */
    val remaining: Int,
    /** Percentage needed to pass a subject, from the grading scheme that counts for this term. Teachers cannot read the scheme itself. */
    @SerialName("pass_mark") val passMark: Int,
)

@Serializable
data class MarksSheetStudent(
    @SerialName("enrollment_id") val enrollmentId: String,
    @SerialName("student_id") val studentId: String,
    val name: String,
    @SerialName("roll_no") val rollNo: Int?,
)

@Serializable
data class MarksSheetSubject(
    @SerialName("class_subject_id") val classSubjectId: String,
    val name: String,
    @SerialName("max_marks") val maxMarks: String?,
)

@Serializable
data class MaxMark(
    @SerialName("class_subject_id") val classSubjectId: String,
    @SerialName("subject_name") val subjectName: String,
    @SerialName("term_no") val termNo: Int,
    @SerialName("max_marks") val maxMarks: String,
)

@Serializable
data class MaxMarksList(
    val data: List<MaxMark>,
)

/** Reducing a max below an entered mark is refused (409 conflict). */
@Serializable
data class MaxMarksUpdate(
    val items: List<MaxMarksUpdateItem>,
)

@Serializable
data class MaxMarksUpdateItem(
    @SerialName("class_subject_id") val classSubjectId: String,
    @SerialName("term_no") val termNo: Int,
    @SerialName("max_marks") val maxMarks: String,
    /** The maximum that the person saw before, null when there was none. When somebody else changed it meanwhile, nothing is saved (409, code changed). */
    val base: String? = null,
)

/** Current user. school_id is null for super_admin. assignments is empty for admins. */
@Serializable
data class Me(
    val id: String,
    val name: String,
    val email: String?,
    val role: Role,
    @SerialName("school_id") val schoolId: String?,
    @SerialName("school_name") val schoolName: String?,
    @SerialName("preferred_language") val preferredLanguage: Language,
    val permissions: List<String>,
    val assignments: List<TeacherAssignment>,
    /** A card scanned after this time (Asia/Karachi) means late. Lets a phone without internet show it; the server decides. Absent for super_admin. */
    @SerialName("late_cutoff") val lateCutoff: String? = null,
    /** False until WhatsApp is connected. The app then shows everything that sends to parents as coming soon, and the server refuses it with 409. Absent for super_admin. */
    @SerialName("sending_on") val sendingOn: Boolean? = null,
)

@Serializable
data class Message(
    val id: String,
    @SerialName("batch_id") val batchId: String,
    @SerialName("student_id") val studentId: String,
    @SerialName("student_name") val studentName: String?,
    @SerialName("admission_no") val admissionNo: String?,
    val kind: MessageKind,
    val status: MessageStatus,
    @SerialName("template_name") val templateName: String,
    val language: Language,
    /** Always masked, for every role. Null when the parent has no number. */
    @SerialName("recipient_masked") val recipientMasked: String?,
    val attempts: Int,
    @SerialName("error_code") val errorCode: String?,
    @SerialName("error_message") val errorMessage: String?,
    @SerialName("sent_at") val sentAt: String?,
    @SerialName("delivered_at") val deliveredAt: String?,
    @SerialName("read_at") val readAt: String?,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class MessageBatch(
    val id: String,
    val kind: MessageKind,
    @SerialName("section_id") val sectionId: String?,
    @SerialName("notice_id") val noticeId: String?,
    @SerialName("diary_id") val diaryId: String?,
    @SerialName("term_no") val termNo: Int?,
    @SerialName("created_by") val createdBy: String,
    @SerialName("created_at") val createdAt: String,
    val counts: MessageBatchCounts,
)

@Serializable
data class MessageBatchCounts(
    val total: Int,
    val pending: Int,
    val sent: Int,
    val delivered: Int,
    val read: Int,
    val failed: Int,
    val skipped: Int,
    val cancelled: Int,
)

@Serializable
data class MessageBatchPage(
    val data: List<MessageBatchSummary>,
    val pagination: Pagination,
)

/** One send with its progress. counts covers the messages of this batch, duplicates those a parent already had. */
@Serializable
data class MessageBatchSummary(
    val id: String,
    val kind: MessageKind,
    val label: String?,
    /** What was sent: section_id and term_no, diary_id and version, or notice_id and audience. */
    val ref: JsonObject,
    @SerialName("created_by_name") val createdByName: String?,
    @SerialName("created_at") val createdAt: String,
    val status: BatchStatus,
    val total: Int,
    @SerialName("skipped_at_enqueue") val skippedAtEnqueue: Int,
    val duplicates: Int,
    val counts: MessageBatchSummaryCounts,
    @SerialName("cancelled_at") val cancelledAt: String?,
)

@Serializable
data class MessageBatchSummaryCounts(
    val pending: Int,
    val sent: Int,
    val delivered: Int,
    val read: Int,
    val failed: Int,
    val skipped: Int,
    val cancelled: Int,
)

@Serializable
enum class MessageKind(val value: String) {
    @SerialName("result") RESULT("result"),
    @SerialName("notice") NOTICE("notice"),
    @SerialName("diary") DIARY("diary"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class MessagePage(
    val data: List<Message>,
    val pagination: Pagination,
)

@Serializable
data class MessageState(
    val id: String,
    val status: MessageStatus,
)

/** pending, sent, delivered, read, failed, skipped (no consent / invalid number / STOP), cancelled. Status only moves forward except failed -> pending on retry. */
@Serializable
enum class MessageStatus(val value: String) {
    @SerialName("pending") PENDING("pending"),
    @SerialName("sent") SENT("sent"),
    @SerialName("delivered") DELIVERED("delivered"),
    @SerialName("read") READ("read"),
    @SerialName("failed") FAILED("failed"),
    @SerialName("skipped") SKIPPED("skipped"),
    @SerialName("cancelled") CANCELLED("cancelled"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

/** percentage = (present+late)/(present+late+absent) over saved days; leave days are left out. Null when there is nothing to measure. */
@Serializable
data class MonthlyReport(
    @SerialName("section_id") val sectionId: String,
    val month: String,
    @SerialName("days_taken") val daysTaken: Int,
    /** The saved days, in order. */
    val dates: List<String>,
    val rows: List<MonthlyReportRow>,
)

@Serializable
data class MonthlyReportRow(
    @SerialName("student_id") val studentId: String,
    val name: String,
    @SerialName("roll_no") val rollNo: Int?,
    val present: Int,
    val absent: Int,
    val late: Int,
    val leave: Int,
    /** Saved days since the child joined without an entry. Not in the percentage. */
    val unmarked: Int,
    /** One for each of dates. Null where the child has no entry in this section. */
    val marks: List<AttendanceStatus?>,
    val percentage: String?,
)

@Serializable
data class Notice(
    val id: String,
    val title: String,
    val body: String,
    val language: Language,
    val status: NoticeStatus,
    val translation: NoticeTranslation?,
    @SerialName("audience_type") val audienceType: AudienceType?,
    @SerialName("audience_ref") val audienceRef: String?,
    @SerialName("as_pdf") val asPdf: Boolean,
    @SerialName("created_by") val createdBy: String,
    @SerialName("created_by_name") val createdByName: String?,
    @SerialName("submitted_at") val submittedAt: String?,
    @SerialName("approved_by") val approvedBy: String?,
    @SerialName("approved_at") val approvedAt: String?,
    @SerialName("rejection_reason") val rejectionReason: String?,
    @SerialName("sent_at") val sentAt: String?,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
data class NoticeHistoryItem(
    val notice: Notice,
    val batch: MessageBatch?,
)

@Serializable
data class NoticeHistoryItemPage(
    val data: List<NoticeHistoryItem>,
    val pagination: Pagination,
)

@Serializable
data class NoticePage(
    val data: List<Notice>,
    val pagination: Pagination,
)

/** Only draft or rejected notices are editable. */
@Serializable
data class NoticePatch(
    val title: String? = null,
    val body: String? = null,
    val language: Language? = null,
    val translation: Clearable<NoticeTranslation>? = null,
    @SerialName("audience_type") val audienceType: AudienceType? = null,
    @SerialName("audience_ref") val audienceRef: Clearable<String>? = null,
    @SerialName("as_pdf") val asPdf: Boolean? = null,
)

/** Notices go once per phone number (once per family, by father's CNIC, after NA1), through the first student by name; the others show as same_family. */
@Serializable
data class NoticePreview(
    @SerialName("notice_id") val noticeId: String,
    @SerialName("template_name") val templateName: NoticePreviewTemplateName,
    val counts: NoticePreviewCounts,
    val recipients: List<NoticeRecipient>,
)

@Serializable
data class NoticePreviewCounts(
    val students: Int,
    @SerialName("will_send") val willSend: Int,
    @SerialName("already_sent") val alreadySent: Int,
    @SerialName("send_failed") val sendFailed: Int,
    @SerialName("same_family") val sameFamily: Int,
    val skipped: Int,
    val en: Int,
    val ur: Int,
)

/** Leave empty to use the audience saved with the notice. */
@Serializable
data class NoticePreviewRequest(
    @SerialName("audience_type") val audienceType: AudienceType? = null,
    @SerialName("audience_ref") val audienceRef: Clearable<String>? = null,
)

@Serializable
enum class NoticePreviewTemplateName(val value: String) {
    @SerialName("school_notice") SCHOOL_NOTICE("school_notice"),
    @SerialName("school_notice_pdf") SCHOOL_NOTICE_PDF("school_notice_pdf"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class NoticeRecipient(
    val student: StudentSummary,
    @SerialName("recipient_masked") val recipientMasked: String,
    /** send_failed means the notice was sent to this number but failed; retry that message (last_message_id) instead. */
    val disposition: NoticeRecipientDisposition,
    @SerialName("family_id") val familyId: String?,
    @SerialName("sent_via_student_id") val sentViaStudentId: String?,
    @SerialName("last_message_id") val lastMessageId: String?,
)

/** send_failed means the notice was sent to this number but failed; retry that message (last_message_id) instead. */
@Serializable
enum class NoticeRecipientDisposition(val value: String) {
    @SerialName("will_send") WILL_SEND("will_send"),
    @SerialName("already_sent") ALREADY_SENT("already_sent"),
    @SerialName("send_failed") SEND_FAILED("send_failed"),
    @SerialName("same_family") SAME_FAMILY("same_family"),
    @SerialName("skipped_no_consent") SKIPPED_NO_CONSENT("skipped_no_consent"),
    @SerialName("skipped_invalid_number") SKIPPED_INVALID_NUMBER("skipped_invalid_number"),
    @SerialName("skipped_opted_out") SKIPPED_OPTED_OUT("skipped_opted_out"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

/** Optional audience overrides the notice audience. */
@Serializable
data class NoticeSendRequest(
    val audience: Audience? = null,
    /** Count shown in the preview; the send is refused (409) if it changed. */
    @SerialName("confirm_recipient_count") val confirmRecipientCount: Int,
)

@Serializable
enum class NoticeStatus(val value: String) {
    @SerialName("draft") DRAFT("draft"),
    @SerialName("pending_approval") PENDING_APPROVAL("pending_approval"),
    @SerialName("approved") APPROVED("approved"),
    @SerialName("rejected") REJECTED("rejected"),
    @SerialName("sent") SENT("sent"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

/** The same notice in the other language. Each parent gets the language they prefer. */
@Serializable
data class NoticeTranslation(
    /** Null uses the notice's own title. */
    val title: Clearable<String>? = null,
    val body: String,
)

@Serializable
data class NoticeWrite(
    val title: String,
    val body: String,
    val language: Language? = null,
    val translation: Clearable<NoticeTranslation>? = null,
    @SerialName("audience_type") val audienceType: AudienceType? = null,
    @SerialName("audience_ref") val audienceRef: Clearable<String>? = null,
    /** Long notices use the PDF template; server may force true above the text limit. */
    @SerialName("as_pdf") val asPdf: Boolean? = null,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

@Serializable
enum class Outcome(val value: String) {
    @SerialName("PASS") PASS("PASS"),
    @SerialName("FAIL") FAIL("FAIL"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class Pagination(
    val page: Int,
    @SerialName("page_size") val pageSize: Int,
    val total: Int,
    @SerialName("total_pages") val totalPages: Int,
)

@Serializable
data class PublicationStatus(
    val status: PublicationStatusStatus,
    val version: Int,
    @SerialName("published_at") val publishedAt: String?,
    @SerialName("published_by") val publishedBy: String?,
    @SerialName("scheme_id") val schemeId: String?,
)

@Serializable
enum class PublicationStatusStatus(val value: String) {
    @SerialName("draft") DRAFT("draft"),
    @SerialName("complete") COMPLETE("complete"),
    @SerialName("published") PUBLISHED("published"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class PublishRequest(
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
)

@Serializable
data class QrCard(
    @SerialName("student_id") val studentId: String,
    @SerialName("student_name") val studentName: String,
    @SerialName("admission_no") val admissionNo: String,
    @SerialName("class_name") val className: String,
    @SerialName("section_name") val sectionName: String,
    @SerialName("qr_version") val qrVersion: Int,
    /** Signed token (school, student, qr_version) encoded in the QR. Signed with the school Ed25519 private key; not a secret login credential. */
    val token: String,
    @SerialName("png_base64") val pngBase64: String?,
)

@Serializable
data class QrRegenerateRequest(
    /** The version of the card that a phone has printed. Asking twice for the same version changes nothing. */
    val version: Int? = null,
)

@Serializable
data class QrVerifyRequest(
    val token: String,
)

@Serializable
data class QrVerifyResult(
    val valid: Boolean,
    val reason: QrVerifyResultReason?,
    val student: StudentSummary?,
)

@Serializable
enum class QrVerifyResultReason(val value: String) {
    @SerialName("bad_signature") BAD_SIGNATURE("bad_signature"),
    @SerialName("wrong_school") WRONG_SCHOOL("wrong_school"),
    @SerialName("old_version") OLD_VERSION("old_version"),
    @SerialName("unknown_student") UNKNOWN_STUDENT("unknown_student"),
    @SerialName("student_removed") STUDENT_REMOVED("student_removed"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class RefreshRequest(
    @SerialName("refresh_token") val refreshToken: String,
)

@Serializable
data class RejectRequest(
    val reason: String,
)

@Serializable
enum class Relation(val value: String) {
    @SerialName("father") FATHER("father"),
    @SerialName("mother") MOTHER("mother"),
    @SerialName("guardian") GUARDIAN("guardian"),
    @SerialName("other") OTHER("other"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class ReservedCard(
    @SerialName("student_id") val studentId: String,
    val token: String,
)

@Serializable
data class ResultRecipient(
    val student: StudentSummary,
    @SerialName("result_status") val resultStatus: ResultRecipientResultStatus,
    val outcome: ResultRecipientOutcome,
    val percentage: String?,
    @SerialName("recipient_masked") val recipientMasked: String,
    val consent: Boolean,
    @SerialName("number_valid") val numberValid: Boolean,
    val language: Language,
    val selectable: Boolean,
    /** send_failed means this result was sent but failed; retry that message (last_message_id) instead. */
    val blockers: List<ResultRecipientBlocker>,
    @SerialName("last_status") val lastStatus: MessageStatus?,
    /** What the parent was last told about this term, compared with the result now. last_status and last_message_id are that message, whatever version it came from. */
    @SerialName("previous_send") val previousSend: ResultRecipientPreviousSend,
    @SerialName("last_message_id") val lastMessageId: String?,
)

@Serializable
enum class ResultRecipientBlocker(val value: String) {
    @SerialName("incomplete_marks") INCOMPLETE_MARKS("incomplete_marks"),
    @SerialName("section_incomplete") SECTION_INCOMPLETE("section_incomplete"),
    @SerialName("no_consent") NO_CONSENT("no_consent"),
    @SerialName("invalid_number") INVALID_NUMBER("invalid_number"),
    @SerialName("opted_out_stop") OPTED_OUT_STOP("opted_out_stop"),
    @SerialName("already_sent") ALREADY_SENT("already_sent"),
    @SerialName("send_failed") SEND_FAILED("send_failed"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
enum class ResultRecipientOutcome(val value: String) {
    @SerialName("PASS") PASS("PASS"),
    @SerialName("FAIL") FAIL("FAIL"),
    @SerialName("n/a") N_A("n/a"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

/** What the parent was last told about this term, compared with the result now. last_status and last_message_id are that message, whatever version it came from. */
@Serializable
enum class ResultRecipientPreviousSend(val value: String) {
    @SerialName("none") NONE("none"),
    @SerialName("same") SAME("same"),
    @SerialName("different") DIFFERENT("different"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
enum class ResultRecipientResultStatus(val value: String) {
    @SerialName("complete") COMPLETE("complete"),
    @SerialName("incomplete") INCOMPLETE("incomplete"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class ResultSendPreview(
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
    val locked: Boolean,
    @SerialName("will_lock_on_send") val willLockOnSend: Boolean,
    val recipients: List<ResultRecipient>,
    val counts: ResultSendPreviewCounts,
)

@Serializable
data class ResultSendPreviewCounts(
    val total: Int,
    val selectable: Int,
    val blocked: Int,
    /** Parents who already have exactly this result; part of blocked. */
    @SerialName("already_sent") val alreadySent: Int,
    val en: Int,
    val ur: Int,
)

@Serializable
data class ResultSendPreviewRequest(
    @SerialName("session_id") val sessionId: String,
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
)

@Serializable
data class ResultSendRequest(
    @SerialName("session_id") val sessionId: String,
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
    /** null/omitted: send all selectable. */
    @SerialName("student_ids") val studentIds: Clearable<List<String>>? = null,
    /** Must be true if results are not yet published; sending then publishes (locks) them. */
    @SerialName("confirm_lock") val confirmLock: Boolean,
)

@Serializable
data class RetryResult(
    @SerialName("batch_id") val batchId: String,
    val retried: Int,
    @SerialName("not_eligible") val notEligible: List<RetryResultNotEligible>,
)

@Serializable
data class RetryResultNotEligible(
    val id: String,
    val reason: String,
)

/** Teacher confirms unscanned students. Children without a decision get their proposed_status. */
@Serializable
data class ReviewConfirm(
    @SerialName("section_id") val sectionId: String,
    val date: String,
    val decisions: List<ReviewConfirmDecision>,
)

@Serializable
data class ReviewConfirmDecision(
    @SerialName("student_id") val studentId: String,
    val status: AttendanceStatus,
)

@Serializable
data class ReviewList(
    @SerialName("section_id") val sectionId: String,
    val date: String,
    val scanned: List<AttendanceEntry>,
    val unscanned: List<ReviewListUnscanned>,
    /** True once Save attendance has been confirmed for this section and date. */
    val saved: Boolean,
)

@Serializable
data class ReviewListUnscanned(
    val student: StudentSummary,
    /** What confirm saves when no decision is sent. Null for a child who joined after a saved day; staff must choose. */
    @SerialName("proposed_status") val proposedStatus: ReviewListUnscannedProposedStatus?,
)

/** What confirm saves when no decision is sent. Null for a child who joined after a saved day; staff must choose. */
@Serializable
enum class ReviewListUnscannedProposedStatus(val value: String) {
    @SerialName("absent") ABSENT("absent"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

/** gate is the scanner phone at the school gate: it may only scan and sync attendance. */
@Serializable
enum class Role(val value: String) {
    @SerialName("super_admin") SUPER_ADMIN("super_admin"),
    @SerialName("admin") ADMIN("admin"),
    @SerialName("teacher") TEACHER("teacher"),
    @SerialName("gate") GATE("gate"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

/** Entry scan only. Server re-verifies the signature and works out present or late from scanned_at. The gate phone leaves section_id out. */
@Serializable
data class ScanRequest(
    val token: String,
    @SerialName("section_id") val sectionId: String? = null,
    val date: String,
    @SerialName("client_uuid") val clientUuid: String,
    @SerialName("scanned_at") val scannedAt: String,
)

@Serializable
data class ScanResult(
    val result: ScanResultResult,
    val student: StudentSummary?,
    val entry: AttendanceEntry?,
    @SerialName("first_marked_at") val firstMarkedAt: String?,
    /** invalid: bad_signature, wrong_school, old_version, unknown_student, student_removed, not_enrolled, not_assigned, other_section. already_marked: different_status when the kept entry has another status, otherwise null. */
    val reason: String?,
)

@Serializable
enum class ScanResultResult(val value: String) {
    @SerialName("marked") MARKED("marked"),
    @SerialName("already_marked") ALREADY_MARKED("already_marked"),
    @SerialName("invalid") INVALID("invalid"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class School(
    val id: String,
    val name: String,
    @SerialName("default_language") val defaultLanguage: Language,
    @SerialName("is_active") val isActive: Boolean,
    @SerialName("admission_prefix") val admissionPrefix: String?,
    @SerialName("admission_include_year") val admissionIncludeYear: Boolean,
    @SerialName("admission_digits") val admissionDigits: Int,
    @SerialName("active_grading_scheme_id") val activeGradingSchemeId: String?,
    @SerialName("late_cutoff") val lateCutoff: String,
    @SerialName("student_count") val studentCount: Int?,
    @SerialName("created_at") val createdAt: String,
)

@Serializable
data class SchoolClass(
    val id: String,
    @SerialName("session_id") val sessionId: String,
    val name: String,
    @SerialName("display_order") val displayOrder: Int,
)

@Serializable
data class SchoolClassPage(
    val data: List<SchoolClass>,
    val pagination: Pagination,
)

@Serializable
data class SchoolCreate(
    val name: String,
    @SerialName("default_language") val defaultLanguage: Language? = null,
    @SerialName("first_admin") val firstAdmin: AdminCreate,
)

@Serializable
data class SchoolPage(
    val data: List<School>,
    val pagination: Pagination,
)

/** Public key only; safe to cache on the phone. */
@Serializable
data class SchoolPublicKey(
    @SerialName("school_id") val schoolId: String,
    val algorithm: SchoolPublicKeyAlgorithm,
    @SerialName("key_id") val keyId: String,
    /** Base64 raw 32-byte public key. */
    @SerialName("public_key") val publicKey: String,
)

@Serializable
enum class SchoolPublicKeyAlgorithm(val value: String) {
    @SerialName("Ed25519") ED25519("Ed25519"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class SchoolSettingsUpdate(
    val name: String? = null,
    @SerialName("default_language") val defaultLanguage: Language? = null,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
data class SchoolUpdate(
    val name: String? = null,
    @SerialName("default_language") val defaultLanguage: Language? = null,
    @SerialName("is_active") val isActive: Boolean? = null,
)

@Serializable
data class Section(
    val id: String,
    @SerialName("class_id") val classId: String,
    @SerialName("class_name") val className: String,
    val name: String,
    @SerialName("student_count") val studentCount: Int?,
)

@Serializable
data class SectionDayStatus(
    @SerialName("section_id") val sectionId: String,
    @SerialName("class_name") val className: String,
    @SerialName("section_name") val sectionName: String,
    val saved: Boolean,
    /** Entries by status. Null until Save attendance. A child without an entry is in none of them. */
    val counts: StatusCounts?,
)

@Serializable
data class SectionPage(
    val data: List<Section>,
    val pagination: Pagination,
)

@Serializable
data class SectionPatch(
    val name: String? = null,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
data class SectionResult(
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
    val publication: PublicationStatus,
    val complete: Boolean,
    val students: List<StudentResult>,
    /** The scheme these results were graded with, so that a phone can work them out again with marks it has not uploaded yet. */
    val grading: SectionResultGrading? = null,
)

/** The scheme these results were graded with, so that a phone can work them out again with marks it has not uploaded yet. */
@Serializable
data class SectionResultGrading(
    @SerialName("pass_mark") val passMark: Int,
    val bands: List<GradeBand>,
)

@Serializable
data class SectionStudent(
    val student: Student,
    /** The card as text. Admin only. */
    val token: String?,
    /** The card with the next version. It is accepted only after the card has been regenerated. Admin only. */
    @SerialName("next_token") val nextToken: String?,
)

@Serializable
data class SectionStudents(
    val data: List<SectionStudent>,
)

@Serializable
data class SectionWrite(
    @SerialName("class_id") val classId: String,
    val name: String,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

@Serializable
data class SendAccepted(
    @SerialName("batch_id") val batchId: String,
    val queued: Int,
    val skipped: Int,
    /** Messages not created because an identical idempotency key already existed. */
    val duplicates: Int,
)

@Serializable
data class Session(
    val id: String,
    val name: String,
    @SerialName("start_date") val startDate: String,
    @SerialName("end_date") val endDate: String,
    @SerialName("is_current") val isCurrent: Boolean,
)

@Serializable
data class SessionPage(
    val data: List<Session>,
    val pagination: Pagination,
)

@Serializable
data class SessionPatch(
    val name: String? = null,
    @SerialName("start_date") val startDate: String? = null,
    @SerialName("end_date") val endDate: String? = null,
    @SerialName("is_current") val isCurrent: Boolean? = null,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
data class SessionWrite(
    val name: String,
    @SerialName("start_date") val startDate: String,
    @SerialName("end_date") val endDate: String,
    @SerialName("is_current") val isCurrent: Boolean? = null,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

@Serializable
data class StaffUser(
    val id: String,
    val name: String,
    val email: String?,
    @SerialName("phone_masked") val phoneMasked: String?,
    val role: StaffUserRole,
    @SerialName("preferred_language") val preferredLanguage: Language,
    @SerialName("is_active") val isActive: Boolean,
    @SerialName("created_at") val createdAt: String,
    /** Teachers: may send results to the parents of their own sections. Always false for admins, who can send anything. */
    @SerialName("can_send_results") val canSendResults: Boolean,
    /** Teachers: may send the diary of their own sections. Always false for admins. */
    @SerialName("can_send_diary") val canSendDiary: Boolean,
    /** Teachers: may send their own notices to their own sections. Always false for admins. */
    @SerialName("can_send_notices") val canSendNotices: Boolean,
)

@Serializable
data class StaffUserPage(
    val data: List<StaffUser>,
    val pagination: Pagination,
)

@Serializable
enum class StaffUserRole(val value: String) {
    @SerialName("admin") ADMIN("admin"),
    @SerialName("teacher") TEACHER("teacher"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class StatusCounts(
    val present: Int,
    val absent: Int,
    val late: Int,
    val leave: Int,
)

/** Full student record. CNIC fields and full phone depend on role; see field notes. */
@Serializable
data class Student(
    val id: String,
    @SerialName("admission_no") val admissionNo: String,
    val name: String,
    val gender: Gender,
    @SerialName("date_of_birth") val dateOfBirth: String,
    val enrollment: Enrollment,
    @SerialName("father_name") val fatherName: String,
    @SerialName("guardian_name") val guardianName: String?,
    val address: String,
    /** Full number; present only for admin. Omitted/null for teachers. */
    @SerialName("whatsapp_number") val whatsappNumber: String?,
    /** Always present. Empty when the student has no number. */
    @SerialName("whatsapp_number_masked") val whatsappNumberMasked: String,
    @SerialName("whatsapp_opt_in") val whatsappOptIn: Boolean,
    @SerialName("opted_out_by_stop") val optedOutByStop: Boolean,
    @SerialName("preferred_language") val preferredLanguage: Language?,
    @SerialName("qr_version") val qrVersion: Int,
    /** Admin only: last digit(s) only. Omitted for teachers. The full CNIC is never returned by any endpoint. */
    @SerialName("father_cnic_masked") val fatherCnicMasked: String? = null,
    /** Opaque id shared by siblings (derived from the CNIC hash, or number if no CNIC). Not reversible. Admin only. */
    @SerialName("family_id") val familyId: String? = null,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
    @SerialName("opted_in_at") val optedInAt: String?,
    /** Whole rupees, before the discount. Null when none was entered. Admin only. */
    @SerialName("monthly_fee") val monthlyFee: Int? = null,
    /** Rupees off the monthly fee; 0 when there is none. Admin only. */
    @SerialName("fee_discount") val feeDiscount: Int? = null,
)

@Serializable
data class StudentAttendanceReport(
    @SerialName("student_id") val studentId: String,
    val from: String,
    val to: String,
    @SerialName("days_taken") val daysTaken: Int,
    val present: Int,
    val absent: Int,
    val late: Int,
    val leave: Int,
    val percentage: String?,
    val entries: List<AttendanceEntry>,
)

/** What the person saw before the change. The change is refused with 409 and a detail with code changed for each field that holds something else by now. Changes to other fields are combined. */
@Serializable
data class StudentBase(
    @SerialName("admission_no") val admissionNo: String? = null,
    val name: String? = null,
    val gender: Gender? = null,
    @SerialName("date_of_birth") val dateOfBirth: String? = null,
    @SerialName("section_id") val sectionId: Clearable<String>? = null,
    @SerialName("roll_no") val rollNo: Clearable<Int>? = null,
    @SerialName("father_name") val fatherName: String? = null,
    /** Stands for father_cnic, which is never shown. */
    @SerialName("family_id") val familyId: Clearable<String>? = null,
    @SerialName("guardian_name") val guardianName: Clearable<String>? = null,
    @SerialName("whatsapp_number") val whatsappNumber: Clearable<String>? = null,
    @SerialName("whatsapp_opt_in") val whatsappOptIn: Boolean? = null,
    @SerialName("preferred_language") val preferredLanguage: Clearable<Language>? = null,
    val address: String? = null,
    @SerialName("monthly_fee") val monthlyFee: Clearable<Int>? = null,
    @SerialName("fee_discount") val feeDiscount: Int? = null,
)

@Serializable
data class StudentCreate(
    /** Chosen by a phone that added the student without internet. Sending the same student again changes nothing and answers with the student. */
    val id: String? = null,
    /** Blank/omitted: generated atomically in the school format. Duplicate within school: 409. */
    @SerialName("admission_no") val admissionNo: String? = null,
    val name: String,
    val gender: Gender,
    @SerialName("date_of_birth") val dateOfBirth: String,
    @SerialName("section_id") val sectionId: String,
    @SerialName("session_id") val sessionId: String? = null,
    @SerialName("roll_no") val rollNo: Int? = null,
    @SerialName("father_name") val fatherName: String,
    /** Write-only. Encrypted at rest; never returned. */
    @SerialName("father_cnic") val fatherCnic: String,
    @SerialName("guardian_name") val guardianName: String? = null,
    @SerialName("whatsapp_number") val whatsappNumber: String,
    /** Never pre-ticked. Left out means false. */
    @SerialName("whatsapp_opt_in") val whatsappOptIn: Boolean? = null,
    @SerialName("preferred_language") val preferredLanguage: Language? = null,
    val address: String,
    /** Whole rupees, before the discount. */
    @SerialName("monthly_fee") val monthlyFee: Int? = null,
    /** Rupees off the monthly fee, at most all of it. Left out means 0. */
    @SerialName("fee_discount") val feeDiscount: Int? = null,
)

@Serializable
data class StudentPatch(
    @SerialName("admission_no") val admissionNo: String? = null,
    val name: String? = null,
    val gender: Gender? = null,
    @SerialName("date_of_birth") val dateOfBirth: String? = null,
    @SerialName("section_id") val sectionId: String? = null,
    @SerialName("roll_no") val rollNo: Clearable<Int>? = null,
    @SerialName("father_name") val fatherName: String? = null,
    /** Write-only; admin only. */
    @SerialName("father_cnic") val fatherCnic: String? = null,
    @SerialName("guardian_name") val guardianName: Clearable<String>? = null,
    @SerialName("whatsapp_number") val whatsappNumber: String? = null,
    @SerialName("whatsapp_opt_in") val whatsappOptIn: Boolean? = null,
    @SerialName("preferred_language") val preferredLanguage: Clearable<Language>? = null,
    val address: String? = null,
    @SerialName("monthly_fee") val monthlyFee: Clearable<Int>? = null,
    /** At most the monthly fee. */
    @SerialName("fee_discount") val feeDiscount: Int? = null,
    val base: StudentBase? = null,
)

@Serializable
data class StudentReserve(
    /** The session these numbers belong to. */
    @SerialName("session_id") val sessionId: String,
    val numbers: List<String>,
    val cards: List<ReservedCard>,
)

@Serializable
data class StudentReserveRequest(
    val numbers: Int,
    val cards: Int,
)

@Serializable
data class StudentResult(
    val student: StudentSummary,
    @SerialName("term_no") val termNo: Int,
    @SerialName("session_name") val sessionName: String,
    val publication: PublicationStatus,
    val subjects: List<SubjectResult>,
    @SerialName("total_max") val totalMax: String,
    @SerialName("total_obtained") val totalObtained: String,
    val percentage: String?,
    val outcome: Outcome?,
    /** Only for a pass; null (shown as FAIL) otherwise. */
    @SerialName("overall_grade") val overallGrade: String?,
    val rank: Int?,
    /** Present only when term_no is 3. */
    val cumulative: List<CumulativeSubject>?,
    @SerialName("cumulative_percentage") val cumulativePercentage: String?,
    /** Grade of all three terms together. Only for a pass, and only when term_no is 3. */
    @SerialName("cumulative_grade") val cumulativeGrade: String?,
    @SerialName("cumulative_outcome") val cumulativeOutcome: Outcome?,
    val complete: Boolean,
    /** Names of the subjects without a mark. While there are any, percentage, outcome, grade and rank are null. */
    @SerialName("missing_subjects") val missingSubjects: List<String>,
)

@Serializable
data class StudentSummary(
    val id: String,
    @SerialName("admission_no") val admissionNo: String,
    val name: String,
    /** Only in lists of students. */
    @SerialName("father_name") val fatherName: String? = null,
    @SerialName("class_name") val className: String,
    @SerialName("section_name") val sectionName: String,
    @SerialName("section_id") val sectionId: String,
    @SerialName("roll_no") val rollNo: Int?,
    @SerialName("whatsapp_opt_in") val whatsappOptIn: Boolean,
    @SerialName("whatsapp_number_masked") val whatsappNumberMasked: String,
)

@Serializable
data class StudentSummaryPage(
    val data: List<StudentSummary>,
    val pagination: Pagination,
)

@Serializable
data class Subject(
    val id: String,
    val name: String,
    @SerialName("display_order") val displayOrder: Int,
)

@Serializable
data class SubjectPage(
    val data: List<Subject>,
    val pagination: Pagination,
)

@Serializable
data class SubjectPatch(
    val name: String? = null,
    @SerialName("display_order") val displayOrder: Int? = null,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

/** obtained, percentage, passed and display are null until the mark is entered. */
@Serializable
data class SubjectResult(
    val subject: String,
    val max: String,
    val obtained: String?,
    @SerialName("is_absent") val isAbsent: Boolean,
    val percentage: String?,
    val grade: String?,
    val passed: Boolean?,
    /** What to show: the marks, ABS, or null when not entered. */
    val display: String?,
)

@Serializable
data class SubjectWrite(
    val name: String,
    @SerialName("display_order") val displayOrder: Int? = null,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

@Serializable
data class SyncItem(
    @SerialName("client_uuid") val clientUuid: String,
    @SerialName("student_id") val studentId: String,
    @SerialName("section_id") val sectionId: String? = null,
    val date: String,
    val status: AttendanceStatus,
    val source: AttendanceSource,
    @SerialName("recorded_at") val recordedAt: String,
    /** Text of the scanned card. Required from the gate phone; send it for every qr entry so a replaced card is caught. */
    val token: String? = null,
)

@Serializable
data class SyncRequest(
    @SerialName("device_id") val deviceId: String,
    val entries: List<SyncItem>,
)

/** Client ids are accepted once; repeating a sync is harmless. First entry stays; admin edits win. A manual entry also saves the day for its section; scans alone do not. */
@Serializable
data class SyncResult(
    val accepted: List<SyncResultAccepted>,
    val duplicate: List<SyncResultDuplicate>,
    val conflict: List<SyncResultConflict>,
)

@Serializable
data class SyncResultAccepted(
    @SerialName("client_uuid") val clientUuid: String,
    val id: String,
)

@Serializable
data class SyncResultConflict(
    @SerialName("client_uuid") val clientUuid: String,
    val existing: AttendanceEntry?,
    @SerialName("submitted_status") val submittedStatus: AttendanceStatus,
    /** different_status (existing is the entry that was kept). With existing null nothing was stored: bad_signature, wrong_school, old_version, unknown_student, student_removed, not_enrolled, not_assigned, other_section, future_date, date_mismatch, weekly_off, outside_session, gate_scans_only, client_uuid_reused. */
    val reason: String,
)

@Serializable
data class SyncResultDuplicate(
    @SerialName("client_uuid") val clientUuid: String,
    val id: String,
    val reason: SyncResultDuplicateReason,
)

@Serializable
enum class SyncResultDuplicateReason(val value: String) {
    @SerialName("same_client_uuid") SAME_CLIENT_UUID("same_client_uuid"),
    @SerialName("already_marked") ALREADY_MARKED("already_marked"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

/** subject_id null means the teacher is assigned to the whole section. */
@Serializable
data class TeacherAssignment(
    val id: String,
    @SerialName("user_id") val userId: String,
    @SerialName("teacher_name") val teacherName: String?,
    @SerialName("section_id") val sectionId: String,
    @SerialName("section_label") val sectionLabel: String?,
    @SerialName("subject_id") val subjectId: String?,
    @SerialName("subject_name") val subjectName: String?,
)

@Serializable
data class TeacherAssignmentPage(
    val data: List<TeacherAssignment>,
    val pagination: Pagination,
)

@Serializable
data class TeacherCreate(
    val name: String,
    val email: String,
    val phone: String? = null,
    @SerialName("preferred_language") val preferredLanguage: Language? = null,
    @SerialName("temporary_password") val temporaryPassword: String? = null,
    /** May send results to the parents of their own sections, which locks the marks. Unlocking stays with the admin. Off unless set. */
    @SerialName("can_send_results") val canSendResults: Boolean? = null,
    /** May send the diary of their own sections. Off unless set. */
    @SerialName("can_send_diary") val canSendDiary: Boolean? = null,
    /** May send their own notices to their own sections. Off unless set. */
    @SerialName("can_send_notices") val canSendNotices: Boolean? = null,
    /** Chosen by a phone that worked without internet. Sending the same id again returns what was saved the first time. */
    val id: String? = null,
)

@Serializable
data class TeacherUpdate(
    val name: String? = null,
    val phone: String? = null,
    @SerialName("preferred_language") val preferredLanguage: Language? = null,
    @SerialName("is_active") val isActive: Boolean? = null,
    /** A new password from the admin, for a teacher who forgot theirs. */
    @SerialName("temporary_password") val temporaryPassword: String? = null,
    /** May send results to the parents of their own sections, which locks the marks. Unlocking stays with the admin. Off unless set. */
    @SerialName("can_send_results") val canSendResults: Boolean? = null,
    /** May send the diary of their own sections. Off unless set. */
    @SerialName("can_send_diary") val canSendDiary: Boolean? = null,
    /** May send their own notices to their own sections. Off unless set. */
    @SerialName("can_send_notices") val canSendNotices: Boolean? = null,
    /** What the person saw before, with the same field names. When somebody else changed one of the sent fields meanwhile, nothing is saved (409 with code changed for each field). */
    val base: JsonObject? = null,
)

@Serializable
enum class TemplateName(val value: String) {
    @SerialName("result_report") RESULT_REPORT("result_report"),
    @SerialName("school_notice") SCHOOL_NOTICE("school_notice"),
    @SerialName("school_notice_pdf") SCHOOL_NOTICE_PDF("school_notice_pdf"),
    @SerialName("daily_diary") DAILY_DIARY("daily_diary"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
enum class TemplateStatus(val value: String) {
    @SerialName("draft") DRAFT("draft"),
    @SerialName("pending") PENDING("pending"),
    @SerialName("approved") APPROVED("approved"),
    @SerialName("rejected") REJECTED("rejected"),
    @SerialName("paused") PAUSED("paused"),
    @SerialName("disabled") DISABLED("disabled"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class TermStatus(
    @SerialName("term_no") val termNo: Int,
    @SerialName("entered_cells") val enteredCells: Int,
    @SerialName("total_cells") val totalCells: Int,
    val complete: Boolean,
    val publication: PublicationStatus,
)

@Serializable
data class TermStatusList(
    @SerialName("section_id") val sectionId: String,
    val terms: List<TermStatus>,
)

@Serializable
data class TokenPair(
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("token_type") val tokenType: TokenPairTokenType,
    @SerialName("expires_in") val expiresIn: Int,
    val user: Me,
)

@Serializable
enum class TokenPairTokenType(val value: String) {
    @SerialName("Bearer") BEARER("Bearer"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class UnpublishRequest(
    @SerialName("section_id") val sectionId: String,
    @SerialName("term_no") val termNo: Int,
    val reason: String,
)

@Serializable
data class Usage(
    val month: String,
    val rows: List<UsageRow>,
)

@Serializable
data class UsageRow(
    @SerialName("school_id") val schoolId: String,
    @SerialName("school_name") val schoolName: String,
    val month: String,
    @SerialName("messages_sent") val messagesSent: Int,
    @SerialName("by_kind") val byKind: UsageRowByKind,
)

@Serializable
data class UsageRowByKind(
    val result: Int,
    val notice: Int,
    val diary: Int,
)

/** Secrets are never returned; only booleans say whether they are set. */
@Serializable
data class WhatsAppConfig(
    @SerialName("phone_number_id") val phoneNumberId: String?,
    @SerialName("waba_id") val wabaId: String?,
    @SerialName("api_version") val apiVersion: String,
    @SerialName("send_rate_per_sec") val sendRatePerSec: Int,
    @SerialName("has_access_token") val hasAccessToken: Boolean,
    @SerialName("has_app_secret") val hasAppSecret: Boolean,
    @SerialName("has_verify_token") val hasVerifyToken: Boolean,
    val configured: Boolean,
    @SerialName("updated_at") val updatedAt: String?,
)

/** Write-only secrets, stored as server-side secrets and never echoed. */
@Serializable
data class WhatsAppConfigUpdate(
    @SerialName("phone_number_id") val phoneNumberId: String? = null,
    @SerialName("api_version") val apiVersion: String? = null,
    @SerialName("access_token") val accessToken: String? = null,
    @SerialName("app_secret") val appSecret: String? = null,
    @SerialName("verify_token") val verifyToken: String? = null,
    @SerialName("waba_id") val wabaId: String? = null,
    @SerialName("send_rate_per_sec") val sendRatePerSec: Int? = null,
)

@Serializable
data class WhatsAppTemplate(
    val id: String,
    val name: TemplateName,
    val language: Language,
    val category: WhatsAppTemplateCategory,
    @SerialName("header_type") val headerType: WhatsAppTemplateHeaderType,
    val body: String?,
    @SerialName("variable_count") val variableCount: Int,
    @SerialName("meta_template_id") val metaTemplateId: String?,
    @SerialName("rejection_reason") val rejectionReason: String?,
    @SerialName("updated_at") val updatedAt: String,
    val status: TemplateStatus,
    val footer: String?,
    @SerialName("sample_values") val sampleValues: List<String>,
)

@Serializable
enum class WhatsAppTemplateCategory(val value: String) {
    @SerialName("UTILITY") UTILITY("UTILITY"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
enum class WhatsAppTemplateHeaderType(val value: String) {
    @SerialName("none") NONE("none"),
    @SerialName("document") DOCUMENT("document"),
    ;

    /** The value as the server writes it, so Retrofit can use it in a query. */
    override fun toString(): String = value
}

@Serializable
data class WhatsAppTemplateList(
    val data: List<WhatsAppTemplate>,
)

@Serializable
data class WhatsAppTemplatePatch(
    val body: String? = null,
    @SerialName("sample_values") val sampleValues: List<String>? = null,
    val status: TemplateStatus? = null,
    val footer: String? = null,
    @SerialName("rejection_reason") val rejectionReason: String? = null,
    @SerialName("meta_template_id") val metaTemplateId: String? = null,
)

@Serializable
data class WhatsAppTemplateWrite(
    val name: TemplateName,
    val language: Language,
    val body: String? = null,
    @SerialName("sample_values") val sampleValues: List<String>? = null,
    @SerialName("variable_count") val variableCount: Int,
    val footer: String? = null,
)
