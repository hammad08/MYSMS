package com.school.sms.feature.students

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.TextUtils
import androidx.core.content.res.ResourcesCompat
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import com.google.zxing.qrcode.encoder.Encoder
import java.io.ByteArrayOutputStream
import com.school.sms.core.ui.R as UiR

/** A QR code as dark bars (column, row, length) on a square of [size] with its white margin. Bars and not dots: no hairlines between them on paper. */
internal class QrBars(val size: Int, val dark: List<Triple<Int, Int, Int>>)

private const val QUIET = 4

internal fun qrBars(text: String): QrBars {
    val code = Encoder.encode(text, ErrorCorrectionLevel.M).matrix
    val dark = buildList {
        for (y in 0 until code.height) {
            var x = 0
            while (x < code.width) {
                val from = x
                while (x < code.width && code[x, y].toInt() == 1) x++
                if (x > from) add(Triple(from + QUIET, y + QUIET, x - from)) else x++
            }
        }
    }
    return QrBars(code.width + 2 * QUIET, dark)
}

data class PrintedCard(val name: String, val rollNo: Int?, val admissionNo: String, val token: String)

/** Cards to cut out, 8 on an A4 page: the same page that the server makes (backend/src/cards/card-sheet.ts), in the language of the school. */
class CardSheet(private val school: String, private val urdu: Boolean, private val className: String, private val sectionName: String, private val cards: List<PrintedCard>) {
    /** What stands next to the code, below the name. */
    internal fun facts(card: PrintedCard): List<String> {
        val room = "\u2066${className.replace(CLASS_WORD, "")}-$sectionName\u2069"
        return listOfNotNull(if (urdu) "جماعت $room" else "Class $room", card.rollNo?.let { if (urdu) "رول نمبر $it" else "Roll $it" }, "\u2066${card.admissionNo}\u2069")
    }

    val pages = (cards.size + PER_PAGE - 1) / PER_PAGE

    fun pdf(context: Context): ByteArray {
        val document = PdfDocument()
        for (n in 0 until pages) {
            val page = document.startPage(PdfDocument.PageInfo.Builder(595, 842, n + 1).create())
            page.canvas.scale(PT, PT)
            draw(page.canvas, n, context)
            document.finishPage(page)
        }
        return ByteArrayOutputStream().also { document.writeTo(it); document.close() }.toByteArray()
    }

    /** One page, 794 wide and 1123 high. */
    fun draw(canvas: Canvas, page: Int, context: Context) {
        val font = ResourcesCompat.getFont(context, UiR.font.hanken_grotesk) ?: Typeface.DEFAULT
        val bold = Typeface.create(font, Typeface.BOLD)
        cards.drop(page * PER_PAGE).take(PER_PAGE).forEachIndexed { i, card -> canvas.draw(card, i, font, bold) }
    }

    private fun Canvas.draw(card: PrintedCard, place: Int, font: Typeface, bold: Typeface) {
        // On an Urdu page everything but the code itself is the mirror image.
        val column = if (urdu) 1 - place % 2 else place % 2
        val x = MARGIN + column * (WIDTH + GAP)
        val y = MARGIN + place / 2 * STEP
        rect(x, y, WIDTH, HEIGHT, INK)
        rect(x + 1.5f, y + 1.5f, WIDTH - 3, HEIGHT - 3, Color.WHITE)
        rect(x + 1.5f, y + 1.5f, WIDTH - 3, HEAD - 1.5f, BLUE)
        val title = paint(bold, 15f, Color.WHITE)
        while (title.textSize > 7 && title.measureText(school) > WIDTH - 28) title.textSize -= 0.5f
        text(school, title, x + 14, y, WIDTH - 28, HEAD, 1)

        val codeX = if (urdu) x + WIDTH - 8 - QR else x + 8
        val bars = qrBars(card.token)
        val unit = QR / bars.size
        bars.dark.forEach { (bx, by, w) -> rect(codeX + bx * unit, y + HEAD + 8 + by * unit, w * unit, unit + 0.05f, Color.BLACK) }

        val left = if (urdu) x + 12 else codeX + QR + 6
        val width = WIDTH - QR - 26
        val facts = facts(card)
        val line = if (urdu) 29f else 24f
        val room = HEIGHT - HEAD - 14 - facts.size * line
        // A long name gets smaller letters instead of running over the edge.
        val name = paint(bold, 19f, INK)
        var layout = layout(card.name, name, width, Int.MAX_VALUE)
        while (layout.height > room && name.textSize > 8) { name.textSize -= 1; layout = layout(card.name, name, width, Int.MAX_VALUE) }
        var top = y + HEAD + (HEIGHT - HEAD - layout.height - facts.size * line) / 2
        place(layout, left, top)
        top += layout.height
        facts.forEach { fact ->
            val small = paint(font, 16f, INK)
            while (small.textSize > 7 && small.measureText(fact) > width) small.textSize -= 0.5f
            text(fact, small, left, top, width, line, 1)
            top += line
        }
    }

    private fun paint(face: Typeface, size: Float, ink: Int) = TextPaint(TextPaint.ANTI_ALIAS_FLAG).apply { typeface = face; textSize = size; color = ink }
    private fun Canvas.rect(x: Float, y: Float, w: Float, h: Float, ink: Int) = drawRect(x, y, x + w, y + h, android.graphics.Paint().apply { color = ink })

    private fun layout(text: String, paint: TextPaint, width: Float, lines: Int) = StaticLayout.Builder.obtain(text, 0, text.length, paint, width.toInt()).setMaxLines(lines).setEllipsize(TextUtils.TruncateAt.END)
        .setTextDirection(if (urdu) TextDirectionHeuristics.RTL else TextDirectionHeuristics.LTR).setAlignment(Layout.Alignment.ALIGN_NORMAL).setIncludePad(false).build()

    private fun Canvas.text(text: String, paint: TextPaint, x: Float, y: Float, width: Float, height: Float, lines: Int) = layout(text, paint, width, lines).let { place(it, x, y + (height - it.height) / 2) }

    private fun Canvas.place(layout: StaticLayout, x: Float, y: Float) {
        save()
        translate(x, y)
        layout.draw(this)
        restore()
    }

    private companion object {
        /** The page is laid out at 96 dpi, as on the server; a PDF counts 72. */
        const val PT = 0.75f
        const val PER_PAGE = 8
        const val MARGIN = 44f
        const val GAP = 26f
        const val HEAD = 36f
        const val QR = 156f
        const val WIDTH = (794 - 2 * MARGIN - GAP) / 2
        const val HEIGHT = HEAD + QR + 16
        const val STEP = (1123 - 2 * MARGIN - HEIGHT) / 3
        const val INK = 0xFF17224A.toInt()
        const val BLUE = 0xFF2A3F9D.toInt()
        val CLASS_WORD = Regex("^\\s*(?:class|جماعت|کلاس)\\s+(?=\\d|\\S+\\s*$)", RegexOption.IGNORE_CASE)
    }
}
