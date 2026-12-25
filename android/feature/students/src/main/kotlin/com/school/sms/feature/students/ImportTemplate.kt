package com.school.sms.feature.students

import com.school.sms.core.network.api.ImportRowError
import com.school.sms.core.network.api.Section
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

private val NOT_XML = Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\uFFFE\\uFFFF]")
private fun esc(s: String) = s.replace(NOT_XML, "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
private const val NS = "xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\""
private const val XML = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
private const val REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
private const val PACKAGE = "http://schemas.openxmlformats.org/package/2006"
private const val FROZEN = "<sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews>"

/** Cell styles, by their place in styles.xml. Every cell is text, so Excel keeps the zero of 0300... and leaves dates alone. */
private const val TEXT = 1
private const val HEAD = 2
private const val HEAD_REQUIRED = 3

private fun row(r: Int, texts: List<String>, style: (Int) -> Int = { TEXT }) =
    "<row r=\"$r\">${texts.withIndex().joinToString("") { (i, t) -> "<c r=\"${'A' + i}$r\" s=\"${style(i)}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">${esc(t)}</t></is></c>" }}</row>"

private fun sheet(widths: List<Int>, rows: List<String>, after: String = "") =
    "$XML<worksheet $NS>$FROZEN<cols>${widths.withIndex().joinToString("") { (i, w) -> "<col min=\"${i + 1}\" max=\"${i + 1}\" width=\"$w\" style=\"$TEXT\" customWidth=\"1\"/>" }}</cols><sheetData>${rows.joinToString("")}</sheetData>$after</worksheet>"

