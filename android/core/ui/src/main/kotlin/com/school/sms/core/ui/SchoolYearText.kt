package com.school.sms.core.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import com.school.sms.core.network.api.Session
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** Why there is nothing to mark today: [year] has not started, or is over. */
@Composable
fun notRunningText(year: Session, today: LocalDate): String {
    val ahead = "$today" < year.startDate
    val date = LocalDate.parse(if (ahead) year.startDate else year.endDate).format(DateTimeFormatter.ofPattern("d MMMM yyyy", LocalConfiguration.current.locales[0]))
    return stringResource(if (ahead) R.string.ui_year_ahead else R.string.ui_year_over, "\u2066${year.name}\u2069", date)
}
