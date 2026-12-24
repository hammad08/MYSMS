package com.school.sms.core.ui.components

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.R
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.theme.RegisterColors

/** True on a screen that the tabs open directly: the way out is another tab, so its header shows no arrow. */
val LocalTabRoot = compositionLocalOf { false }

private class TabLook(@StringRes val label: Int, @DrawableRes val icon: Int)

private fun lookOf(tab: Route, teacher: Boolean) = when (tab) {
    Route.StudentList -> TabLook(R.string.tab_students, R.drawable.ic_students)
    Route.AttendanceHome -> TabLook(R.string.tab_attendance, R.drawable.ic_exams)
    Route.ExamsTermPicker -> TabLook(if (teacher) R.string.tab_marks else R.string.tab_exams, R.drawable.ic_report)
    Route.DiaryPicker -> TabLook(R.string.tab_diary, R.drawable.ic_diary)
    Route.SendNoticeCompose -> TabLook(R.string.tab_messages, R.drawable.ic_messages)
    else -> TabLook(R.string.tab_home, R.drawable.ic_home)
}

/** The main parts of the app, always in reach at the bottom of their first screens. */
@Composable
fun TabBar(tabs: List<Route>, selected: Route, teacher: Boolean, onSelect: (Route) -> Unit) {
    val sideways = LocalConfiguration.current.run { screenWidthDp > screenHeightDp }
    // Five names share the width of the phone: very large letters would be cut off.
    val shrink = LocalDensity.current.fontScale.let { if (it > 1f) 1f / it else 1f }
    Column(Modifier.fillMaxWidth().background(Color.White)) {
        HorizontalDivider(color = RegisterColors.Rule)
        Row(Modifier.besideCutout().navigationBarsPadding().padding(vertical = if (sideways) 2.dp else 6.dp).selectableGroup()) {
            tabs.forEach { tab ->
                val on = tab == selected
                val look = lookOf(tab, teacher)
                val color = if (on) RegisterColors.Blue else RegisterColors.Quiet
                val icon: @Composable () -> Unit = {
                    Box(Modifier.background(if (on) RegisterColors.LightBlue else Color.Transparent, MaterialTheme.shapes.small).padding(horizontal = if (sideways) 6.dp else 14.dp, vertical = 3.dp)) {
                        Icon(painterResource(look.icon), contentDescription = null, Modifier.size(24.dp), tint = color)
                    }
                }
                val name: @Composable () -> Unit = {
                    Text(stringResource(look.label), color = color, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall.run { copy(fontSize = fontSize * shrink) })
                }
                val part = Modifier.weight(1f).heightIn(min = if (sideways) 44.dp else 52.dp).selectable(on, role = Role.Tab) { onSelect(tab) }
                if (sideways) Row(part, Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { icon(); name() }
                else Column(part, Arrangement.spacedBy(1.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) { icon(); name() }
            }
        }
    }
}
