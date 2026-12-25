package com.school.sms.feature.students

import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.helpers.DefaultHandler
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import java.time.LocalDate
import java.util.Locale
import java.util.zip.ZipInputStream
import javax.xml.parsers.SAXParserFactory
import kotlin.math.floor

/*
 * What backend/src/imports does with an Excel file, for when there is no internet: this file reads it (xlsx-reader.ts, rows.ts),
 * ImportRows.kt checks it and ImportTemplate.kt makes the empty one. Both sides are tested with openapi/import-cases.json: whoever
 * changes one of them has to change the other.
 */

/** The columns of the sample file, in its order. [also] are other headings that schools use, as [headingKey] writes them. */
internal enum class ImportColumn(val key: String, val title: String, val required: Boolean, val width: Int, val also: List<String>, val help: String) {
    ADMISSION_NO("admission_no", "Admission No", false, 16, listOf("admissionnumber", "admno", "admissionid", "grno", "regno", "registrationno"), "Leave empty to get the next number automatically."),
    NAME("name", "Student Name", true, 24, listOf("name", "fullname", "studentfullname", "nameofstudent"), "Full name."),
    GENDER("gender", "Gender", true, 10, listOf("sex", "mf"), "M or F."),
    DATE_OF_BIRTH("date_of_birth", "Date of Birth", true, 15, listOf("dob", "birthdate", "dateofbirthddmmyyyy"), "Day first: 25/03/2015. 2015-03-25 also works."),
    CLASS("class", "Class", true, 12, listOf("classname", "grade"), "A class of the current session, written as in the app."),
    SECTION("section", "Section", true, 10, listOf("sectionname", "sec"), "A section of that class."),
    ROLL_NO("roll_no", "Roll No", false, 9, listOf("rollnumber", "roll"), "A number, used once in each section."),
    FATHER_NAME("father_name", "Father Name", true, 24, listOf("fathersname", "fname", "fatherfullname"), "Full name."),
    FATHER_CNIC("father_cnic", "Father CNIC", true, 18, listOf("fatherscnic", "cnic", "fathercnicno", "cnicno", "fathercnicnumber"), "13 digits, for example 35202-1234567-1. Children with the same number are linked as one family."),
    GUARDIAN_NAME("guardian_name", "Guardian Name", false, 24, listOf("guardian", "guardiansname"), "Only when somebody other than the father is the contact."),
    WHATSAPP_NUMBER("whatsapp_number", "WhatsApp Number", true, 18, listOf("whatsapp", "whatsappno", "parentwhatsapp", "parentwhatsappnumber", "fatherwhatsapp", "mobile", "mobileno", "phone", "phoneno", "contactno"), "The parent's number, for example 03001234567."),
    WHATSAPP_OPT_IN("whatsapp_opt_in", "WhatsApp Permission", false, 20, listOf("permission", "whatsappconsent", "consent", "whatsappoptin", "optin"), "Yes only when the parent has agreed to get messages. Empty means no permission, and then nothing is sent."),
    PREFERRED_LANGUAGE("preferred_language", "Message Language", false, 18, listOf("language", "preferredlanguage"), "English or Urdu. Empty means the language of the school."),
    ADDRESS("address", "Address", false, 32, listOf("homeaddress"), "Home address."),
    MONTHLY_FEE("monthly_fee", "Monthly Fee", false, 14, listOf("fee", "fees", "monthlyfees", "feepermonth", "tuitionfee"), "In whole rupees, before the discount, for example 3500. Only admins see it."),
    FEE_DISCOUNT("fee_discount", "Discount", false, 12, listOf("feediscount", "monthlydiscount", "concession", "feeconcession"), "Rupees off the monthly fee, for example 500, not a percentage. Empty means 0."),
}

/** "Father's CNIC *" -> "fatherscnic" */
private fun headingKey(s: String) = s.lowercase(Locale.ROOT).replace(Regex("[^\\p{L}\\p{N}]"), "")
private val BY_HEADING = ImportColumn.entries.flatMap { c -> (listOf(headingKey(c.title)) + c.also).map { it to c } }.toMap()

/** A file that cannot be used at all. [code] and [columns] are those of the server. */
internal class FileRefused(val code: String, val columns: List<String> = emptyList()) : Exception(code)

/** One row of the file as text, before any check. [bad] are cells that Excel itself shows as an error, such as #N/A. */
internal data class RawRow(val row: Int, val cells: Map<ImportColumn, String>, val bad: List<ImportColumn> = emptyList())

