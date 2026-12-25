package com.school.sms.feature.students

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.database.isPassing
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.ImportApi
import com.school.sms.core.network.api.ImportCommitRequest
import com.school.sms.core.network.api.ImportCommitRequestOnExisting
import com.school.sms.core.network.api.ImportJob
import com.school.sms.core.network.api.ImportJobStatus
import com.school.sms.core.network.api.ImportPreview
import com.school.sms.core.network.api.ImportRowError
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.currentClasses
import com.school.sms.core.network.orThrow
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.Instant
import java.time.LocalDate
import javax.inject.Inject
import com.school.sms.core.ui.R as UiR

const val EXCEL_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

/** The server takes no larger file. */
const val MAX_EXCEL_BYTES = 5 * 1024 * 1024

/** A line for the person. [detail] goes into the text; [good] is for something that worked. */
data class Note(@StringRes val text: Int, val detail: String? = null, val good: Boolean = false)

enum class ImportWork { DOWNLOAD, CHECK, ADD }

/** First the steps; with [preview] what was found in the file; with [done] what was added. */
data class ImportState(
    val work: ImportWork? = null,
    val note: Note? = null,
    val preview: ImportPreview? = null,
    val update: Boolean = false,
    /** The answer to adding got lost, so it may have worked. The server would answer another choice with the first result, so the choice is held. */
    val unanswered: Boolean = false,
    val done: ImportJob? = null,
    /** The file was checked on this phone, and the students go to the school later. */
    val onPhone: Boolean = false,
) {
    /** How many students the main button would add, and how many it would update. */
    val adding get() = preview?.readyRows ?: 0
    val updating get() = if (update) preview?.existingRows ?: 0 else 0

    /** The rows to correct in Excel, each with all its problems. */
    val problems: List<Pair<Int, List<ImportRowError>>> by lazy { preview?.errors.orEmpty().groupBy { it.row }.toSortedMap().toList() }
}

