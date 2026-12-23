package com.school.sms.feature.whatsapp

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.school.sms.core.network.api.Language
import com.school.sms.core.ui.components.ErrorState
import com.school.sms.core.ui.components.LoadingState
import com.school.sms.core.ui.components.PageBody
import com.school.sms.core.ui.components.SchoolTopAppBar
import com.school.sms.core.ui.components.marginLine
import com.school.sms.core.ui.messageText
import com.school.sms.core.ui.page.Problem
import com.school.sms.core.ui.theme.HankenGrotesk
import com.school.sms.core.ui.theme.NotoNastaliq
import com.school.sms.core.ui.theme.RegisterColors
import com.school.sms.core.ui.R as UiR

/** Header, main button and choices in green: this goes to parents. */
@Composable
internal fun ForParents(content: @Composable () -> Unit) =
    MaterialTheme(MaterialTheme.colorScheme.copy(primary = RegisterColors.Green), MaterialTheme.shapes, MaterialTheme.typography, content)

/** The frame of a screen whose list may be as long as the school. [loaded] is false while there is nothing to show yet. */
@Composable
internal fun SendPage(
    title: String, subtitle: String?, onBack: () -> Unit, loaded: Boolean, @StringRes failure: Int?, onRetry: () -> Unit,
    @StringRes message: Int? = null, busy: Boolean = false, actions: @Composable RowScope.() -> Unit = {}, footer: (@Composable ColumnScope.() -> Unit)? = null, content: LazyListScope.() -> Unit,
) = Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
    // Leaving while a send is under way would hide what came of it.
    BackHandler(busy) {}
    SchoolTopAppBar(title, onNavigateBack = { if (!busy) onBack() }, subtitle = subtitle, actions = actions)
    PageBody {
        when {
            loaded -> {
                LazyColumn(Modifier.weight(1f).fillMaxWidth(), content = content)
                if (footer != null || message != null) {
                    HorizontalDivider(color = RegisterColors.Rule)
                    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Problem(message)
                        footer?.invoke(this)
                    }
                }
            }
            failure != null -> ErrorState(messageText(failure), Modifier.weight(1f), onRetry = onRetry)
            else -> LoadingState(Modifier.weight(1f))
        }
    }
}

/** The title over a part of the list: amber or red when something has to be done. */
@Composable
internal fun PartTitle(text: String, ground: Color = RegisterColors.Ground, color: Color = RegisterColors.Ink, end: @Composable () -> Unit = {}) = Column {
    Row(Modifier.fillMaxWidth().background(ground).heightIn(min = 44.dp).padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).padding(vertical = 8.dp).semantics { heading() }, color = color, style = MaterialTheme.typography.titleSmall)
        end()
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

/** One child: number in the class in the margin (left out where the server does not say it), name, what is the matter, and a button or a word at the end. */
@Composable
internal fun ChildRow(name: String, roll: Int?, margin: Boolean, detail: String? = null, tone: Color = RegisterColors.Quiet, modifier: Modifier = Modifier, lead: (@Composable () -> Unit)? = null, end: @Composable () -> Unit = {}) = Column(modifier) {
    Row(Modifier.fillMaxWidth().then(if (margin) Modifier.marginLine(46.dp) else Modifier).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
        if (margin) Column(Modifier.width(46.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (lead != null) lead() else Text(roll?.toString() ?: "–", color = RegisterColors.Quiet, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleSmall)
        }
        Column(Modifier.weight(1f).padding(start = if (margin) 12.dp else 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp)) {
            Text(name, style = MaterialTheme.typography.titleMedium)
            if (detail != null) Text(detail, color = tone, style = MaterialTheme.typography.bodyMedium)
        }
        Row(Modifier.padding(end = 14.dp), verticalAlignment = Alignment.CenterVertically) { end() }
    }
    HorizontalDivider(color = RegisterColors.Rule)
}

@Composable
internal fun RowWord(text: String, color: Color = RegisterColors.Quiet) = Text(text, color = color, style = MaterialTheme.typography.bodyMedium)

/** Puts right what stops a message. Blue, because it leads to school work; [name] tells a screen reader whose it is. */
@Composable
internal fun FixButton(fix: Fix, name: String, enabled: Boolean, onClick: () -> Unit) {
    val label = stringResource(fix.label)
    OutlinedButton(onClick, Modifier.heightIn(min = 44.dp).semantics { contentDescription = "$label, $name" }, enabled, MaterialTheme.shapes.small, border = BorderStroke(1.5.dp, RegisterColors.Blue)) {
        Text(label, color = RegisterColors.Blue, style = MaterialTheme.typography.titleSmall)
    }
}

/** A field that opens its choices from the bottom of the screen. */
@Composable
internal fun PickField(label: String, value: String?, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) = Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
    val shown = value ?: stringResource(R.string.wa_choose)
    Text(label, style = MaterialTheme.typography.labelMedium)
    Surface(onClick, Modifier.fillMaxWidth().semantics { contentDescription = "$label: $shown" }, enabled, MaterialTheme.shapes.small, border = BorderStroke(1.5.dp, RegisterColors.ControlBorder)) {
        Row(Modifier.heightIn(min = 46.dp).padding(start = 10.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(shown, Modifier.weight(1f), color = if (value == null) RegisterColors.Quiet else RegisterColors.Ink, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge)
            Icon(painterResource(UiR.drawable.ic_chevron), contentDescription = null, Modifier.size(16.dp).rotate(if (LocalLayoutDirection.current == LayoutDirection.Rtl) -90f else 90f), tint = RegisterColors.Quiet)
        }
    }
}

/** A message as the parent sees it, in the direction and letters of its own language. [file] is the name of the PDF with it. */
@Composable
internal fun Bubble(text: String, language: Language, file: String?) {
    val urdu = language == Language.UR
    CompositionLocalProvider(LocalLayoutDirection provides if (urdu) LayoutDirection.Rtl else LayoutDirection.Ltr) {
        val base = TextStyle(fontFamily = if (urdu) NotoNastaliq else HankenGrotesk, fontSize = 16.sp, lineHeight = if (urdu) 31.sp else 22.sp)
        Surface(Modifier.fillMaxWidth().padding(end = 28.dp), MaterialTheme.shapes.small, Color.White, RegisterColors.Ink) {
            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (file != null) Row(
                    Modifier.fillMaxWidth().background(RegisterColors.Ground, MaterialTheme.shapes.small).padding(10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(painterResource(UiR.drawable.ic_report), contentDescription = null, Modifier.size(24.dp), tint = RegisterColors.Red)
                    Text(file, style = base)
                }
                Text(text, style = base)
                Text(MessageTexts.footer(language), color = RegisterColors.Quiet, style = base.copy(fontSize = 14.sp, lineHeight = if (urdu) 27.sp else 18.sp))
            }
        }
    }
}