internal const val MAX_IMPORT_ROWS = 3000
internal const val IMPORT_SHEET = "Students"

/** Rows above the table: schools put their name there. */
private const val ABOVE = 10
private const val MAX_UNPACKED = 25 * 1024 * 1024
/** A cell is cut a little after the longest text a student can have; it is then reported as too long. */
private const val MAX_CELL = 600
private const val MAX_TEXT = 5_000_000
private const val MAX_COLUMNS = 200
private const val MAX_FORMAT = 255

private const val SPACE = "\\t\\n\\x0B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000"
private val SPACES = Regex("[$SPACE]+")
private val UNSEEN = Regex("[\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uFEFF]|(?![$SPACE])[\\p{Cc}\\p{Cs}]")

/** With single spaces, and without control characters or the invisible marks that come along from WhatsApp or a web page. */
internal fun clean(s: String) = s.replace(UNSEEN, "").replace(SPACES, " ").trim(' ')

/** A text from the file as a message may repeat it; null when it may be a CNIC or phone number in the wrong column. */
internal fun repeatable(s: String): String? = if (s.count { it.isDigit() } >= 7) null else if (s.length > 60) "${s.take(60)}…" else s

/** 0 -> A, 27 -> AB, as Excel names a column. */
private fun letter(i: Int): String = (if (i > 25) letter(i / 26 - 1) else "") + ('A' + i % 26)

/** The students in the file. Refuses the whole file only when its columns cannot be understood. */
internal fun readRows(data: ByteArray): List<RawRow> {
    val rows = readXlsx(data, IMPORT_SHEET, MAX_IMPORT_ROWS + ABOVE)
    val at = rows.take(ABOVE).indexOfFirst { r -> r.cells.values.mapNotNull { BY_HEADING[headingKey(it.text)] }.toSet().size >= 3 }
    if (at < 0) throw FileRefused("no_headings")

    val columns = mutableMapOf<Int, ImportColumn>()
    val unknown = mutableListOf<String>()
    val twice = mutableListOf<String>()
    for ((i, c) in rows[at].cells) {
        val column = BY_HEADING[headingKey(c.text)]
        if (column == null) unknown += repeatable(clean(c.text)) ?: letter(i) else if (column in columns.values) twice += column.title else columns[i] = column
    }
    val missing = ImportColumn.entries.filter { it.required && it !in columns.values }
    if (missing.isNotEmpty()) throw FileRefused("missing_column", missing.map { it.title })
    if (twice.isNotEmpty()) throw FileRefused("column_twice", twice)
    // Not ignored: a mistyped "WhatsApp Permision" would otherwise lose every parent's answer without a word.
    if (unknown.isNotEmpty()) throw FileRefused("unknown_column", unknown.take(5))

    val out = rows.drop(at + 1).mapNotNull { r ->
        val cells = linkedMapOf<ImportColumn, String>()
        val bad = mutableListOf<ImportColumn>()
        for ((i, c) in r.cells) {
            val column = columns[i] ?: continue
            if (c.error) bad += column else clean(c.text).takeIf { it.isNotEmpty() }?.let { cells[column] = it }
        }
        RawRow(r.number, cells, bad).takeIf { bad.isNotEmpty() || cells.isNotEmpty() }
    }
    if (out.isEmpty()) throw FileRefused("no_rows")
    if (out.size > MAX_IMPORT_ROWS) throw FileRefused("too_many_rows")
    return out
}

// -------------------------------------------------------------------- .xlsx: a zip with XML files

private class Cell(val text: String, val error: Boolean = false)

/** Only cells with something in them. [number] is the row number that Excel shows. */
private class SheetRow(val number: Int, val cells: LinkedHashMap<Int, Cell> = LinkedHashMap())

private fun notExcel() = FileRefused("not_xlsx")
private val WANTED = Regex("xl/(workbook\\.xml|_rels/workbook\\.xml\\.rels|styles\\.xml|sharedstrings\\.xml|worksheets/[^/]+\\.xml)")

private fun readXlsx(data: ByteArray, sheet: String, maxRows: Int): List<SheetRow> = try {
    rowsOf(unpack(data), sheet, maxRows)
} catch (e: FileRefused) {
    throw e
} catch (_: Exception) { // a broken zip or broken XML
    throw notExcel()
}

