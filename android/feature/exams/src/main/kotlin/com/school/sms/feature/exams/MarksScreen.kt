package com.school.sms.feature.exams

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.school.sms.core.database.MarkChange
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.MarkProblem
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.ConfirmPanel
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.theme.HankenGrotesk
import com.school.sms.core.ui.theme.RegisterColors
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterNotNull

class MarksActions(
    val select: (Int) -> Unit, val digit: (Int) -> Unit, val point: () -> Unit, val delete: () -> Unit, val absent: () -> Unit, val next: () -> Unit,
    val retry: () -> Unit, val leave: () -> Unit, val drop: (MarkChange) -> Unit, val insist: (MarkChange) -> Unit,
)

@Composable
fun MarksScreen(state: MarksState, act: MarksActions) {
    /** Where to go although marks would be lost. */
    var asking by remember { mutableStateOf<(() -> Unit)?>(null) }
    fun leaving(to: () -> Unit) = if (state.tooMuch) asking = to else to()
    BackHandler { leaving(act.leave) }
    val screen = LocalConfiguration.current
    val sideways = screen.run { screenWidthDp > screenHeightDp }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        SchoolTopAppBar(
            state.subject?.let { s -> if (state.max == null) s else stringResource(R.string.marks_title, s, ltr(state.max)) } ?: " ",
            onNavigateBack = { leaving(act.leave) }, subtitle = listOfNotNull(state.room, termName(state.term)).joinToString(stringResource(R.string.exams_separator)),
        )
        PageBody {
            when {
                state.lines == null && state.failure != null -> ErrorState(messageText(state.failure), onRetry = act.retry)
                state.lines == null -> LoadingState()
                state.lines.isEmpty() -> Hint(stringResource(R.string.exams_no_students), Modifier.padding(16.dp))
                sideways -> Row(Modifier.weight(1f)) {
                    Column(Modifier.weight(1f)) {
                        StatusLine(state)
                        Lines(state, state.lines, act, Modifier.weight(1f))
                    }
                    // The keys share the height there is, however little: every one of them has to be in reach.
                    if (state.current != null) BoxWithConstraints(Modifier.width((screen.screenWidthDp * 0.44f).coerceAtMost(360f).dp).fillMaxHeight().background(PadGround), Alignment.BottomCenter) {
                        Keys(act, height = null, Modifier.height(minOf(maxHeight, 274.dp)))
                    }
                }
                else -> {
                    StatusLine(state)
                    Lines(state, state.lines, act, Modifier.weight(1f))
                    if (state.current != null) Box(Modifier.background(PadGround).navigationBarsPadding()) { Keys(act, if (screen.screenHeightDp < 700) 46.dp else 52.dp, Modifier.height(IntrinsicSize.Min)) }
                }
            }
        }
    }
    asking?.let { go ->
        ConfirmPanel(stringResource(R.string.marks_lost_title), stringResource(R.string.marks_lost, state.lines!![state.current!!].name + " " + ltr(state.typed.orEmpty())), stringResource(R.string.marks_leave), false, null, { asking = null; go() }) { asking = null }
    }
}

private val PadGround = Color(0xFFDFE5F2)

@Composable
private fun StatusLine(state: MarksState) {
    Row(Modifier.fillMaxWidth().background(RegisterColors.Ground).padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(stringResource(R.string.marks_done, state.done, state.lines!!.size), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        val text = when {
            state.note != null -> stringResource(state.note.text, ltr(state.note.about))
            state.waiting > 0 -> pluralStringResource(R.plurals.marks_waiting, state.waiting, state.waiting)
            state.done > 0 && state.typed == null && !state.locked -> stringResource(R.string.marks_saved)
            else -> ""
        }
        Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = if (state.note != null) RegisterColors.Red else RegisterColors.Quiet, style = MaterialTheme.typography.titleSmall)
    }
    HorizontalDivider(color = RegisterColors.Rule)
    when {
        state.locked -> Band(stringResource(R.string.marks_locked))
        state.max == null -> Band(stringResource(R.string.marks_admin_sets), RegisterColors.LightAmber, RegisterColors.Amber)
        state.done == state.lines!!.size && state.current == null -> Band(stringResource(R.string.marks_all_done), RegisterColors.LightGreen, RegisterColors.Green)
    }
}

