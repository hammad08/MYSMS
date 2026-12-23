package com.school.sms.core.ui

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/** The language of the app on this phone: "en" or "ur". It is a choice of its own, whatever the phone is set to. */
object AppLanguage {
    const val ENGLISH = "en"
    const val URDU = "ur"
    private const val FIELD = "language"

    private fun prefs(context: Context) = context.getSharedPreferences("app", Context.MODE_PRIVATE)

    fun current(context: Context): String = prefs(context).getString(FIELD, null) ?: ENGLISH

    /** The activity has to be recreated afterwards. */
    fun choose(context: Context, language: String) = prefs(context).edit().putString(FIELD, language).apply()

    /** For attachBaseContext: texts, fonts and the direction of the layout all follow from this configuration. */
    fun wrap(base: Context): Context {
        val locale = Locale.forLanguageTag(current(base))
        return base.createConfigurationContext(Configuration(base.resources.configuration).apply { setLocale(locale); setLayoutDirection(locale) })
    }
}
