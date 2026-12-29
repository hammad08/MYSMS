package com.school.sms.feature.exams

import androidx.annotation.StringRes
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.MarksStore
import com.school.sms.core.database.Newcomers
import com.school.sms.core.database.SendStep
import com.school.sms.core.database.SendsStore
import com.school.sms.core.database.SetupChange.Companion.settings
import com.school.sms.core.database.SetupStep
import com.school.sms.core.database.SetupStore
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.database.about
import com.school.sms.core.database.fields
import com.school.sms.core.database.orOffline
import com.school.sms.core.database.with
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.all
import com.school.sms.core.network.api.ApplyPresetRequest
import com.school.sms.core.network.api.ClassSubject
import com.school.sms.core.network.api.ClassSubjectsApi
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.ExamsApi
import com.school.sms.core.network.api.GradeBand
import com.school.sms.core.network.api.GradingApi
import com.school.sms.core.network.api.GradingPreset
import com.school.sms.core.network.api.GradingScheme
import com.school.sms.core.network.api.GradingUpdate
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.MaxMarksUpdateItem
import com.school.sms.core.network.api.Outcome
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.PublishRequest
import com.school.sms.core.network.api.ResultsApi
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionResult
import com.school.sms.core.network.api.SectionResultGrading
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.StudentResult
import com.school.sms.core.network.api.TermStatus
import com.school.sms.core.network.api.UnpublishRequest
import com.school.sms.core.network.apiCall
import com.school.sms.core.network.currentClasses
import com.school.sms.core.network.fromPhone
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.page.PageViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import java.io.IOException
import javax.inject.Inject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.ResponseBody
import com.school.sms.core.ui.R as UiR

val TERMS = listOf(1, 2, 3)

val Section.label get() = sectionLabel(className, name)

// -------------------------------------------------------------------- where to enter marks

data class ExamsState(
    /** Null until the first answer. */
    val rooms: List<Section>? = null,
    val room: Section? = null,
    /** Null until a class is open: then it is the first term that is not locked. */
    val term: Int? = null,
    /** How far the whole class is, in every subject. A teacher's [sheet] has only the subjects they teach. */
    val terms: List<TermStatus> = emptyList(),
    val sheet: MarksSheet? = null,
    @StringRes val failure: Int? = null,
) {
    val status get() = terms.find { it.termNo == term }
}

@HiltViewModel
class ExamsViewModel @Inject constructor(private val exams: ExamsApi, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi, private val newcomers: Newcomers) : ViewModel() {
    private val _state = MutableStateFlow(ExamsState())
    val state: StateFlow<ExamsState> = _state.asStateFlow()
    private var loading: Job? = null

    /** When the screen comes back, what is shown stays until the new numbers are there. */
    fun refresh() = load {
        val rooms = currentClasses(sessions, classes, sections).flatMap { it.second }
        _state.update { s ->
            val room = rooms.find { it.id == s.room?.id } ?: rooms.singleOrNull()
            s.copy(rooms = rooms, room = room, sheet = s.sheet.takeIf { room?.id == s.room?.id })
        }
        fetch()
    }

    fun room(room: Section) {
        _state.update { it.copy(room = room, term = null, terms = emptyList(), sheet = null) }
        load { fetch() }
    }

    fun term(term: Int) {
        if (term == _state.value.term) return
        _state.update { it.copy(term = term, sheet = null) }
        load { fetch() }
    }

    private suspend fun fetch() {
        val room = _state.value.room ?: return
        val terms = exams.listTermStatus(room.id).terms
        val term = _state.value.term ?: terms.find { it.publication.status != PublicationStatusStatus.PUBLISHED }?.termNo ?: TERMS.last()
        val sheet = exams.getMarks(room.id, term).with(newcomers.of(room.id))
        _state.update { it.copy(term = term, terms = terms, sheet = sheet) }
    }

