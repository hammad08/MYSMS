package com.school.sms.core.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.Box

/** Standard list row: optional leading avatar, headline, supporting text and trailing slot (e.g. a status chip). */
@Composable
fun SchoolListRow(
    headline: String,
    modifier: Modifier = Modifier,
    supporting: String? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)? = null,
) {
    ListItem(
        headlineContent = { Text(headline) },
        modifier = if (onClick != null) modifier.clickable(onClick = onClick) else modifier,
        supportingContent = if (supporting != null) {
            { Text(supporting) }
        } else {
            null
        },
        leadingContent = leading,
        trailingContent = trailing,
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
    )
}

/** Circle with the first letters of [name]; a cheap stand-in until student photos load. */
@Composable
fun InitialsAvatar(name: String, modifier: Modifier = Modifier) {
    val initials = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2)
        .joinToString("") { it.first().uppercase() }
    Surface(
        modifier = modifier.size(40.dp),
        shape = CircleShape,
        color = MaterialTheme.colorScheme.primaryContainer,
        contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(initials, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@LightDarkPreviews
@Composable
private fun ListRowPreview() {
    PreviewHost {
        Column {
            SchoolListRow(
                headline = "Aisha Khan",
                supporting = "Class 6 - B  |  Adm. 2041",
                leading = { InitialsAvatar("Aisha Khan") },
                trailing = { AttendanceStatusChip(AttendanceChipStatus.Present) },
                onClick = {},
            )
            HorizontalDivider()
            SchoolListRow(
                headline = "Bilal Ahmed",
                supporting = "Class 6 - B  |  Adm. 2042",
                leading = { InitialsAvatar("Bilal Ahmed") },
                trailing = { DeliveryStatusChip(DeliveryChipStatus.Failed) },
            )
        }
    }
}
