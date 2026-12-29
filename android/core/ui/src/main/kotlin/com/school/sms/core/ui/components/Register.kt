package com.school.sms.core.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.R
import com.school.sms.core.ui.theme.HankenGrotesk
import com.school.sms.core.ui.theme.NotoNastaliq
import com.school.sms.core.ui.theme.RegisterColors

/** The red line of a paper register, [at] from the start edge. */
fun Modifier.marginLine(at: Dp, width: Dp = 1.5.dp): Modifier = drawBehind {
    val x = if (layoutDirection == LayoutDirection.Ltr) at.toPx() else size.width - at.toPx()
    drawLine(RegisterColors.MarginLine, Offset(x, 0f), Offset(x, size.height), width.toPx())
}

/** The blue, ruled cover on the sign-in screen. */
fun Modifier.registerCover(): Modifier = background(RegisterColors.Blue).drawBehind {
    var y = 60.dp.toPx()
    while (y < size.height) {
        drawLine(Color.White.copy(alpha = 0.18f), Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
        y += 60.dp.toPx()
    }
}.marginLine(47.dp, 2.dp)

/** A line of the register that opens a part of the app: icon in the margin, title and one line about it. */
@Composable
fun RegisterMenuRow(icon: Painter, title: String, detail: String?, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 72.dp).drawBehind {
            drawLine(RegisterColors.Rule, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
        }.clickable(role = Role.Button, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(64.dp), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, Modifier.size(30.dp), tint = RegisterColors.Blue)
        }
        Column(Modifier.weight(1f).padding(start = 14.dp, top = 8.dp, bottom = 8.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge, color = RegisterColors.Ink)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Icon(painterResource(R.drawable.ic_chevron), contentDescription = null, Modifier.padding(end = 16.dp).size(22.dp), tint = RegisterColors.Quiet)
    }
}

/** One piece of work: what it is, how far it is, and a [button] when there is something to do. [tone] is the colour of the icon. [soon]: not available yet, so it is grey and a tap does nothing. */
@Composable
fun WorkRow(icon: Painter, title: String, detail: String?, tone: Color = RegisterColors.Blue, button: String? = null, soon: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 68.dp).drawBehind {
            drawLine(RegisterColors.Rule, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
        }.clickable(enabled = !soon, role = Role.Button, onClick = onClick).marginLine(54.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(54.dp), contentAlignment = Alignment.Center) { Icon(icon, contentDescription = null, Modifier.size(24.dp), tint = if (soon) RegisterColors.Quiet else tone) }
        Column(Modifier.weight(1f).padding(start = 12.dp, top = 8.dp, end = 8.dp, bottom = 8.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = if (soon) RegisterColors.Quiet else RegisterColors.Ink)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = RegisterColors.Quiet)
        }
        // The whole row is the button; a second one with the same meaning would only be read out twice.
        if (soon) ComingSoon(Modifier.padding(end = 14.dp))
        else if (button != null) Box(Modifier.padding(end = 14.dp).border(1.5.dp, RegisterColors.Blue, MaterialTheme.shapes.small).heightIn(min = 44.dp).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
            Text(button, color = RegisterColors.Blue, style = MaterialTheme.typography.titleSmall)
        } else Icon(painterResource(R.drawable.ic_chevron), contentDescription = null, Modifier.padding(end = 14.dp).size(20.dp), tint = RegisterColors.Quiet)
    }
}

/** The mark on what is there but not available yet. */
@Composable
fun ComingSoon(modifier: Modifier = Modifier) = Text(
    stringResource(R.string.ui_soon), modifier.background(RegisterColors.Rule, MaterialTheme.shapes.small).padding(horizontal = 8.dp, vertical = 4.dp), color = RegisterColors.Ink, style = MaterialTheme.typography.labelMedium,
)

/** A button on a blue or green header: white when [filled], else an outline. */
@Composable
fun HeaderButton(onClick: () -> Unit, modifier: Modifier = Modifier, filled: Boolean = false, content: @Composable () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = modifier.heightIn(min = 44.dp),
        shape = MaterialTheme.shapes.small,
        color = if (filled) Color.White else Color.Transparent,
        contentColor = if (filled) RegisterColors.Blue else Color.White,
        border = if (filled) null else BorderStroke(1.5.dp, Color.White.copy(alpha = 0.6f)),
    ) {
        Box(Modifier.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) { content() }
    }
}

/** Each language is written in its own letters, so that a person can find theirs. */
@Composable
private fun LanguageName(language: String) {
    val urdu = language == AppLanguage.URDU
    Text(if (urdu) "اردو" else "English", fontFamily = if (urdu) NotoNastaliq else HankenGrotesk, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
}

@Composable
private fun currentLanguage() = if (LocalConfiguration.current.locales[0].language == AppLanguage.URDU) AppLanguage.URDU else AppLanguage.ENGLISH

/** Both languages side by side, the current one filled. */
@Composable
fun LanguageChoice(onChoose: (String) -> Unit, modifier: Modifier = Modifier) {
    val current = currentLanguage()
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        listOf(AppLanguage.ENGLISH, AppLanguage.URDU).forEach { HeaderButton({ onChoose(it) }, filled = it == current) { LanguageName(it) } }
    }
}

/** What a screen is about, such as "Class 5 A"; a tap lets the person switch. [label] says so to a screen reader. */
@Composable
fun HeaderChoice(text: String, label: String, modifier: Modifier = Modifier, onClick: () -> Unit) =
    HeaderButton(onClick, modifier.widthIn(max = 190.dp).semantics { contentDescription = if (text == label) label else "$label: $text" }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(text, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
            Icon(painterResource(R.drawable.ic_chevron), contentDescription = null, Modifier.size(16.dp).rotate(if (LocalLayoutDirection.current == LayoutDirection.Rtl) -90f else 90f))
        }
    }

/** Only the other language. */
@Composable
fun LanguageSwitch(onChoose: (String) -> Unit, modifier: Modifier = Modifier) {
    val other = if (currentLanguage() == AppLanguage.URDU) AppLanguage.ENGLISH else AppLanguage.URDU
    HeaderButton({ onChoose(other) }, modifier) { LanguageName(other) }
}

/** A class and section as one piece: never broken over two lines, and left to right in Urdu too. */
fun sectionLabel(className: String, sectionName: String): String = "\u2066$className $sectionName\u2069".replace(' ', '\u00A0')