    private fun load(work: suspend () -> Unit) {
        loading?.cancel()
        _state.update { it.copy(failure = null) }
        loading = viewModelScope.launch {
            if (_state.value.sheet == null) fromPhone(work)
            val error = (apiCall { work() } as? ApiResult.Failure)?.error ?: return@launch
            _state.update { if (it.sheet != null) it else it.copy(failure = textOf(error)) }
        }
    }
}

internal fun textOf(e: ApiFailure) = if (e == ApiFailure.Offline) UiR.string.ui_offline else UiR.string.ui_unexpected

// -------------------------------------------------------------------- maximum marks

data class Cell(val subject: String, val term: Int)

/** [saved] has the numbers as people write them; a cell that was never set is missing. */
data class MaxMarks(val className: String, val subjects: List<ClassSubject>, val saved: Map<Cell, String>) {
    /** What has to be sent for [typed]. */
    fun changes(typed: Map<Cell, String>): List<Pair<Cell, String>> = typed.filter { (cell, text) -> text != saved[cell].orEmpty() }.toList()

    /** Cells that cannot be saved: zero, not a number, or emptied although a number was set. */
    fun wrong(typed: Map<Cell, String>): Set<Cell> = changes(typed).filter { (_, text) -> (text.toBigDecimalOrNull()?.signum() ?: 0) <= 0 }.map { it.first }.toSet()
}

@HiltViewModel
class MaxMarksViewModel @Inject constructor(private val exams: ExamsApi, private val classes: ClassesApi, private val classSubjects: ClassSubjectsApi, private val setup: SetupStore, handle: SavedStateHandle) : PageViewModel<MaxMarks>() {
    override val phoneFirst get() = false

    private val classId: String = handle["classId"]!!
    private val _refused = MutableStateFlow<Cell?>(null)

    /** The number that the server did not take, for the red border. */
    val refused: StateFlow<Cell?> = _refused.asStateFlow()

    override suspend fun fetch() = MaxMarks(
        classes.getSchoolClass(classId).name,
        all({ classSubjects.listClassSubjects(it, 200, classId) }, { it.data }, { it.pagination }).sortedBy { it.displayOrder },
        exams.getMaxMarks(classId).data.associate { Cell(it.classSubjectId, it.termNo) to plain(it.maxMarks) },
    )

    fun save(changes: List<Pair<Cell, String>>, then: () -> Unit) {
        _refused.value = null
        change({ e ->
            _refused.value = e.fields.firstOrNull()?.field?.let { Regex("items\\[(\\d+)\\]").find(it) }?.let { changes.getOrNull(it.groupValues[1].toInt())?.first }
            when (e.code) {
                ErrorCode.LOCKED -> R.string.max_locked
                ErrorCode.CONFLICT -> R.string.max_below
                else -> UiR.string.ui_unexpected
            }
        }, then) {
            val shown = state.value.data!!
            // What was there before goes along, also when there was nothing.
            val items = changes.map { (cell, text) -> JsonObject(MaxMarksUpdateItem(cell.subject, cell.term, text.trimEnd('.')).fields() + ("base" to JsonPrimitive(shown.saved[cell]))) }
            setup.save(settings(SetupStep.PUT, "exams/max-marks", shown.className, null, buildJsonObject { put("items", JsonArray(items)) }, buildJsonObject { put("class_id", classId) }))
        }
    }
}

// -------------------------------------------------------------------- grades

data class Grading(val scheme: GradingScheme, val presets: List<GradingPreset>)

@HiltViewModel
class GradingViewModel @Inject constructor(private val api: GradingApi, private val setup: SetupStore) : PageViewModel<Grading>() {
    override val phoneFirst get() = false

    override suspend fun fetch() = Grading(api.getGrading(), api.listGradingPresets().data)

    fun passMark(percent: Int, then: () -> Unit) = change(R.string.grade_locked, then = then) {
        val now = state.value.data!!
        val extra = buildJsonObject { put("bands", now.presets.first { it.passMark == percent }.fields().getValue("bands")) }
        setup.save(settings(SetupStep.POST, "grading/apply-preset", "$percent%", now.scheme.fields(), ApplyPresetRequest(percent).fields(), extra))
    }