@Composable
private fun Lines(state: MarksState, lines: List<MarkLine>, act: MarksActions, modifier: Modifier) {
    val list = rememberLazyListState()
    LaunchedEffect(state.current) {
        val at = state.current ?: return@LaunchedEffect
        // Again whenever the list gets another height: the phone was turned, or its bars came into place.
        snapshotFlow { list.layoutInfo.run { if (visibleItemsInfo.isEmpty()) null else viewportEndOffset } }.filterNotNull().collectLatest { end ->
            val seen = list.layoutInfo.visibleItemsInfo
            val whole = seen.filter { it.offset >= 0 && it.offset + it.size <= end }
            if (whole.any { it.index == at } && at != whole.last().index) return@collectLatest
            // Up to two names above stay in sight, so that the person can see where they are on their paper.
            val room = end / seen.maxOf { it.size }
            val to = (at - (room - 1).coerceIn(0, 2)).coerceAtLeast(0)
            if (whole.isEmpty() || to != list.firstVisibleItemIndex) list.animateScrollToItem(to)
        }
    }
    // Above the list and not in it, so that the list stands still while somebody types.
    if (state.problems.isNotEmpty()) Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState())) {
        state.problems.forEach { MarkProblem(it.studentName, it.value, it.theirs, it.theirName, it.problem, { act.drop(it) }, { act.insist(it) }) }
    }
    LazyColumn(modifier.marginLine(47.dp), list) {
        itemsIndexed(lines, key = { _, l -> l.id }) { i, l -> Line(state, l, i == state.current, if (state.open) ({ act.select(i) }) else null) }
        if (state.current == null) item { Box(Modifier.navigationBarsPadding()) }
    }
}

