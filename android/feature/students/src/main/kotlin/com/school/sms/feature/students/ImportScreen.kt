package com.school.sms.feature.students

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.ImportJob
import com.school.sms.core.network.api.ImportRowError
import com.school.sms.core.network.api.ImportRowPreview
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.theme.RegisterColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException

class ImportActions(val sample: () -> Unit, val choose: () -> Unit, val update: (Boolean) -> Unit, val add: () -> Unit, val problems: () -> Unit, val startAgain: () -> Unit)

/** Some file apps don't know what an .xlsx is, and older Excel files get an answer that says what to do. */
private val FILE_TYPES = arrayOf(EXCEL_TYPE, "application/vnd.ms-excel", "application/octet-stream")
private const val SAMPLE_NAME = "students.xlsx"
private const val PROBLEMS_NAME = "problems.csv"

/** File names, column names and numbers keep their order in Urdu. */
private fun ltr(text: String) = "\u2066$text\u2069"

/** Connects the screen to Android's own pages for choosing and saving a file. */
@Composable
fun ImportRoute(model: ImportViewModel, state: ImportState, onBack: () -> Unit) {
    val files = LocalContext.current.contentResolver
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) model.check(files.nameOf(uri)) { files.read(uri) }
    }
    val saveSample = rememberSave(EXCEL_TYPE, model::fileSaved)
    val saveProblems = rememberSave("text/csv", model::fileSaved)
    ImportScreen(
        state,
        ImportActions({ model.template { saveSample(SAMPLE_NAME, it) } }, { open.launch(FILE_TYPES) }, model::update, model::add, { model.problemList { saveProblems(PROBLEMS_NAME, it) } }, model::startAgain),
        onBack,
    )
}

/** Asks where to save a file, and tells [onSaved] if that worked. */
@Composable
private fun rememberSave(type: String, onSaved: (Boolean) -> Unit): (String, ByteArray) -> Unit {
    val files = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    var file by remember { mutableStateOf<ByteArray?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(type)) { uri: Uri? ->
        val bytes = file
        file = null
        if (uri != null) scope.launch {
            // Without bytes, Android closed the app while the person chose a folder.
            onSaved(bytes != null && withContext(Dispatchers.IO) {
                try {
                    files.openOutputStream(uri, "wt")?.use { it.write(bytes) } != null
                } catch (_: IOException) {
                    false
                }
            })
        }
    }
    return { name, bytes -> file = bytes; save.launch(name) }
}

private fun ContentResolver.nameOf(uri: Uri): String = try {
    query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
} catch (_: Exception) { // the name is only shown, so any trouble of the other app is no reason to stop
    null
} ?: SAMPLE_NAME

/** The file, or null when it is larger than the server takes. */
private suspend fun ContentResolver.read(uri: Uri): ByteArray? = withContext(Dispatchers.IO) {
    (openInputStream(uri) ?: throw IOException("no file")).use { from ->
        val out = ByteArrayOutputStream()
        val part = ByteArray(64 * 1024)
        while (true) {
            val n = from.read(part)
            if (n < 0) break
            out.write(part, 0, n)
            if (out.size() > MAX_EXCEL_BYTES) return@withContext null
        }
        out.toByteArray()
    }
}

@Composable
fun ImportScreen(state: ImportState, act: ImportActions, onBack: () -> Unit) {
    val adding = state.work == ImportWork.ADD
    val checked = state.preview != null && state.done == null
    // While students are being added, leaving would hide whether it worked.
    val back = { if (adding) Unit else if (checked) act.startAgain() else onBack() }
    BackHandler(adding || checked) { back() }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        val p = state.preview
        SchoolTopAppBar(
            stringResource(if (checked) R.string.import_check_title else R.string.import_title), onNavigateBack = back,
            subtitle = if (p == null) stringResource(R.string.import_subtitle) else stringResource(R.string.students_in, ltr(p.fileName), pluralStringResource(R.plurals.import_rows, p.totalRows, p.totalRows)),
        )
        PageBody {
            when {
                state.done != null -> Done(state, state.done, act, onBack)
                p != null -> Check(state, act)
                else -> Steps(state, act)
            }
        }
    }
}