@HiltViewModel
class ImportViewModel @Inject constructor(
    private val api: ImportApi, private val store: StudentsStore, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi,
) : ViewModel() {
    /** What was found in the file when it was checked on this phone. */
    private var plan: ImportPlan? = null

    private val _state = MutableStateFlow(ImportState())
    val state: StateFlow<ImportState> = _state.asStateFlow()

    fun template(then: (ByteArray) -> Unit) = run(ImportWork.DOWNLOAD, { it }, { null }) {
        val r = apiCall { withContext(Dispatchers.IO) { api.downloadImportTemplate().use { it.bytes() } } }
        then(if (r.isUnanswered) zipOf(templateParts(rooms())) else r.orThrow());
        { it }
    }

    fun problemList(then: (ByteArray) -> Unit) {
        val s = _state.value
        if (s.onPhone) return then(problemsCsv(s.preview?.errors.orEmpty()))
        val id = s.run { done?.id ?: preview?.importJobId } ?: return
        run(ImportWork.DOWNLOAD, { it }, { null }) {
            then(withContext(Dispatchers.IO) { api.downloadImportErrors(id).use { it.bytes() } });
            { it }
        }
    }

    fun fileSaved(ok: Boolean) = _state.update { it.copy(note = if (ok) Note(R.string.import_file_saved, good = true) else Note(R.string.import_file_not_saved)) }

    /**
     * Has the chosen file checked, by the server or else on this phone. [read] gives null when the file is larger than [MAX_EXCEL_BYTES].
     * Nobody is added yet.
     */
    fun check(name: String, read: suspend () -> ByteArray?) = run(ImportWork.CHECK, { it.copy(preview = null, done = null, update = false, unanswered = false, onPhone = false) }, ::whyFileRefused) {
        val bytes = try {
            read()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) { // whatever the app that holds the file throws
            return@run { it.copy(note = Note(R.string.import_file_unreadable)) }
        } ?: return@run { it.copy(note = Note(R.string.import_file_too_large)) }
        plan = null
        // The server has not heard of students who wait on this phone, and would take them for new ones.
        if (store.steps.first().any { it.state == ChangeState.WAITING }) return@run checkHere(name, bytes)
        val part = MultipartBody.Part.createFormData("file", name, bytes.toRequestBody(EXCEL_TYPE.toMediaType()))
        val r = apiCall { api.previewStudentImport(part) }
        if (r.isUnanswered) return@run checkHere(name, bytes)
        val preview = r.orThrow();
        { it.copy(preview = preview) }
    }

    private suspend fun rooms() = currentClasses(sessions, classes, sections).flatMap { it.second }

    private suspend fun checkHere(name: String, bytes: ByteArray): (ImportState) -> ImportState {
        val rooms = rooms().ifEmpty { return { it.copy(note = Note(R.string.import_no_session)) } }
        val school = store.everyone()
        val found = try {
            withContext(Dispatchers.Default) { planRows(readRows(bytes), rooms, school, LocalDate.now()) }
        } catch (e: FileRefused) {
            return { it.copy(note = whyFileRefused(e.code, e.columns.joinToString())) }
        }
        plan = found
        val preview = found.preview(name)
        return { it.copy(preview = preview, onPhone = true) }
    }

    fun update(existing: Boolean) = _state.update { if (it.unanswered) it else it.copy(update = existing) }

    /** Rows with a problem are left out. When the answer gets lost, the same request again is safe: the server adds nobody twice. */
    fun add() {
        val s = _state.value
        if (s.onPhone) return addHere(s.update)
        val body = ImportCommitRequest((s.preview ?: return).importJobId, if (s.update) ImportCommitRequestOnExisting.UPDATE else ImportCommitRequestOnExisting.SKIP, onlyValidRows = true)
        run(ImportWork.ADD, { it }, { null }) {
            val job = api.commitStudentImport(body);
            { it.copy(done = job) }
        }
    }

    /** They are uploaded one by one later, each with its own answer from the school. */
    private fun addHere(update: Boolean) = run(ImportWork.ADD, { it }, { null }) {
        val found = plan ?: return@run { it }
        plan = null
        store.add(found.fresh.map { it.row.toCreate() to it.row.section!! })
        if (update) for (p in found.existing) p.existing!!.let { s -> store.edit(s, p.row.changes(s), p.row.section!!.takeIf { it.id != s.enrollment.sectionId }) }
        val updated = if (update) found.existing.size else 0
        val now = "${Instant.now()}";
        { s -> s.copy(done = s.preview!!.run { ImportJob("", fileName, ImportJobStatus.COMMITTED, totalRows, readyRows, updated, existingRows - updated, errorRows, "", now, now) }) }
    }

    /** Back from the check to the steps. */
    fun startAgain() = _state.update { if (it.work == null) ImportState() else it }

    /** No internet, or a server that has other troubles than this request. */
    private val ApiResult<*>.isUnanswered get() = this is ApiResult.Failure && error.isPassing

    /** One thing at a time. [start] changes the screen at once, and [call] answers with the change to make afterwards. */
    private fun run(work: ImportWork, start: (ImportState) -> ImportState, refused: (ApiFailure.Refused) -> Note?, call: suspend () -> (ImportState) -> ImportState) {
        if (_state.value.work != null) return
        _state.update { start(it).copy(work = work, note = null) }
        viewModelScope.launch {
            val r = apiCall { call() }
            _state.update {
                when (r) {
                    is ApiResult.Success -> r.value(it)
                    is ApiResult.Failure -> failed(it, work, r.error, refused)
                }.copy(work = null)
            }
        }
    }

    private fun failed(s: ImportState, work: ImportWork, e: ApiFailure, refused: (ApiFailure.Refused) -> Note?): ImportState = when {
        // The school changed after the check, so what is on the screen is no longer true.
        work == ImportWork.ADD && e is ApiFailure.Refused && e.status in listOf(404, 409, 422) -> ImportState(note = Note(R.string.import_changed))
        work == ImportWork.ADD -> s.copy(note = Note(R.string.import_no_answer), unanswered = true)
        else -> s.copy(note = (e as? ApiFailure.Refused)?.let(refused) ?: Note(if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected))
    }

    private fun whyFileRefused(r: ApiFailure.Refused): Note? {
        return when (r.status) {
            409 -> Note(R.string.import_no_session)
            413 -> Note(R.string.import_file_too_large)
            422 -> whyFileRefused(r.fields.firstOrNull()?.code, r.fields.joinToString { it.field })
            else -> null
        }
    }

    private fun whyFileRefused(code: String?, columns: String): Note? = when (code) {
        "not_xlsx" -> Note(R.string.import_file_not_excel)
        "too_large" -> Note(R.string.import_file_too_large)
        "no_headings" -> Note(R.string.import_file_no_headings)
        "missing_column" -> Note(R.string.import_file_missing_column, columns)
        "column_twice" -> Note(R.string.import_file_column_twice, columns)
        "unknown_column" -> Note(R.string.import_file_unknown_column, columns)
        "no_rows", "required" -> Note(R.string.import_file_empty)
        "too_many_rows" -> Note(R.string.import_file_too_many)
        else -> null
    }
}

/** What to tell the person about a problem in a row (the server doesn't repeat what may be a CNIC or phone number); null for one that only a newer server knows, which then speaks for itself. */
@StringRes
internal fun ImportRowError.text(): Int? = when (code) {
    "required" -> R.string.import_row_required
    "too_long" -> R.string.import_row_too_long
    "invalid" -> R.string.import_row_invalid
    "invalid_gender" -> R.string.import_row_gender
    "invalid_date" -> R.string.import_row_date
    "in_future" -> R.string.import_row_future
    "invalid_roll_no" -> R.string.import_row_roll
    "invalid_cnic" -> R.string.import_row_cnic
    "invalid_number" -> R.string.import_row_number
    "invalid_choice" -> if (column == "WhatsApp Permission") R.string.import_row_permission else R.string.import_row_language
    "invalid_amount" -> R.string.import_row_amount
    "discount_over_fee" -> R.string.student_discount_wrong
    "cell_error" -> R.string.import_row_cell
    "class_not_found" -> if (detail == null) R.string.import_row_class_unnamed else R.string.import_row_class
    "class_unclear" -> R.string.import_row_class_unclear
    "section_not_found" -> if (detail == null) R.string.import_row_section_unnamed else R.string.import_row_section
    "student_exists" -> R.string.import_row_exists
    "number_reserved" -> R.string.import_row_reserved
    "number_taken" -> R.string.import_row_taken
    "twice_in_file" -> when (column) {
        "Admission No" -> R.string.import_row_twice_admission
        "Roll No" -> R.string.import_row_twice_roll
        else -> R.string.import_row_twice
    }
    "opted_out" -> R.string.import_row_stopped
    "roll_no_taken" -> R.string.import_row_roll_taken
    else -> null
}
