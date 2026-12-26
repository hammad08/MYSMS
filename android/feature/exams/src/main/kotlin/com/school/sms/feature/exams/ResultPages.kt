package com.school.sms.feature.exams

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import androidx.core.content.res.ResourcesCompat
import com.school.sms.core.network.api.GradeBand
import com.school.sms.core.network.api.Outcome
import com.school.sms.core.network.api.StudentResult
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import com.school.sms.core.ui.R as UiR

/** What the pages of a class have in common. [provisional]: the results are not locked, or the school does not have all of these marks. */
data class ResultPaper(val school: String, val urdu: Boolean, val passMark: Int, val bands: List<GradeBand>, val provisional: Boolean)

private val INK = Color.rgb(0x14, 0x20, 0x4A)
private val BLUE = Color.rgb(0x2A, 0x3F, 0x9D)
private val QUIET = Color.rgb(0x55, 0x5F, 0x82)
private val RED = Color.rgb(0xB3, 0x20, 0x3E)
private val RULE = Color.rgb(0xD3, 0xDA, 0xEA)
private val LIGHT_BLUE = Color.rgb(0xE8, 0xED, 0xFA)
private val LIGHT_RED = Color.rgb(0xFB, 0xE9, 0xEC)

/** The fixed words of a page: the same as in backend/src/pdf/labels.ts. */
private class Words(private val urdu: Boolean) {
    private fun of(en: String, ur: String) = if (urdu) ur else en
    fun ltr(text: String) = "\u2066$text\u2069"
    /** "Class 5" is written "5" after the word for class. */
    fun room(className: String, section: String) = ltr("${className.replace(Regex("^class\\s+", RegexOption.IGNORE_CASE), "")}-$section")

    val reportCard = of("Report card", "رزلٹ کارڈ")
    val classSheet = of("Class result sheet", "جماعت کا رزلٹ")
    val provisional = of("Provisional: these results are not final yet.", "عارضی: یہ نتائج ابھی حتمی نہیں ہیں۔")
    fun term(n: Int) = if (urdu) listOf("پہلی ٹرم", "دوسری ٹرم", "تیسری ٹرم")[n - 1] else "Term $n"
    fun termShort(n: Int) = of("Term $n", "ٹرم $n")
    val withTotal = of("Term 3, with the total of all three terms", "تیسری ٹرم، تینوں ٹرموں کے مجموعے کے ساتھ")
    val allTerms = of("All three terms", "تینوں ٹرمیں")
    val student = of("Student", "طالب علم")
    val father = of("Father", "والد")
    val schoolClass = of("Class", "جماعت")
    fun classLine(c: String, s: String) = of("$c, Section $s", "${ltr(c)}، سیکشن ${ltr(s)}")
    val roll = of("Roll number", "رول نمبر")
    val admission = of("Admission no.", "داخلہ نمبر")
    val session = of("Session", "سیشن")
    val subject = of("Subject", "مضمون")
    val outOf = of("Out of", "کل نمبر")
    val marks = of("Marks", "حاصل کردہ")
    val percentage = of("Percentage", "فیصد")
    val grade = of("Grade", "گریڈ")
    val total = of("Total", "میزان")
    val name = of("Name", "نام")
    val result = of("Result", "نتیجہ")
    val allTotal = of("All terms", "تینوں ٹرمیں")
    val allPercentage = of("All terms %", "مجموعی فیصد")
    val allResult = of("All terms result", "مجموعی نتیجہ")
    val pass = of("PASS", "پاس")
    val fail = of("FAIL", "فیل")
    val absent = of("ABS", "غیر حاضر")
    fun gradeLine(g: String) = of("Grade $g", "گریڈ ${ltr(g)}")
    fun passNote(mark: Int) = of("Pass mark is $mark% in every subject.", "ہر مضمون میں پاس ہونے کے لیے $mark فیصد نمبر ضروری ہیں۔")
    val absentNote = of("ABS means absent and counts as 0.", "غیر حاضری کے نمبر 0 شمار ہوتے ہیں۔")
    val teacher = of("Class teacher", "کلاس ٹیچر")
    val principal = of("Principal", "پرنسپل")
    fun sheetLine(room: String, term: String, session: String) = of("Class $room, $term, session $session.", "جماعت $room، $term، سیشن ${ltr(session)}۔")
    fun everyOutOf(max: String) = of("Every subject is out of $max.", "ہر مضمون کے کل نمبر $max ہیں۔")
    fun footer(passed: Int, failed: Int) = of("$passed passed, $failed failed. Marks below the pass mark are in bold.", "$passed پاس، $failed فیل۔ پاس مارک سے کم نمبر موٹے لکھے گئے ہیں۔")
    fun page(n: Int, of: Int) = of("Page $n of $of", "صفحہ $n از $of")
}

