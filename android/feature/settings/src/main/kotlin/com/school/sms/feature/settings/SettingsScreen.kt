package com.school.sms.feature.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.School
import com.school.sms.core.ui.AppLanguage
import com.school.sms.core.ui.components.ChoiceButton
import com.school.sms.core.ui.components.PrimaryButton
import com.school.sms.core.ui.components.SchoolTextField
import com.school.sms.core.ui.nav.Route
import com.school.sms.core.ui.page.DangerButton
import com.school.sms.core.ui.page.FormPage
import com.school.sms.core.ui.page.Heading
import com.school.sms.core.ui.page.Hint
import com.school.sms.core.ui.page.PageRow
import com.school.sms.core.ui.page.PageState
import com.school.sms.core.ui.page.Problem
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale
import com.school.sms.core.ui.R as UiR

/** 0 is Sunday, as the server counts. */
internal fun weekday(day: Int, locale: Locale, style: TextStyle = TextStyle.SHORT): String = DayOfWeek.of(if (day == 0) 7 else day).getDisplayName(style, locale)

@Composable
fun SettingsScreen(state: PageState<Overview>, me: Me, onOpen: (Route) -> Unit, onBack: () -> Unit, onRetry: () -> Unit, onSignOut: () -> Unit, onLanguage: (String) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    // Signing out must work without internet too, so the page is there before the numbers are.
    FormPage(stringResource(R.string.settings_title), PageState(data = Unit), onBack, onRetry, subtitle = state.data?.school?.name ?: me.schoolName) {
        val o = state.data
        val missing = stringResource(R.string.settings_missing)
        fun count(n: Int?, text: String) = if (n == 0) missing else text.takeIf { n != null }
        if (o == null && state.failure != null) Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) { Problem(state.failure) }
        Heading(stringResource(R.string.settings_school))
        PageRow(stringResource(R.string.school_title), onClick = { onOpen(Route.SettingsSchool) })
        PageRow(stringResource(R.string.sessions_title), value = if (o != null) o.session?.name ?: missing else null, alert = o != null && o.session == null, onClick = { onOpen(Route.SettingsSessions) })
        PageRow(stringResource(R.string.classes_title), value = count(o?.sections, pluralStringResource(R.plurals.section_count, o?.sections ?: 0, o?.sections ?: 0)), alert = o?.sections == 0, onClick = { onOpen(Route.SettingsStructure) })
        PageRow(stringResource(R.string.subjects_title), value = count(o?.subjects, "${o?.subjects}"), alert = o?.subjects == 0, onClick = { onOpen(Route.SettingsSubjects) })
        PageRow(stringResource(R.string.teachers_title), value = count(o?.teachers, "${o?.teachers}"), alert = o?.teachers == 0, onClick = { onOpen(Route.SettingsTeachers) })
        Heading(stringResource(R.string.settings_rules))
        PageRow(stringResource(R.string.settings_grading), onClick = { onOpen(Route.ExamsGrading) })
        PageRow(stringResource(R.string.times_title), value = o?.attendance?.let { stringResource(R.string.times_value, clock(it.lateCutoff, locale)) }, onClick = { onOpen(Route.SettingsLateCutoff) })
        PageRow(stringResource(R.string.numbers_title), value = o?.nextNumber?.let { stringResource(R.string.numbers_value, "\u2066$it\u2069") }, onClick = { onOpen(Route.SettingsAdmission) })
        Heading(stringResource(R.string.settings_records))
        PageRow(stringResource(R.string.log_title), onClick = { onOpen(Route.SettingsAuditLogs) })
        Heading(stringResource(R.string.settings_you))
        PageRow(me.name, detail = me.email)
        Column(Modifier.padding(16.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.app_language), style = MaterialTheme.typography.titleSmall)
            LanguageButtons(if (locale.language == AppLanguage.URDU) Language.UR else Language.EN) { onLanguage(it.value) }
            DangerButton(stringResource(R.string.settings_sign_out), onSignOut, Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun LanguageButtons(chosen: Language, onChoose: (Language) -> Unit) = Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    ChoiceButton(stringResource(R.string.english), chosen == Language.EN, Modifier.weight(1f)) { onChoose(Language.EN) }
    ChoiceButton(stringResource(R.string.urdu), chosen == Language.UR, Modifier.weight(1f)) { onChoose(Language.UR) }
}

@Composable
fun SchoolScreen(state: PageState<School>, onSave: (String, Language, () -> Unit) -> Unit, onBack: () -> Unit, onRetry: () -> Unit) {
    var name by remember(state.data?.name) { mutableStateOf(state.data?.name.orEmpty()) }
    var language by remember(state.data?.defaultLanguage) { mutableStateOf(state.data?.defaultLanguage ?: Language.EN) }
    val changed = state.data?.let { it.name != name.trim() || it.defaultLanguage != language } == true
    FormPage(stringResource(R.string.school_title), state, onBack, onRetry, unsaved = changed, footer = {
        PrimaryButton(stringResource(UiR.string.ui_save), { onSave(name, language, onBack) }, Modifier.fillMaxWidth(), enabled = changed && name.isNotBlank(), loading = state.busy)
    }) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SchoolTextField(name, { name = it.take(150) }, stringResource(R.string.school_name), helperText = stringResource(R.string.school_name_hint))
            Text(stringResource(R.string.school_language), style = MaterialTheme.typography.titleSmall)
            LanguageButtons(language) { language = it }
            Hint(stringResource(R.string.school_language_hint))
        }
    }
}