private fun unpack(data: ByteArray): Map<String, ByteArray> {
    val files = mutableMapOf<String, ByteArray>()
    var total = 0
    val part = ByteArray(64 * 1024)
    ZipInputStream(ByteArrayInputStream(data)).use { zip ->
        while (true) {
            val name = (zip.nextEntry ?: break).name.lowercase(Locale.ROOT)
            if (!WANTED.matches(name)) continue
            val out = ByteArrayOutputStream()
            while (true) {
                val n = zip.read(part)
                if (n < 0) break
                total += n
                if (total > MAX_UNPACKED) throw FileRefused("too_large")
                out.write(part, 0, n)
            }
            files[name] = out.toByteArray()
        }
    }
    return files
}

/** Tags and attributes come without their namespace prefix: some programs write <x:row>. */
private open class Reader : DefaultHandler() {
    open fun open(tag: String, attribute: (String) -> String?) = Unit
    open fun close(tag: String) = Unit
    open fun text(t: String) = Unit

    // Android may give names in localName only.
    private fun name(local: String?, full: String?) = full.orEmpty().ifEmpty { local.orEmpty() }.substringAfter(':')
    override fun startElement(uri: String?, localName: String?, qName: String?, all: Attributes) =
        open(name(localName, qName)) { wanted -> all.getValue(wanted) ?: (0 until all.length).find { name(all.getLocalName(it), all.getQName(it)) == wanted }?.let(all::getValue) }
    override fun endElement(uri: String?, localName: String?, qName: String?) = close(name(localName, qName))
    override fun characters(ch: CharArray, start: Int, length: Int) = text(String(ch, start, length))
    /** Nothing outside the file is ever read. */
    override fun resolveEntity(publicId: String?, systemId: String?) = InputSource(ByteArrayInputStream(ByteArray(0)))
}

private fun parse(xml: ByteArray, reader: Reader) {
    // Excel never writes one, and it can hold entities that grow without end.
    if ("<!DOCTYPE" in String(xml, 0, minOf(xml.size, 4096), Charsets.ISO_8859_1)) throw notExcel()
    SAXParserFactory.newInstance().newSAXParser().parse(ByteArrayInputStream(xml), reader)
}

/** The path of the sheet with this name, else of the first sheet, and whether dates count from 1904 (old Mac files). */
private fun findSheet(files: Map<String, ByteArray>, name: String): Pair<String, Boolean> {
    val sheets = mutableListOf<Pair<String, String>>()
    val targets = mutableMapOf<String, String>()
    var from1904 = false
    parse(files["xl/workbook.xml"] ?: throw notExcel(), object : Reader() {
        override fun open(tag: String, attribute: (String) -> String?) {
            if (tag == "sheet") sheets += attribute("name").orEmpty() to attribute("id").orEmpty()
            if (tag == "workbookPr") from1904 = attribute("date1904") in listOf("1", "true")
        }
    })
    parse(files["xl/_rels/workbook.xml.rels"] ?: throw notExcel(), object : Reader() {
        override fun open(tag: String, attribute: (String) -> String?) { if (tag == "Relationship") targets[attribute("Id").orEmpty()] = attribute("Target").orEmpty() }
    })
    val found = sheets.find { it.first.trim().equals(name, ignoreCase = true) } ?: sheets.firstOrNull()
    val target = targets[found?.second]?.ifEmpty { null } ?: throw notExcel()
    return (if (target.startsWith("/")) target.drop(1) else "xl/$target").lowercase(Locale.ROOT) to from1904
}

private fun StringBuilder.grow(more: String) { if (length < MAX_CELL) append(more, 0, minOf(more.length, MAX_CELL - length)) }

/** Excel writes some characters as _x000D_. */
private val ESCAPED = Regex("_x([0-9A-Fa-f]{4})_")
private fun unescape(s: String) = if ("_x" in s) s.replace(ESCAPED) { "${it.groupValues[1].toInt(16).toChar()}" } else s

private fun sharedStrings(file: ByteArray?): List<String> {
    val out = mutableListOf<String>()
    parse(file ?: return out, object : Reader() {
        val current = StringBuilder()
        var reading = false
        var phonetic = false
        override fun open(tag: String, attribute: (String) -> String?) = when (tag) { "si" -> current.setLength(0); "rPh" -> phonetic = true; "t" -> reading = !phonetic; else -> Unit }
        override fun close(tag: String) { when (tag) { "si" -> out += unescape("$current"); "rPh" -> phonetic = false; "t" -> reading = false } }
        override fun text(t: String) { if (reading) current.grow(t) }
    })
    return out
}

private val NOT_DATE = Regex("\"[^\"]*\"|\\\\.|\\[[^\\]]*\\]|_.|\\*.")
private fun isDateFormat(id: Int, code: String?) = id in 14..17 || id == 22 || id in 27..36 || id in 50..58 || code != null && code.replace(NOT_DATE, "").any { it in "dDyY" }