private class Column(val head: String, val share: Float)
private class PageCell(val text: String, val bold: Boolean = false, val color: Int = INK)

/** Pages in the making: 794 by 1123 units, the A4 page of the server's PDFs. On an Urdu page everything is the mirror image. */
private class Paper(val urdu: Boolean, wide: Boolean, val margin: Float, private val regular: Typeface, private val heavy: Typeface) {
    val width = if (wide) 1123f else 794f
    val height = if (wide) 794f else 1123f
    val inner = width - 2 * margin
    val pages = mutableListOf(mutableListOf<(Canvas) -> Unit>())
    var y = margin

    fun fits(more: Float) = y + more <= height - margin - 24
    fun newPage() { pages += mutableListOf<(Canvas) -> Unit>(); y = margin }

    fun paint(size: Float, bold: Boolean, ink: Int = INK) = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = size; typeface = if (bold) heavy else regular; color = ink }

    /** Text in a box as wide as [w]; the numbers of a table stand at its end. */
    fun lay(text: String, w: Float, size: Float, bold: Boolean = false, ink: Int = INK, align: Layout.Alignment = Layout.Alignment.ALIGN_NORMAL): StaticLayout =
        StaticLayout.Builder.obtain(text, 0, text.length, paint(size, bold, ink), w.toInt().coerceAtLeast(1)).setAlignment(align).setIncludePad(false)
            .setTextDirection(if (urdu) TextDirectionHeuristics.RTL else TextDirectionHeuristics.LTR).build()

    fun put(text: StaticLayout, x: Float, top: Float, page: Int = pages.lastIndex) {
        val left = if (urdu) width - x - text.width else x
        pages[page] += { c -> c.save(); c.translate(left, top); text.draw(c); c.restore() }
    }

    fun box(x: Float, top: Float, w: Float, h: Float, ink: Int) {
        val left = if (urdu) width - x - w else x
        pages.last() += { c -> c.drawRect(left, top, left + w, top + h, Paint().apply { color = ink }) }
    }

    fun line(thick: Float, ink: Int) { box(margin, y, inner, thick, ink); y += thick }

    fun paragraph(text: String, size: Float, bold: Boolean = false, ink: Int = INK, after: Float = 4f) = lay(text, inner, size, bold, ink).let { put(it, margin, y); y += it.height + after }

    /** The head repeats on a new page, and the last row stays with the total. */
    fun table(columns: List<Column>, rows: List<List<PageCell>>, size: Float, padX: Float, padY: Float, total: List<PageCell>? = null) {
        var letters = size
        fun word(text: String) = text.split(' ').maxOf { paint(letters, true).measureText(it) }
        fun needs() = columns.mapIndexed { j, c ->
            maxOf(word(c.head), (rows + listOfNotNull(total)).maxOfOrNull { r -> paint(letters, true).measureText(r[j].text).let { if (j == 0) maxOf(word(r[j].text), minOf(it, inner * 0.18f)) else it } } ?: 0f) + 2 * padX + 1
        }
        var least = needs()
        while (least.sum() > inner && letters > size * 0.6f) { letters -= 0.5f; least = needs() }
        var widths = columns.map { inner * it.share / columns.sumOf { c -> c.share.toDouble() }.toFloat() }
        if (widths.zip(least).any { (w, l) -> w < l }) {
            val extra = inner - least.sum()
            widths = if (extra >= 0) least.mapIndexed { j, w -> if (j == 0) w + extra * 0.8f else w + extra * 0.2f / (columns.size - 1) } else least.map { it * inner / least.sum() }
        }
        fun laid(row: List<PageCell>, bold: Boolean) = row.mapIndexed { j, e -> lay(e.text, widths[j] - 2 * padX, letters, bold || j == 0 || e.bold, e.color, if (j == 0) Layout.Alignment.ALIGN_NORMAL else Layout.Alignment.ALIGN_OPPOSITE) }
        fun tall(row: List<StaticLayout>) = row.maxOf { it.height } + 2 * padY
        fun draw(row: List<StaticLayout>) {
            var x = margin
            row.forEachIndexed { j, t -> put(t, x + padX, y + padY); x += widths[j] }
            y += tall(row)
        }
        val head = laid(columns.map { PageCell(it.head) }, true)
        fun head() { line(2f, INK); draw(head); line(1.5f, INK) }
        val body = rows.map { laid(it, false) }
        val end = total?.let { laid(it, true) }
        if (!fits(tall(head) + 4 + (body.firstOrNull()?.let(::tall) ?: 0f))) newPage()
        head()
        body.forEachIndexed { n, row ->
            if (!fits(tall(row) + 1 + (if (end != null && n == body.lastIndex) tall(end) + 2 else 0f))) { newPage(); head() }
            draw(row)
            line(1f, RULE)
        }
        if (end != null) { draw(end); line(2f, INK) }
    }
}

