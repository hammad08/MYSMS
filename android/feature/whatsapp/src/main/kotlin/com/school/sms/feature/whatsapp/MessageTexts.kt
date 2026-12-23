package com.school.sms.feature.whatsapp

import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Notice

/**
 * What parents read. The wording is that of backend/src/whatsapp/templates.registry.ts and the values follow variables.ts;
 * MessageTextsTest fails when the two differ.
 */
internal object MessageTexts {
    const val RESULT_EN = "Dear Parent, this is {{1}}. The {{2}} result of {{3}} (Class {{4}}, Section {{5}}) is ready. Result: {{6}}. Overall percentage: {{7}}. The detailed result report is attached as a PDF. Thank you."
    const val RESULT_UR = "محترم والدین، یہ {{1}} کی طرف سے پیغام ہے۔ {{2}} کا نتیجہ، طالب علم: {{3}}، جماعت: {{4}}، سیکشن: {{5}}، نتیجہ: {{6}}، مجموعی فیصد: {{7}}۔ تفصیلی نتیجہ رپورٹ پی ڈی ایف کی صورت میں منسلک ہے۔ شکریہ۔"
    const val NOTICE_EN = "Dear Parent, this is a notice from {{1}}.\n\nTitle: {{2}}\n\n{{3}}\n\nFor any questions, please contact the school office. Thank you."
    const val NOTICE_UR = "محترم والدین، یہ {{1}} کی طرف سے اطلاع ہے۔\n\nعنوان: {{2}}\n\n{{3}}\n\nکسی بھی سوال کے لیے براہ کرم اسکول کے دفتر سے رابطہ کریں۔ شکریہ۔"
    const val NOTICE_PDF_EN = "Dear Parent, {{1}} has issued a notice titled {{2}}. Please read the attached PDF for the full details. Thank you."
    const val NOTICE_PDF_UR = "محترم والدین، {{1}} نے ایک اطلاع جاری کی ہے جس کا عنوان {{2}} ہے۔ مکمل تفصیل کے لیے منسلک پی ڈی ایف ملاحظہ کریں۔ شکریہ۔"
    const val FOOTER_EN = "Reply STOP to stop these messages."
    const val FOOTER_UR = "پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔"

    /** A longer notice goes out as a PDF: MAX_TEXT_NOTICE in notices.service.ts. */
    const val LONGEST_TEXT = 650

    private val SLOT = Regex("""\{\{(\d)\}\}""")
    private val CLASS_WORD = Regex("""^\s*(?:class|جماعت|کلاس)\s+(?=\d|\S+\s*$)""", RegexOption.IGNORE_CASE)

    private fun fill(text: String, vararg values: String) = SLOT.replace(text) { values[it.groupValues[1].toInt() - 1] }

    fun footer(language: Language) = if (language == Language.UR) FOOTER_UR else FOOTER_EN

    /** WhatsApp takes no line breaks inside a value, so the server puts a text on one line. */
    fun singleLine(text: String) = text.replace(Regex("[\r\n\t]+"), " ").replace(Regex(" {2,}"), " ").trim()

    fun result(language: Language, school: String, term: Int, student: String, className: String, section: String, passed: Boolean, percentage: String): String {
        val urdu = language == Language.UR
        return fill(
            if (urdu) RESULT_UR else RESULT_EN, school, if (urdu) "ٹرم $term" else "Term $term", student, className.replace(CLASS_WORD, ""), section,
            if (urdu) (if (passed) "کامیاب" else "ناکام") else if (passed) "PASS" else "FAIL", "$percentage%",
        )
    }

    fun notice(language: Language, school: String, title: String, body: String, asPdf: Boolean): String {
        val urdu = language == Language.UR
        return if (asPdf) fill(if (urdu) NOTICE_PDF_UR else NOTICE_PDF_EN, school, title) else fill(if (urdu) NOTICE_UR else NOTICE_EN, school, title, singleLine(body))
    }
}

/** The title and text that a parent who prefers [language] gets. */
internal fun Notice.textIn(language: Language): Pair<String, String> {
    val other = translation
    return if (language != this.language && other != null) (other.title?.value ?: title) to other.body else title to body
}

internal val Notice.languages get() = if (translation != null) listOf(Language.UR, Language.EN) else listOf(language)