@Composable
private fun Line(state: MarksState, line: MarkLine, current: Boolean, onSelect: (() -> Unit)?) {
    val typing = current && state.typed != null
    val value = if (typing) state.typed.orEmpty() else line.mark?.value.orEmpty()
    val max = state.max?.toBigDecimal()
    val number = value.trimEnd('.').toBigDecimalOrNull()
    val absent = !typing && line.mark?.absent == true
    val tooMuch = typing && state.tooMuch
    val failed = tooMuch || absent || number != null && max != null && !passes(number, max, state.passMark)
    // While a mark is typed its first digit is not judged yet.
    val note = when {
        absent -> stringResource(R.string.marks_absent)
        tooMuch || number == null || max == null || typing && '.' !in value && number * java.math.BigDecimal.TEN <= max -> ""
        else -> ltr("${percent(number, max)}%").let { if (failed) stringResource(R.string.marks_fail, it) else it }
    }
    val label = stringResource(R.string.marks_for, line.name)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 60.dp)
            .then(if (onSelect != null) Modifier.clickable(role = Role.Button, onClick = onSelect) else Modifier)
            .clearAndSetSemantics {
                contentDescription = listOf(label, value, note).filter { it.isNotEmpty() }.joinToString(" ")
                selected = current
                if (onSelect != null) { role = Role.Button; onClick { onSelect(); true } }
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(line.roll?.toString().orEmpty(), Modifier.width(47.dp), color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall)
        Row(
            Modifier.weight(1f).heightIn(min = 60.dp).padding(start = 1.5.dp).background(if (current) RegisterColors.LightBlue else Color.Transparent).padding(start = 12.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            val percent: @Composable () -> Unit = { if (note.isNotEmpty()) Text(note, color = if (failed) RegisterColors.Red else RegisterColors.Quiet, textAlign = TextAlign.End, style = MaterialTheme.typography.labelMedium) }
            // Where there is little room the percentage goes below, so that a name does not break inside a word.
            val tight = LocalConfiguration.current.run { fontScale > 1.1f || screenWidthDp in (screenHeightDp + 1)..800 }
            Column(Modifier.weight(1f)) {
                Text(line.name, style = MaterialTheme.typography.titleMedium)
                if (tight) percent()
            }
            if (!tight) percent()
            val border = when {
                onSelect == null -> null
                current -> BorderStroke(2.5.dp, if (tooMuch) RegisterColors.Red else RegisterColors.Blue)
                line.mark == null -> BorderStroke(1.5.dp, RegisterColors.ControlBorder)
                else -> BorderStroke(1.5.dp, RegisterColors.Rule)
            }
            val shape = MaterialTheme.shapes.small
            Box(Modifier.widthIn(min = 72.dp).heightIn(min = 46.dp).then(if (border != null) Modifier.background(Color.White, shape).border(border, shape) else Modifier).padding(horizontal = 6.dp), Alignment.Center) {
                Text(ltr(value.ifEmpty { if (onSelect == null) "–" else "" } + if (current) "|" else ""), maxLines = 1, style = MaterialTheme.typography.headlineMedium)
            }
        }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** Digits stand where every phone has them, in Urdu too. Without a [height] for one row, the rows share the height given by [modifier]. */
@Composable
private fun Keys(act: MarksActions, height: Dp?, modifier: Modifier) = CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
    val side = 1.15f * LocalDensity.current.fontScale.coerceIn(1f, 1.4f)
    Row(modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(6.dp)) {
        Column(Modifier.weight(3f), Arrangement.spacedBy(6.dp)) {
            val row = if (height == null) Modifier.weight(1f) else Modifier
            val key = if (height == null) Modifier.fillMaxHeight() else Modifier.heightIn(min = height)
            listOf(listOf(1, 2, 3), listOf(4, 5, 6), listOf(7, 8, 9)).forEach { line ->
                Row(row, Arrangement.spacedBy(6.dp)) { line.forEach { d -> Key(key.weight(1f), { act.digit(d) }) { Digit("$d") } } }
            }
            Row(row, Arrangement.spacedBy(6.dp)) {
                Key(key.weight(2f), { act.digit(0) }) { Digit("0") }
                val point = stringResource(R.string.marks_point)
                Key(key.weight(1f).semantics { contentDescription = point }, act.point) { Digit(".") }
            }
        }
        Column(Modifier.weight(side).fillMaxHeight(), Arrangement.spacedBy(6.dp)) {
            Key(Modifier.fillMaxWidth().weight(1f), act.delete, Color(0xFFCBD4E8)) { Icon(painterResource(R.drawable.ic_delete_digit), stringResource(R.string.marks_delete), Modifier.size(26.dp)) }
            Key(Modifier.fillMaxWidth().weight(1f), act.absent, RegisterColors.LightRed, RegisterColors.Red) { Word(stringResource(R.string.marks_absent)) }
            Key(Modifier.fillMaxWidth().weight(2f), act.next, RegisterColors.Blue, Color.White) { Word(stringResource(R.string.marks_save)) }
        }
    }
}

/** In the font for digits in every language: in the tall lines of the Urdu font they would sit low on the key. */
@Composable
private fun Digit(text: String) = Text(text, Modifier.wrapContentHeight(unbounded = true), fontFamily = HankenGrotesk, fontWeight = FontWeight.SemiBold, lineHeight = 28.sp, style = MaterialTheme.typography.headlineMedium)

@Composable
private fun Word(text: String) = Text(text, Modifier.wrapContentHeight(unbounded = true), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)

@Composable
private fun Key(modifier: Modifier, onClick: () -> Unit, ground: Color = Color.White, color: Color = RegisterColors.Ink, content: @Composable () -> Unit) =
    Surface(onClick, modifier, shape = MaterialTheme.shapes.small, color = ground, contentColor = color) { Box(Modifier.padding(horizontal = 4.dp), Alignment.Center) { content() } }