/** Report cards and the sheet of a class, made on the phone: the same pages as those of the server (backend/src/pdf/layouts). */
class ResultPages private constructor(private val paper: (Context) -> Paper) {
    fun pdf(context: Context): ByteArray {
        val p = paper(context)
        val document = PdfDocument()
        p.pages.forEachIndexed { n, _ ->
            val page = document.startPage(PdfDocument.PageInfo.Builder((p.width * PT).toInt(), (p.height * PT).toInt(), n + 1).create())
            page.canvas.scale(PT, PT)
            p.pages[n].forEach { it(page.canvas) }
            document.finishPage(page)
        }
        return ByteArrayOutputStream().also { document.writeTo(it); document.close() }.toByteArray()
    }

    /** Draws page [n] in units of 794 to the width of an upright A4 page, and says how many pages there are. */
    fun draw(context: Context, canvas: Canvas, n: Int): Int = paper(context).pages.also { p -> p[n].forEach { it(canvas) } }.size

    companion object {
        private const val PT = 595f / 794f

        private fun fonts(context: Context) = (ResourcesCompat.getFont(context, UiR.font.hanken_grotesk) ?: Typeface.DEFAULT).let { it to Typeface.create(it, Typeface.BOLD) }

        private fun Paper.head(p: ResultPaper, w: Words, title: String, line: String) {
            paragraph(p.school, 18f, bold = true, ink = BLUE)
            paragraph(title, 30f, bold = true)
            paragraph(line, 16f)
            if (p.provisional) paragraph(w.provisional, 16f, bold = true, ink = RED)
            y += 8
            line(3f, BLUE)
        }

        private fun Paper.numbers(w: Words) {
            if (pages.size > 1) pages.indices.forEach { n -> put(lay(w.page(n + 1, pages.size), inner, 12f, ink = QUIET, align = Layout.Alignment.ALIGN_OPPOSITE), margin, height - margin + 4, n) }
        }

        /** [r] has to be complete. */
        fun card(p: ResultPaper, r: StudentResult, father: String) = ResultPages { context ->
            require(r.complete)
            val (regular, heavy) = fonts(context)
            // One page for any usual number of subjects: the rows get tighter step by step before a second page starts.
            var paper = card(p, r, father, 1f, regular, heavy)
            for (scale in listOf(0.85f, 0.7f, 0.55f)) if (paper.pages.size > 1) paper = card(p, r, father, scale, regular, heavy)
            paper.also { it.numbers(Words(p.urdu)) }
        }

        private fun card(p: ResultPaper, r: StudentResult, father: String, scale: Float, regular: Typeface, heavy: Typeface): Paper {
            val w = Words(p.urdu)
            val all = r.cumulative
            val c = Paper(p.urdu, false, if (all != null) 44f else 56f, regular, heavy)
            val gap = (if (all != null) 14f else 26f) * scale
            c.head(p, w, w.reportCard, if (all != null) w.withTotal else w.term(r.termNo))
            c.y += gap

            val facts = listOf(
                w.student to r.student.name, w.father to father, w.schoolClass to w.classLine(r.student.className, r.student.sectionName),
                w.roll to (r.student.rollNo?.toString() ?: "-"), w.admission to w.ltr(r.student.admissionNo), w.session to w.ltr(r.sessionName),
            )
            val half = (c.inner - 32) / 2
            for (pair in facts.chunked(2)) {
                val laid = pair.map { (label, value) -> c.lay(label, LABEL, 16f, ink = QUIET) to c.lay(value, half - LABEL, 16f, bold = true) }
                laid.forEachIndexed { side, (label, value) -> (c.margin + side * (half + 32)).let { x -> c.put(label, x, c.y); c.put(value, x + LABEL, c.y) } }
                c.y += laid.maxOf { (a, b) -> maxOf(a.height, b.height) } + 8
            }
            c.y += gap - 8

            fun verdict(passed: Boolean?, grade: String?) = if (passed == true) PageCell(grade ?: w.pass) else PageCell(grade ?: w.fail, true, RED)
            val size = if (scale < 0.7f) 14f else 16f
            val padY = (if (all != null) 3f else 9f) * scale
            if (all != null) c.paragraph(w.term(3), 20f, bold = true, after = 8 * scale)
            c.table(
                listOf(Column(w.subject, 32f), Column(w.outOf, 16f), Column(w.marks, 16f), Column(w.percentage, 20f), Column(w.grade, 16f)),
                r.subjects.map { s -> listOf(PageCell(s.subject), PageCell(plain(s.max)), PageCell(if (s.isAbsent) w.absent else plain(s.obtained!!), s.passed != true), PageCell("${s.percentage}%"), verdict(s.passed, s.grade)) },
                size, 10f, padY, listOf(PageCell(w.total), PageCell(plain(r.totalMax)), PageCell(plain(r.totalObtained)), PageCell("${r.percentage}%"), verdict(r.outcome == Outcome.PASS, r.overallGrade)),
            )
            c.y += gap
            if (all != null) {
                if (!c.fits(140f)) c.newPage()
                c.paragraph(w.allTerms, 20f, bold = true, after = 8 * scale)
                fun sum(of: List<String?>) = plain(of.fold(BigDecimal.ZERO) { a, n -> a + n!!.toBigDecimal() })
                c.table(
                    listOf(Column(w.subject, 21f)) + (1..3).map { Column(w.termShort(it), 11f) } + listOf(Column(w.outOf, 11f), Column(w.marks, 11f), Column(w.percentage, 14f), Column(w.grade, 10f)),
                    all.map { s ->
                        listOf(PageCell(s.subject)) + s.termObtained.mapIndexed { t, o -> PageCell(if (s.termAbsent[t]) w.absent else plain(o!!)) } +
                            listOf(PageCell(plain(s.maxTotal!!)), PageCell(plain(s.obtainedTotal!!), s.passed != true), PageCell("${s.percentage}%"), verdict(s.passed, s.grade))
                    },
                    size - 1, 8f, padY,
                    listOf(PageCell(w.total)) + (0..2).map { t -> PageCell(sum(all.map { it.termObtained[t] })) } +
                        listOf(PageCell(sum(all.map { it.maxTotal })), PageCell(sum(all.map { it.obtainedTotal })), PageCell("${r.cumulativePercentage}%"), verdict(r.cumulativeOutcome == Outcome.PASS, r.cumulativeGrade)),
                )
                c.y += gap
            }

            // The result, the note and the signatures stay together.
            val absent = r.subjects.any { it.isAbsent } || all.orEmpty().any { true in it.termAbsent }
            val note = c.lay(listOfNotNull(w.passNote(p.passMark), bandNote(p.bands).takeIf { !p.urdu }, w.absentNote.takeIf { absent }).joinToString(" "), c.inner, 14f, ink = QUIET)
            val strip = (if (all != null) 62f else 82f) * maxOf(scale, 0.7f)
            if (!c.fits(strip + gap + note.height + 24 + SIGN)) c.newPage()
            val passed = r.finalOutcome == Outcome.PASS
            c.box(c.margin, c.y, c.inner, strip, if (passed) LIGHT_BLUE else LIGHT_RED)
            fun inStrip(text: String, size: Float, align: Layout.Alignment, ink: Int = INK) = c.lay(text, c.inner - 42, size, true, ink, align).let { c.put(it, c.margin + 21, c.y + (strip - it.height) / 2) }
            inStrip(if (passed) w.pass else w.fail, 28f, Layout.Alignment.ALIGN_NORMAL, if (passed) INK else RED)
            inStrip("${r.finalPercentage}%", 28f, if (passed) Layout.Alignment.ALIGN_CENTER else Layout.Alignment.ALIGN_OPPOSITE)
            r.finalGrade?.takeIf { passed }?.let { inStrip(w.gradeLine(it), 20f, Layout.Alignment.ALIGN_OPPOSITE) }
            c.y += strip + gap
            c.put(note, c.margin, c.y)
            val each = (c.inner - 80) / 2
            listOf(w.teacher, w.principal).forEachIndexed { k, who ->
                val x = c.margin + k * (each + 80)
                c.box(x, c.height - c.margin - SIGN, each, 1f, INK)
                c.put(c.lay(who, each, 16f), x, c.height - c.margin - SIGN + 7)
            }
            return c
        }

        /** [students] of one class in roll order, all complete. */
        fun sheet(p: ResultPaper, students: List<StudentResult>) = ResultPages { context ->
            require(students.isNotEmpty() && students.all { it.complete })
            val (regular, heavy) = fonts(context)
            val w = Words(p.urdu)
            val one = students.first()
            val all = one.termNo == 3
            val c = Paper(p.urdu, all || one.subjects.size > 7, 44f, regular, heavy)
            val same = one.subjects.map { it.max }.distinct().size == 1
            c.head(p, w, w.classSheet, w.sheetLine(w.room(one.student.className, one.student.sectionName), w.term(one.termNo), one.sessionName) + if (same) " " + w.everyOutOf(plain(one.subjects.first().max)) else "")
            c.y += 14
            fun verdict(outcome: Outcome?, grade: String?) = (outcome == Outcome.PASS).let { PageCell(if (it) grade ?: w.pass else w.fail, !it) }
            c.table(
                listOf(Column(w.name, 22f)) + one.subjects.map { Column(if (same) it.subject else "${it.subject} (${plain(it.max)})", 9f) } + listOf(Column(w.total, 7f), Column(w.percentage, 11f), Column(w.result, 7f)) +
                    if (all) listOf(Column(w.allTotal, 8f), Column(w.allPercentage, 10f), Column(w.allResult, 8f)) else emptyList(),
                students.map { s ->
                    listOf(PageCell(s.student.rollNo?.let { "$it. \u2068${s.student.name}\u2069" } ?: s.student.name)) + s.subjects.map { PageCell(if (it.isAbsent) w.absent else plain(it.obtained!!), it.passed != true) } +
                        listOf(PageCell(plain(s.totalObtained)), PageCell("${s.percentage}%"), verdict(s.outcome, s.overallGrade)) +
                        if (all) listOf(PageCell(plain(s.cumulative!!.fold(BigDecimal.ZERO) { a, x -> a + x.obtainedTotal!!.toBigDecimal() })), PageCell("${s.cumulativePercentage}%"), verdict(s.cumulativeOutcome, s.cumulativeGrade)) else emptyList()
                },
                13f, if (one.subjects.size > 10) 4f else 6f, 3f,
            )
            val passed = students.count { it.finalOutcome == Outcome.PASS }
            val foot = w.footer(passed, students.size - passed) + if (students.any { s -> s.subjects.any { it.isAbsent } }) " ${w.absentNote}" else ""
            c.put(c.lay(foot, c.inner, 14f, ink = QUIET), c.margin, c.height - c.margin - 18)
            c.also { it.numbers(w) }
        }

        private const val LABEL = 122f
        private const val SIGN = 34f

        /** "A+ 90 and above, A 80 to 89, ..., F below 40." */
        internal fun bandNote(bands: List<GradeBand>): String {
            val sorted = bands.sortedByDescending { it.minPct.toBigDecimal() }
            return sorted.mapIndexed { i, b ->
                when (i) {
                    0 -> "${b.grade} ${plain(b.minPct)} and above"
                    sorted.lastIndex -> "${b.grade} below ${plain(sorted[i - 1].minPct)}"
                    else -> "${b.grade} ${plain(b.minPct)} to ${plain(b.maxPct.replace(Regex("\\.99$"), ".00"))}"
                }
            }.joinToString(", ") + "."
        }
    }
}
