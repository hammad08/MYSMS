package com.school.sms.feature.attendance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.school.sms.core.database.ScanAnswer
import com.school.sms.core.network.api.AttendanceStatus
import com.school.sms.core.ui.SchoolTime
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SecondaryButton
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.components.sectionLabel
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R as UiR

/** Shows what the camera sees and hands over the text of every card. The app fills it in; tests give a stand-in. */
typealias CardCamera = @Composable (onCard: (String) -> Unit, modifier: Modifier) -> Unit

internal val Night = Color(0xFF10162E)
internal val NightQuiet = Color(0xFFD3DAEE)

/**
 * Camera above and the children without a card below, or side by side when the phone lies on its side. Nothing is final here: the
 * next step is the list, which staff check and save.
 */
@Composable
internal fun ScanScreen(state: MarkUiState, camera: CardCamera, onCard: (String) -> Unit, onPresent: (String) -> Unit, onDone: () -> Unit) {
    val open = state.rows.filter { it.open }
    BoxWithConstraints(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (maxWidth > maxHeight) Row {
            Scanner(state, open.size, camera, onCard, onDone, Modifier.weight(1f).fillMaxHeight().background(Night).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start + WindowInsetsSides.Vertical)))
            Column(Modifier.weight(1f)) {
                Spacer(Modifier.fillMaxWidth().background(Night).windowInsetsTopHeight(WindowInsets.safeDrawing)) // the clock and battery are white
                NotScanned(open, !state.dayOff, onPresent, onDone, Modifier.weight(1f).background(RegisterColors.Ground).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.End)))
            }
        } else Column {
            Scanner(state, open.size, camera, onCard, onDone, Modifier.fillMaxWidth().weight(1.2f).background(Night).statusBarsPadding())
            NotScanned(open, !state.dayOff, onPresent, onDone, Modifier.fillMaxWidth().weight(1f))
        }
    }
}

@Composable
private fun Scanner(state: MarkUiState, left: Int, camera: CardCamera, onCard: (String) -> Unit, onDone: () -> Unit, modifier: Modifier) {
    val locale = LocalConfiguration.current.locales[0]
    Column(modifier) {
        Row(Modifier.heightIn(min = 64.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onDone) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(UiR.string.ui_back), tint = Color.White) }
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.scan_title), Modifier.semantics { heading() }, color = Color.White, style = MaterialTheme.typography.headlineSmall)
                state.section?.let { Text("${sectionLabel(it.className, it.sectionName)}, ${SchoolTime.shortDate(state.date, locale)}", color = NightQuiet, style = MaterialTheme.typography.bodySmall) }
            }
            if (state.rows.isNotEmpty()) Text(stringResource(R.string.scan_count, state.rows.size - left, state.rows.size), Modifier.padding(end = 10.dp), color = Color.White, style = MaterialTheme.typography.titleLarge)
        }
        if (state.dayOff) Text(stringResource(R.string.att_day_off), Modifier.padding(16.dp), color = Color.White, style = MaterialTheme.typography.bodyLarge)
        else CameraWithAnswer(camera, onCard, state.lastScan)
    }
}

@Composable
private fun NotScanned(open: List<MarkRow>, enabled: Boolean, onPresent: (String) -> Unit, onDone: () -> Unit, modifier: Modifier) {
    Column(modifier) {
        Column(Modifier.fillMaxWidth().background(RegisterColors.Ground).padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(pluralStringResource(R.plurals.scan_left, open.size, open.size), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.scan_forgot), color = RegisterColors.Quiet, style = MaterialTheme.typography.bodySmall)
        }
        HorizontalDivider(color = RegisterColors.Rule)
        LazyColumn(Modifier.weight(1f).background(MaterialTheme.colorScheme.background).marginLine(47.dp)) {
            items(open, key = { it.child.studentId }) { row ->
                Row(Modifier.heightIn(min = 56.dp).padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(row.child.rollNo?.toString().orEmpty(), Modifier.width(47.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
                    Text(row.child.name, Modifier.weight(1f).padding(horizontal = 12.dp), style = MaterialTheme.typography.titleMedium)
                    SecondaryButton(stringResource(R.string.att_present), { onPresent(row.child.studentId) }, Modifier.padding(end = 12.dp), enabled = enabled)
                }
                HorizontalDivider(color = RegisterColors.Rule)
            }
        }
        HorizontalDivider(color = RegisterColors.Rule)
        PrimaryButton(
            if (open.isEmpty()) stringResource(R.string.scan_next_save) else pluralStringResource(R.plurals.scan_next, open.size, open.size),
            onDone,
            Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp),
        )
    }
}

@Composable
internal fun ColumnScope.CameraWithAnswer(camera: CardCamera, onCard: (String) -> Unit, answer: ScanAnswer?) {
    // The camera's own view fills its box by drawing past the edges.
    camera(onCard, Modifier.weight(1f).fillMaxWidth().clipToBounds())
    if (answer != null) Answer(answer, Modifier.padding(12.dp))
    else Text(stringResource(R.string.scan_hint), Modifier.fillMaxWidth().padding(20.dp), color = NightQuiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
}

/** One look must be enough: green tick, amber or red sign, the name large. */
@Composable
private fun Answer(answer: ScanAnswer, modifier: Modifier) {
    val locale = LocalConfiguration.current.locales[0]
    val title: String
    val text: String
    val color: Color
    when (answer) {
        is ScanAnswer.Marked -> {
            val at = SchoolTime.clock(answer.at, locale)
            title = answer.name ?: stringResource(R.string.scan_kept)
            text = when {
                answer.onPhone -> stringResource(if (answer.status == AttendanceStatus.LATE) R.string.scan_on_phone_late else R.string.scan_on_phone, at)
                answer.rollNo != null -> stringResource(if (answer.status == AttendanceStatus.LATE) R.string.scan_roll_late else R.string.scan_roll_present, answer.rollNo!!, at)
                else -> stringResource(if (answer.status == AttendanceStatus.LATE) R.string.scan_late else R.string.scan_present, at)
            }
            color = if (answer.status == AttendanceStatus.LATE) RegisterColors.Amber else RegisterColors.Green
        }
        is ScanAnswer.Already -> {
            title = answer.name ?: stringResource(R.string.scan_again)
            text = stringResource(R.string.scan_already, stringResource(look(answer.status).label), SchoolTime.clock(answer.at, locale))
            color = RegisterColors.Amber
        }
        is ScanAnswer.Refused -> {
            title = answer.name ?: stringResource(R.string.scan_refused)
            val className = answer.className
            text = if (answer.reason == "other_section" && className != null) stringResource(R.string.scan_other_class, sectionLabel(className, answer.sectionName.orEmpty())) else stringResource(why(answer.reason))
            color = RegisterColors.Red
        }
    }
    Surface(modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Assertive }, shape = MaterialTheme.shapes.small, color = Color.White, contentColor = RegisterColors.Ink) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(48.dp).background(color, CircleShape), contentAlignment = Alignment.Center) {
                Icon(painterResource(if (answer is ScanAnswer.Marked) UiR.drawable.ic_check else UiR.drawable.ic_warning), contentDescription = null, Modifier.size(28.dp), tint = Color.White)
            }
            Column {
                Text(title, style = MaterialTheme.typography.headlineSmall)
                Text(text, color = RegisterColors.Quiet, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}