/** The files inside the sample file, the same as those of the server's `template.ts`: the students, how to fill it in, and the classes of the school. */
internal fun templateParts(sections: List<Section>): Map<String, String> {
    val classes = sections.map { it.className }.distinct()
    val names = sections.map { it.name }.distinct().sorted()
    val lists = buildMap {
        put(ImportColumn.GENDER, "\"M,F\"")
        put(ImportColumn.WHATSAPP_OPT_IN, "\"Yes,No\"")
        put(ImportColumn.PREFERRED_LANGUAGE, "\"English,Urdu\"")
        if (classes.isNotEmpty()) {
            put(ImportColumn.CLASS, "Classes!\$D\$2:\$D\$${classes.size + 1}")
            put(ImportColumn.SECTION, "Classes!\$E\$2:\$E\$${names.size + 1}")
        }
    }
    val columns = ImportColumn.entries
    val choices = columns.filter { it in lists }.map { c ->
        val at = 'A' + c.ordinal
        "<dataValidation type=\"list\" allowBlank=\"1\" showErrorMessage=\"1\" errorTitle=\"${esc(c.title)}\" error=\"Choose one from the list.\" sqref=\"${at}2:$at${MAX_IMPORT_ROWS + 1}\"><formula1>${esc(lists.getValue(c))}</formula1></dataValidation>"
    }
    val students = sheet(
        columns.map { it.width }, listOf(row(1, columns.map { it.title }) { if (columns[it].required) HEAD_REQUIRED else HEAD }),
        "<dataValidations count=\"${choices.size}\">${choices.joinToString("")}</dataValidations>",
    )
    val help = sheet(
        listOf(22, 12, 90),
        listOf(row(1, listOf("Column", "Needed?", "How to fill it")) { HEAD }) + columns.mapIndexed { i, c -> row(i + 2, listOf(c.title, if (c.required) "Yes" else "No", c.help)) } +
            row(columns.size + 3, listOf("", "", "One student in each row of the sheet \"$IMPORT_SHEET\", at most $MAX_IMPORT_ROWS in one file. Keep the first row.")),
    )
    val classRows = List(maxOf(sections.size, names.size)) { i ->
        row(i + 2, listOf(sections.getOrNull(i)?.className, sections.getOrNull(i)?.name, "", classes.getOrNull(i), names.getOrNull(i)).map { it.orEmpty() })
    }
    val rooms = sheet(listOf(20, 14, 4, 20, 14), listOf(row(1, listOf("Class", "Section", "", "All classes", "All sections")) { HEAD }) + classRows)

    fun font(extra: String) = "<font>$extra<sz val=\"11\"/><name val=\"Calibri\"/></font>"
    fun fill(rgb: String) = "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"$rgb\"/></patternFill></fill>"
    fun head(fill: Int) = "<xf numFmtId=\"49\" fontId=\"1\" fillId=\"$fill\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\"/>" // 49 is "Text"
    val styles = "$XML<styleSheet $NS><fonts count=\"2\">${font("")}${font("<b/>")}</fonts>" +
        "<fills count=\"4\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill>${fill("FFE5E7EB")}${fill("FFBFDBFE")}</fills>" +
        "<borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf/></cellStyleXfs><cellXfs count=\"4\"><xf xfId=\"0\"/>" +
        "<xf numFmtId=\"49\" xfId=\"0\" applyNumberFormat=\"1\"/>${head(2)}${head(3)}</cellXfs></styleSheet>"
    val sheets = listOf(IMPORT_SHEET to students, "How to fill" to help, "Classes" to rooms)
    fun each(line: (Int, String) -> String) = sheets.withIndex().joinToString("") { (i, s) -> line(i + 1, s.first) }
    fun type(part: String, kind: String) = "<Override PartName=\"/xl/$part\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.$kind+xml\"/>"
    return linkedMapOf(
        "[Content_Types].xml" to "$XML<Types xmlns=\"$PACKAGE/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>" +
            "${type("workbook.xml", "sheet.main")}${type("styles.xml", "styles")}${each { n, _ -> type("worksheets/sheet$n.xml", "worksheet") }}</Types>",
        "_rels/.rels" to "$XML<Relationships xmlns=\"$PACKAGE/relationships\"><Relationship Id=\"rId1\" Type=\"$REL/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>",
        "xl/workbook.xml" to "$XML<workbook $NS xmlns:r=\"$REL\"><sheets>${each { n, name -> "<sheet name=\"$name\" sheetId=\"$n\" r:id=\"rId$n\"/>" }}</sheets></workbook>",
        "xl/_rels/workbook.xml.rels" to "$XML<Relationships xmlns=\"$PACKAGE/relationships\">${each { n, _ -> "<Relationship Id=\"rId$n\" Type=\"$REL/worksheet\" Target=\"worksheets/sheet$n.xml\"/>" }}" +
            "<Relationship Id=\"rId${sheets.size + 1}\" Type=\"$REL/styles\" Target=\"styles.xml\"/></Relationships>",
        "xl/styles.xml" to styles,
    ) + sheets.withIndex().associate { (i, s) -> "xl/worksheets/sheet${i + 1}.xml" to s.second }
}

internal fun zipOf(parts: Map<String, String>): ByteArray = ByteArrayOutputStream().also { out ->
    ZipOutputStream(out).use { zip -> for ((name, xml) in parts) { zip.putNextEntry(ZipEntry(name)); zip.write(xml.toByteArray()); zip.closeEntry() } }
}.toByteArray()

/** The rows to correct as a list for Excel, as the server writes it. */
internal fun problemsCsv(errors: List<ImportRowError>): ByteArray {
    // Excel would run a cell that starts like this as a formula.
    fun cell(s: String) = (if (s.firstOrNull()?.let { it in "=+-@\t\r" } == true) "'$s" else s).let { if (it.any { c -> c in "\",\r\n" }) "\"${it.replace("\"", "\"\"")}\"" else it }
    val rows = listOf(listOf("Row", "Column", "Problem")) + errors.map { listOf("${it.row}", it.column, it.message) }
    return rows.joinToString("\r\n", "\uFEFF", "\r\n") { r -> r.joinToString(",", transform = ::cell) }.toByteArray()
}
