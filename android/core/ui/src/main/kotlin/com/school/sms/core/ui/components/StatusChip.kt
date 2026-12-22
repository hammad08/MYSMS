package com.school.sms.core.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.school.sms.core.ui.theme.Spacing
import com.school.sms.core.ui.theme.schoolColors

enum class StatusTone { Success, Warning, Error, Info, Neutral }

/** UI-level attendance statuses; features map their own domain type to this. */
enum class AttendanceChipStatus(val label: String, val tone: StatusTone) {
    Present("Present", StatusTone.Success),
    Late("Late", StatusTone.Warning),
    Absent("Absent", StatusTone.Error),
    Leave("Leave", StatusTone.Info),
}

/** UI-level WhatsApp delivery statuses. */
enum class DeliveryChipStatus(val label: String, val tone: StatusTone) {
    Sent("Sent", StatusTone.Success),
    Failed("Failed", StatusTone.Error),
    Pending("Pending", StatusTone.Neutral),
}

/** Pill with a colour dot and a text label; the label means colour is never the only signal. */
@Composable
fun StatusChip(label: String, tone: StatusTone, modifier: Modifier = Modifier) {
    val extended = MaterialTheme.schoolColors
    val scheme = MaterialTheme.colorScheme
    val container: Color
    val content: Color
    val dot: Color
    when (tone) {
        StatusTone.Success -> { container = extended.successContainer; content = extended.onSuccessContainer; dot = extended.success }
        StatusTone.Warning -> { container = extended.warningContainer; content = extended.onWarningContainer; dot = extended.warning }
        StatusTone.Error -> { container = scheme.errorContainer; content = scheme.onErrorContainer; dot = scheme.error }
        StatusTone.Info -> { container = extended.infoContainer; content = extended.onInfoContainer; dot = extended.info }
        StatusTone.Neutral -> { container = scheme.surfaceVariant; content = scheme.onSurfaceVariant; dot = scheme.outline }
    }
    Surface(modifier = modifier, shape = CircleShape, color = container, contentColor = content) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(dot))
            Text(label, style = MaterialTheme.typography.labelMedium)
        }
    }
}

@Composable
fun AttendanceStatusChip(status: AttendanceChipStatus, modifier: Modifier = Modifier) =
    StatusChip(status.label, status.tone, modifier)

@Composable
fun DeliveryStatusChip(status: DeliveryChipStatus, modifier: Modifier = Modifier) =
    StatusChip(status.label, status.tone, modifier)

@LightDarkPreviews
@Composable
private fun StatusChipPreview() {
    PreviewHost {
        Column(Modifier.padding(Spacing.md), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                AttendanceChipStatus.entries.forEach { AttendanceStatusChip(it) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                DeliveryChipStatus.entries.forEach { DeliveryStatusChip(it) }
            }
        }
    }
}