@Composable
private fun ColumnScope.Steps(state: ImportState, act: ImportActions) {
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).marginLine(46.dp)) {
        Step(1, R.string.import_step_sample, R.string.import_step_sample_text) {
            SecondaryButton(stringResource(R.string.import_step_sample_button), act.sample, Modifier.fillMaxWidth(), enabled = state.work == null)
        }
        Step(2, R.string.import_step_fill, R.string.import_step_fill_text)
        Step(3, R.string.import_step_permission, R.string.import_step_permission_text)
    }
    Footer(state) {
        Hint(stringResource(if (state.work == ImportWork.CHECK) R.string.import_wait_check else R.string.import_step_send_text))
        PrimaryButton(stringResource(R.string.import_choose), act.choose, Modifier.fillMaxWidth(), enabled = state.work == null, loading = state.work == ImportWork.CHECK)
    }
}

@Composable
private fun Step(number: Int, title: Int, text: Int, more: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(vertical = 18.dp)) {
        Text("$number", Modifier.width(46.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall)
        Column(Modifier.weight(1f).padding(start = 12.dp, end = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Column {
                Text(stringResource(title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                Hint(stringResource(text))
            }
            more()
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
private fun ColumnScope.Check(state: ImportState, act: ImportActions) {
    val p = state.preview!!
    val idle = state.work == null
    LazyColumn(Modifier.weight(1f)) {
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), Arrangement.spacedBy(12.dp)) {
                Count(p.readyRows, R.string.import_ready, RegisterColors.Ink, Modifier.weight(1f))
                Count(p.errorRows, R.string.import_to_fix, if (p.errorRows > 0) RegisterColors.Red else RegisterColors.Ink, Modifier.weight(1f))
                Count(p.existingRows, R.string.import_already, RegisterColors.Ink, Modifier.weight(1f))
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        if (p.existingRows > 0) item {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.import_already), style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ChoiceButton(stringResource(R.string.import_skip), !state.update, Modifier.weight(1f), idle && !state.unanswered) { act.update(false) }
                    ChoiceButton(stringResource(R.string.import_update), state.update, Modifier.weight(1f), idle && !state.unanswered) { act.update(true) }
                }
                Hint(stringResource(if (state.unanswered) R.string.import_choice_held else if (state.update) R.string.import_update_hint else R.string.import_already_hint))
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
        if (state.problems.isNotEmpty()) {
            item { Band(pluralStringResource(R.plurals.import_fix, p.errorRows, p.errorRows), RegisterColors.LightRed, RegisterColors.Red) }
            items(state.problems, key = { "problem ${it.first}" }) { (row, errors) -> Line(row) { errors.forEach { Wrong(it) } } }
            item { Column(Modifier.marginLine(46.dp).padding(start = 58.dp, top = 14.dp, end = 16.dp, bottom = 14.dp)) { SecondaryButton(stringResource(R.string.import_problem_list), act.problems, Modifier.fillMaxWidth(), enabled = idle) } }
        }
        students(p.sampleReady, R.string.import_first, R.string.import_first_hint)
        students(p.existing, R.string.import_already)
    }
    Footer(state) {
        val adding = state.adding
        val updating = state.updating
        // Sideways there is room beside each other, not below.
        val low = LocalConfiguration.current.screenHeightDp < 480
        if (state.onPhone && state.work == null) Hint(stringResource(R.string.import_on_phone))
        if (!low || state.note == null) Hint(stringResource(if (state.work == ImportWork.ADD) R.string.import_wait_add else if (adding + updating == 0) R.string.import_nothing else if (p.errorRows > 0) R.string.import_left_out else R.string.import_first_hint))
        val add: (@Composable (Modifier) -> Unit)? = if (adding + updating == 0) null else ({ modifier ->
            PrimaryButton(
                when {
                    updating == 0 -> pluralStringResource(R.plurals.import_add, adding, adding)
                    adding == 0 -> pluralStringResource(R.plurals.import_update_count, updating, updating)
                    else -> stringResource(R.string.import_add_and_update, adding, updating)
                },
                act.add, modifier, enabled = idle, loading = state.work == ImportWork.ADD,
            )
        })
        val again: @Composable (Modifier) -> Unit = { SecondaryButton(stringResource(R.string.import_again), act.choose, it, enabled = idle) }
        if (low) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            again(Modifier.weight(1f))
            add?.invoke(Modifier.weight(1f))
        } else {
            add?.invoke(Modifier.fillMaxWidth())
            again(Modifier.fillMaxWidth())
        }
    }
}

private fun LazyListScope.students(rows: List<ImportRowPreview>, title: Int, hint: Int? = null) {
    if (rows.isEmpty()) return
    item { Band(stringResource(title), RegisterColors.Ground, RegisterColors.Ink, hint?.let { stringResource(it) }) }
    items(rows, key = { "student ${it.row}" }) { s ->
        Line(s.row) {
            Text(s.name, style = MaterialTheme.typography.titleMedium)
            Hint(listOfNotNull(sectionLabel(s.`class`, s.section), s.admissionNo?.let(::ltr)).joinToString("  "))
        }
    }
}

@Composable
private fun Count(count: Int, label: Int, color: Color, modifier: Modifier) = Column(modifier.semantics(mergeDescendants = true) {}) {
    Text("$count", color = color, style = MaterialTheme.typography.headlineMedium)
    Hint(stringResource(label))
}

@Composable
private fun Band(title: String, ground: Color, ink: Color, hint: String? = null) {
    Column(Modifier.fillMaxWidth().background(ground).heightIn(min = 44.dp).padding(horizontal = 16.dp, vertical = 10.dp)) {
        Text(title, Modifier.semantics { heading() }, color = ink, style = MaterialTheme.typography.titleSmall)
        if (hint != null) Hint(hint)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** A row of the file, with its number in Excel in the margin. */
@Composable
private fun Line(row: Int, content: @Composable ColumnScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().marginLine(46.dp).heightIn(min = 64.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("$row", Modifier.width(46.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall)
        Column(Modifier.weight(1f).padding(start = 12.dp, top = 8.dp, end = 16.dp, bottom = 8.dp), content = content)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** The column as it is called in the file, and what is wrong there. */
@Composable
private fun Wrong(e: ImportRowError) {
    Text(ltr(e.column), style = MaterialTheme.typography.titleSmall)
    Hint(e.text()?.let { stringResource(it, ltr(e.detail.orEmpty())) } ?: e.message)
}

@Composable
private fun ColumnScope.Done(state: ImportState, job: ImportJob, act: ImportActions, onStudents: () -> Unit) {
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
        Column(Modifier.fillMaxWidth().background(RegisterColors.LightGreen).padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
            Text(stringResource(if (job.createdRows > 0) R.string.import_done_title else R.string.import_done_title_none), Modifier.semantics { heading() }, color = RegisterColors.Green, style = MaterialTheme.typography.headlineSmall)
        }
        if (state.onPhone) Column(Modifier.padding(16.dp)) { Hint(stringResource(R.string.import_done_on_phone)) }
        PageRow(stringResource(R.string.import_done_added), value = "${job.createdRows}")
        if (job.updatedRows > 0) PageRow(stringResource(R.string.import_done_updated), value = "${job.updatedRows}")
        if (job.skippedRows > 0) PageRow(stringResource(R.string.import_done_same), value = "${job.skippedRows}")
        if (job.errorRows > 0) {
            PageRow(stringResource(R.string.import_done_errors), value = "${job.errorRows}", alert = true)
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Hint(stringResource(R.string.import_done_errors_hint))
                SecondaryButton(stringResource(R.string.import_problem_list), act.problems, Modifier.fillMaxWidth(), enabled = state.work == null)
            }
        }
    }
    Footer(state) {
        PrimaryButton(stringResource(R.string.import_students), onStudents, Modifier.fillMaxWidth())
        if (job.errorRows > 0) SecondaryButton(stringResource(R.string.import_again), act.choose, Modifier.fillMaxWidth(), enabled = state.work == null)
    }
}

@Composable
private fun Footer(state: ImportState, buttons: @Composable ColumnScope.() -> Unit) {
    HorizontalDivider(color = RegisterColors.Rule)
    // With little height the notes and buttons may not take the room of the list.
    val most = (LocalConfiguration.current.screenHeightDp / 2).dp
    Column(Modifier.fillMaxWidth().heightIn(max = most).verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        state.note?.let { n ->
            val text = if (n.detail != null) stringResource(n.text, ltr(n.detail)) else messageText(n.text)
            Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = if (n.good) RegisterColors.Green else RegisterColors.Red, style = MaterialTheme.typography.bodyMedium)
        }
        buttons()
    }
}
