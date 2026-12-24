package com.school.sms.feature.attendance

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.school.sms.core.database.SectionRow
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R as UiR

private val SectionRow.label get() = sectionLabel(className, sectionName)

class CardsActions(val card: (String) -> Unit, val done: () -> Unit, val more: () -> Unit, val save: (SectionRow) -> Unit, val open: (SectionRow) -> Unit)

/** The scanner for all classes at once, and after it "Who is absent?". */
@Composable
fun CardsScreen(state: CardsState, camera: CardCamera, act: CardsActions, onBack: () -> Unit) {
    if (state.checking) {
        BackHandler { act.more() }
        WhoIsAbsent(state, act)
        return
    }
    BoxWithConstraints(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (maxWidth > maxHeight) Row {
            Camera(state, camera, act.card, onBack, Modifier.weight(1f).fillMaxHeight().background(Night).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start + WindowInsetsSides.Vertical)))
            Column(Modifier.weight(1f)) {
                Spacer(Modifier.fillMaxWidth().background(Night).windowInsetsTopHeight(WindowInsets.safeDrawing)) // the clock and battery are white
                JustScanned(state, act.done, Modifier.weight(1f).background(RegisterColors.Ground).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.End)))
            }
        } else Column {
            Camera(state, camera, act.card, onBack, Modifier.fillMaxWidth().weight(1.2f).background(Night).statusBarsPadding())
            JustScanned(state, act.done, Modifier.fillMaxWidth().weight(1f))
        }
    }
}

@Composable
private fun Camera(state: CardsState, camera: CardCamera, onCard: (String) -> Unit, onBack: () -> Unit, modifier: Modifier) = Column(modifier) {
    Row(Modifier.heightIn(min = 64.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(UiR.string.ui_back), tint = Color.White) }
        Column(Modifier.weight(1f)) {
            Text(stringResource(R.string.scan_title), Modifier.semantics { heading() }, color = Color.White, style = MaterialTheme.typography.headlineSmall)
            Text(stringResource(R.string.scan_any_class), color = NightQuiet, style = MaterialTheme.typography.bodySmall)
        }
        if (state.scanned.isNotEmpty()) Text(pluralStringResource(R.plurals.scan_scanned, state.scanned.size, state.scanned.size), Modifier.padding(end = 10.dp), color = Color.White, style = MaterialTheme.typography.titleMedium)
    }
    val instead = if (state.dayOff) R.string.att_day_off else state.empty
    if (instead != null) Text(messageText(instead), Modifier.padding(16.dp), color = Color.White, style = MaterialTheme.typography.bodyLarge)
    else CameraWithAnswer(camera, onCard, state.last)
}

@Composable
private fun JustScanned(state: CardsState, onDone: () -> Unit, modifier: Modifier) = Column(modifier) {
    Heading(stringResource(R.string.scan_just))
    HorizontalDivider(color = RegisterColors.Rule)
    LazyColumn(Modifier.weight(1f).background(MaterialTheme.colorScheme.background)) {
        items(state.scanned, key = { it.studentId }) { child ->
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                Text(child.name ?: stringResource(R.string.scan_kept), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                child.section?.let { Text(it.label, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium) }
                val late = child.status == AttendanceStatus.LATE
                Text(stringResource(look(child.status).label), color = if (late) RegisterColors.Amber else RegisterColors.Green, style = MaterialTheme.typography.titleSmall)
            }
            HorizontalDivider(color = RegisterColors.Rule)
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
    PrimaryButton(
        stringResource(R.string.scan_done), onDone,
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp),
        enabled = !state.dayOff && !state.sections.isNullOrEmpty(),
    )
}

@Composable
private fun WhoIsAbsent(state: CardsState, act: CardsActions) = Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
    SchoolTopAppBar(stringResource(R.string.who_title), onNavigateBack = act.more, subtitle = SchoolTime.shortDate(state.date, LocalConfiguration.current.locales[0]))
    PageBody {
        val classes = state.classes
        if (classes == null) LoadingState(Modifier.weight(1f)) else {
            LazyColumn(Modifier.weight(1f)) {
                item {
                    Text(
                        stringResource(if (classes.isEmpty()) R.string.who_none else R.string.who_hint),
                        Modifier.fillMaxWidth().background(RegisterColors.LightBlue).padding(horizontal = 16.dp, vertical = 12.dp), style = MaterialTheme.typography.bodyMedium,
                    )
                }
                val (arriving, ready) = classes.partition { it.arriving }
                items(ready, key = { it.section.sectionId }) { ClassLine(it, state.busy, act) }
                if (arriving.isNotEmpty()) item { Heading(stringResource(R.string.who_arriving)) }
                items(arriving, key = { it.section.sectionId }) { ClassLine(it, state.busy, act) }
            }
            HorizontalDivider(color = RegisterColors.Rule)
            SecondaryButton(stringResource(R.string.who_more), act.more, Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp))
        }
    }
}

@Composable
private fun ClassLine(line: ScannedClass, busy: String?, act: CardsActions) {
    val total = line.rows.count { !it.joinedLater }
    Column(Modifier.clickable(role = Role.Button) { act.open(line.section) }.padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 12.dp), Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(line.section.label, style = MaterialTheme.typography.titleLarge)
                Text(stringResource(R.string.who_here, line.here, total), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
            }
            when {
                line.saved -> Text(stringResource(R.string.att_saved), color = RegisterColors.Green, style = MaterialTheme.typography.titleSmall)
                line.arriving -> SecondaryButton(stringResource(R.string.att_open, line.section.label), { act.open(line.section) })
                else -> PrimaryButton(stringResource(R.string.who_save, line.section.label), { act.save(line.section) }, enabled = busy == null, loading = busy == line.section.sectionId)
            }
        }
        val absent = line.absent
        val text = when {
            line.arriving -> pluralStringResource(R.plurals.scan_left, absent.size, absent.size)
            absent.isEmpty() -> stringResource(R.string.who_everyone)
            else -> stringResource(R.string.who_absent, absent.joinToString(stringResource(R.string.rep_separator)))
        }
        Text(text, color = if (absent.isEmpty()) RegisterColors.Green else if (line.arriving) RegisterColors.Amber else RegisterColors.Red, style = MaterialTheme.typography.bodyMedium)
    }
    HorizontalDivider(color = RegisterColors.Rule)
}