    fun limits(bands: List<GradeBand>, then: () -> Unit) {
        val scheme = state.value.data?.scheme ?: return
        change(R.string.grade_locked, R.string.grade_limits_wrong, then) { setup.save(settings(SetupStep.PUT, "grading", "", scheme.fields(), GradingUpdate(passMark = scheme.passMark, bands = bands).fields())) }
    }
}

// -------------------------------------------------------------------- results

/** For Term 3 the three terms together decide, as on the printed sheet. */
val StudentResult.finalOutcome get() = if (termNo == 3) cumulativeOutcome else outcome
val StudentResult.finalPercentage get() = if (termNo == 3) cumulativePercentage else percentage
val StudentResult.finalGrade get() = if (termNo == 3) cumulativeGrade else overallGrade

class Counts(results: List<StudentResult>) {
    val missing = results.count { !it.complete }
    val pass = results.count { it.complete && it.finalOutcome == Outcome.PASS }
    val fail = results.size - missing - pass
}

private fun MarksStore.waitingIn(where: (MarkChange) -> Boolean) = changes.map { all -> all.count { it.state == ChangeState.WAITING && where(it) } }.distinctUntilChanged()

private suspend fun bytes(body: suspend () -> ResponseBody): ByteArray = withContext(Dispatchers.IO) { body().use { it.bytes() } }

@HiltViewModel
class ResultsViewModel @Inject constructor(private val results: ResultsApi, private val exams: ExamsApi, private val marks: MarksStore, private val sends: SendsStore, private val print: ResultPrinter, handle: SavedStateHandle) : PageViewModel<SectionResult>() {
    private val section: String = handle["sectionId"]!!
    private val term: Int = handle.get<String>("term")!!.toInt()

    /** Marks in these results that the school does not have yet. They go there before the results are locked or sent. */
    val waiting: StateFlow<Int> = marks.waitingIn { it.sectionId == section && (it.termNo == term || term == 3) }.stateIn(viewModelScope, SharingStarted.Eagerly, 0)

    init {
        // Marks have arrived meanwhile, or were refused.
        viewModelScope.launch { waiting.drop(1).collect { refresh() } }
    }

    override suspend fun fetch() = results.getSectionResults(section, term).with(marks.changes.first())

    /** Locking that waits for internet, or for these marks. */
    val locking: StateFlow<Boolean> = sends.steps.map { all -> all.any { it.kind == SendStep.LOCK && it.itemId == "$section:$term" && it.state == ChangeState.WAITING } }.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    init {
        viewModelScope.launch { locking.drop(1).collect { if (!it) refresh() } }
    }

    fun lock(then: () -> Unit) = change(then = then, invalid = R.string.results_incomplete) {
        val room = state.value.data!!.students.first().label
        suspend fun later() = sends.lock(section, term, room)
        if (waiting.value > 0) later() else orOffline({ exams.publishResults(PublishRequest(section, term)); Unit }) { later() }
    }

    fun unlock(reason: String, then: () -> Unit) = change(R.string.results_unlock_later, then = then) { exams.unpublishResults(UnpublishRequest(section, term, reason.trim())) }

    /** The server's page, or one made here by [draw] when there is no internet or it does not have these marks. */
    fun pdf(draw: (ResultPages) -> ByteArray, then: (ByteArray) -> Unit) {
        var pdf = ByteArray(0)
        change(then = { then(pdf) }, invalid = R.string.results_incomplete) {
            val own: suspend () -> ByteArray? = { print.sheet(state.value.data!!, waiting.value > 0)?.let { withContext(Dispatchers.Default) { draw(it) } } }
            pdf = if (waiting.value > 0) own() ?: throw IOException() else orOffline({ bytes { results.getSectionResultsPdf(section, term) } }, own)
        }
    }
}

