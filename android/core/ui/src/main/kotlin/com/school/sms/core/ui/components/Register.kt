package com.school.sms.core.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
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

/** Only the other language. */
@Composable
fun LanguageSwitch(onChoose: (String) -> Unit, modifier: Modifier = Modifier) {
    val other = if (currentLanguage() == AppLanguage.URDU) AppLanguage.ENGLISH else AppLanguage.URDU
    HeaderButton({ onChoose(other) }, modifier) { LanguageName(other) }
}

/** A class and section as one piece: never broken over two lines, and left to right in Urdu too. */
fun sectionLabel(className: String, sectionName: String): String = "\u2066$className $sectionName\u2069".replace(' ', '\u00A0')