/** For each cell style, whether it shows a number as a date. */
private fun dateStyles(file: ByteArray?): List<Boolean> {
    val out = mutableListOf<Boolean>()
    val codes = mutableMapOf<Int, String>()
    val known = mutableMapOf<Int, Boolean>()
    parse(file ?: return out, object : Reader() {
        var inCells = false
        override fun open(tag: String, attribute: (String) -> String?) {
            when {
                tag == "numFmt" -> codes[attribute("numFmtId")?.toIntOrNull() ?: return] = attribute("formatCode").orEmpty().take(MAX_FORMAT)
                tag == "cellXfs" -> inCells = true
                tag == "xf" && inCells -> { val id = attribute("numFmtId")?.toIntOrNull() ?: 0; out += known.getOrPut(id) { isDateFormat(id, codes[id]) } }
            }
        }
        override fun close(tag: String) { if (tag == "cellXfs") inCells = false }
    })
    return out
}

private val NUMBER = Regex("[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?")
private fun numberText(n: Double) = BigDecimal("$n").stripTrailingZeros().toPlainString()

private fun dateText(serial: Double, from1904: Boolean): String {
    // Excel counts a 29 February 1900 that never was, so day 60 and later are one ahead of the real calendar.
    val days = floor(serial) + if (from1904) 1462 else if (serial < 60) 1 else 0
    if (days < 0 || days > 2_958_465) return numberText(serial)
    return "${LocalDate.of(1899, 12, 30).plusDays(days.toLong())}"
}

private fun columnOf(ref: String) = ref.takeWhile { it in 'A'..'Z' }.take(4).fold(0) { n, c -> n * 26 + (c - 'A' + 1) } - 1

/** Formulas give the value Excel last worked out. A cell that cannot be read is an error cell, so that it is reported by its row. */
private fun rowsOf(files: Map<String, ByteArray>, name: String, maxRows: Int): List<SheetRow> {
    val (path, from1904) = findSheet(files, name)
    val sheet = files[path] ?: throw notExcel()
    val strings = sharedStrings(files["xl/sharedstrings.xml"])
    val isDate = dateStyles(files["xl/styles.xml"])
    val rows = mutableListOf<SheetRow>()
    parse(sheet, object : Reader() {
        var row = SheetRow(0)
        var column = -1
        var type = "n"
        var style = 0
        val value = StringBuilder()
        var reading = false
        var phonetic = false
        var total = 0

        fun cell(v: String): Cell = when (type) {
            "s" -> v.trim().toIntOrNull()?.let(strings::getOrNull)?.let { Cell(it) } ?: Cell("", error = true)
            "inlineStr", "str" -> Cell(unescape(v))
            "b" -> Cell(if (v == "1" || v == "true") "TRUE" else "FALSE")
            "e" -> Cell(v, error = true)
            "d" -> Cell(v.take(10))
            else -> v.trim().takeIf { NUMBER.matches(it) }?.toDouble()?.takeIf { it.isFinite() }?.let { Cell(if (isDate.getOrNull(style) == true) dateText(it, from1904) else numberText(it)) } ?: Cell(v, error = true)
        }

        override fun open(tag: String, attribute: (String) -> String?) {
            when (tag) {
                "row" -> { row = SheetRow(attribute("r")?.toIntOrNull()?.takeIf { it > 0 } ?: (row.number + 1)); column = -1 }
                "c" -> { column = attribute("r")?.let(::columnOf) ?: (column + 1); type = attribute("t") ?: "n"; style = attribute("s")?.toIntOrNull() ?: 0; value.setLength(0) }
                "rPh" -> phonetic = true
                "v", "t" -> reading = !phonetic
            }
        }

        override fun close(tag: String) {
            when (tag) {
                "v", "t" -> reading = false
                "rPh" -> phonetic = false
                "c" -> if (value.isNotEmpty() && column in 0 until MAX_COLUMNS) {
                    val cell = cell("$value")
                    total += cell.text.length
                    if (total > MAX_TEXT) throw FileRefused("too_large")
                    if (cell.error || cell.text.isNotBlank()) row.cells[column] = cell
                }
                "row" -> if (row.cells.isNotEmpty()) { rows += row; if (rows.size > maxRows) throw FileRefused("too_many_rows") }
            }
        }

        override fun text(t: String) { if (reading) value.grow(t) }
    })
    return rows
}