/** All three terms at once, so that changing the term on the screen needs no waiting. */
@HiltViewModel
class StudentResultViewModel @Inject constructor(
    private val results: ResultsApi, private val marks: MarksStore, private val sessions: SessionsApi, private val classes: ClassesApi, private val sections: SectionsApi, private val print: ResultPrinter, handle: SavedStateHandle,
) : PageViewModel<List<StudentResult>>() {
    private val student: String = handle["studentId"]!!
    val term: Int = handle.get<String>("term")!!.toInt()

    val waiting: StateFlow<Int> = marks.waitingIn { it.studentId == student }.stateIn(viewModelScope, SharingStarted.Eagerly, 0)

    init {
        viewModelScope.launch { waiting.drop(1).collect { refresh() } }
    }

    override suspend fun fetch(): List<StudentResult> {
        val own = try {
            coroutineScope { TERMS.map { async { results.getStudentResult(student, it) } }.map { it.await() } }
        } catch (_: IOException) {
            null
        }
        val changes = marks.changes.first()
        val room = own?.first()?.student?.sectionId
        // Also another child's mark counts: it can change the rank.
        if (own != null && changes.about(room!!, 3).isEmpty()) return own
        return fromClass(if (room != null) listOf(room) else currentClasses(sessions, classes, sections).flatMap { c -> c.second.map { it.id } }, changes) ?: own ?: throw IOException()
    }

    /** Without internet the results of whole classes are on the phone, not those of every child. */
    private suspend fun fromClass(rooms: List<String>, changes: List<MarkChange>): List<StudentResult>? = rooms.firstNotNullOfOrNull { room ->
        try {
            val first = results.getSectionResults(room, TERMS.first())
            if (first.students.none { it.student.id == student }) return@firstNotNullOfOrNull null
            (listOf(first) + TERMS.drop(1).map { results.getSectionResults(room, it) }).map { r -> r.with(changes).students.first { it.student.id == student } }
        } catch (_: IOException) {
            null
        }
    }

    fun pdf(term: Int, draw: (ResultPages) -> ByteArray, then: (ByteArray) -> Unit) {
        var pdf = ByteArray(0)
        change(then = { then(pdf) }, invalid = R.string.results_incomplete) {
            val own: suspend () -> ByteArray? = { print.card(state.value.data!!.first { it.termNo == term }, waiting.value > 0)?.let { withContext(Dispatchers.Default) { draw(it) } } }
            pdf = if (waiting.value > 0) own() ?: throw IOException() else orOffline({ bytes { results.getStudentResultPdf(student, term) } }, own)
        }
    }
}

/** Collects what a printed page says besides the marks. Null when it is not on the phone. */
class ResultPrinter @Inject constructor(private val results: ResultsApi, private val settings: SettingsApi, private val students: StudentsStore) {
    private suspend fun paper(published: Boolean, waiting: Boolean, grading: SectionResultGrading?): ResultPaper? {
        val school = settings.getSchoolSettings()
        return ResultPaper(school.name, school.defaultLanguage == Language.UR, (grading ?: return null).passMark, grading.bands, !published || waiting)
    }

    private val StudentResult.locked get() = publication.status == PublicationStatusStatus.PUBLISHED

    suspend fun sheet(r: SectionResult, waiting: Boolean): ResultPages? =
        paper(r.publication.status == PublicationStatusStatus.PUBLISHED, waiting, r.grading)?.takeIf { r.complete }?.let { ResultPages.sheet(it, r.students) }

    suspend fun card(r: StudentResult, waiting: Boolean): ResultPages? {
        val room = r.student.sectionId
        val paper = paper(r.locked, waiting, results.getSectionResults(room, r.termNo).grading) ?: return null
        val father = students.inSection(room).find { it.student.id == r.student.id }?.student?.fatherName ?: return null
        return if (r.complete) ResultPages.card(paper, r, father) else null
    }
}
