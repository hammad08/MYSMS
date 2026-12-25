package com.school.sms.feature.students

import com.school.sms.core.database.StudentRecord
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.ImportPreview
import com.school.sms.core.network.api.ImportRowError
import com.school.sms.core.network.api.ImportRowPreview
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentCreate
import com.school.sms.core.network.api.StudentPatch
import java.time.DateTimeException
import java.time.LocalDate
import java.util.Locale
import com.school.sms.feature.students.ImportColumn as C

/** What a row says, as far as it is right: [values] by column, texts, numbers, yes or no. The rules are those of the server's `rows.ts`. */
internal class CheckedRow(val raw: RawRow, val section: Section?, val values: Map<C, Any>, val errors: MutableList<ImportRowError>) {
    fun text(c: C) = values[c] as String?
    fun number(c: C) = values[c] as Int?
    val agreed get() = values[C.WHATSAPP_OPT_IN] as Boolean?
    val gender get() = values[C.GENDER] as Gender?
    val language get() = values[C.PREFERRED_LANGUAGE] as Language?

    fun fail(c: C, code: String, message: String, detail: String? = null) {
        if (errors.none { it.column == c.title }) errors += ImportRowError(raw.row, c.title, code, message, detail)
    }
}

/** ۰۱۲ and ٠١٢ -> 012 */
private fun latinDigits(s: String) = s.map { if (it in '\u06F0'..'\u06F9' || it in '\u0660'..'\u0669') '0' + (it.code and 0xF) else it }.joinToString("")

private val RUPEES = Regex("(?:rs\\.?|pkr)? *(\\d{1,9}|\\d{1,3}(?:,\\d{2,3})+)(?:\\.0+)? *(?:/[-=])?", RegexOption.IGNORE_CASE)
private const val MAX_FEE = 9_999_999

/** Whole rupees, also as "Rs. 3,500/-" or 3500.00. Null for anything else, such as 10%. */
private fun rupees(text: String): Int? = RUPEES.matchEntire(latinDigits(text))?.groupValues?.get(1)?.replace(",", "")?.toLongOrNull()?.takeIf { it <= MAX_FEE }?.toInt()

private val YEAR_FIRST = Regex("(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})")
private val DAY_FIRST = Regex("(\\d{1,2})[-/. ](\\d{1,2})[-/. ](\\d{4})")

/** Day first, as written in Pakistan, or year first. Null when it is not a real date. */
private fun dateIn(text: String): LocalDate? {
    val s = latinDigits(text)
    val (y, m, d) = YEAR_FIRST.matchEntire(s)?.groupValues?.drop(1) ?: DAY_FIRST.matchEntire(s)?.groupValues?.drop(1)?.reversed() ?: return null
    return try {
        LocalDate.of(y.toInt(), m.toInt(), d.toInt()).takeIf { it.year > 0 }
    } catch (_: DateTimeException) {
        null
    }
}

/** Every number that can exist in Pakistan, from the lists of libphonenumber that the server uses, without its leading 0. */
private val PAKISTAN = Regex("122\\d{6}|[24-8]\\d{10,11}|9(?:[013-9]\\d{8,10}|2(?:1\\d\\d|2(?:[06-8]\\d|1[01]))\\d{7})|(?:[2-8]\\d{3}|92(?:[0-7]\\d|8[1-9]))\\d{6}|[24-9]\\d{8}|[89]\\d{7}")

/** Numbers of other countries are only looked at by their length here; the server knows them better. */
private fun whatsApp(text: String): String? {
    var s = latinDigits(text).replace(Regex("[ ().-]"), "")
    if (s.startsWith("00")) s = "+${s.drop(2)}"
    if (Regex("92\\d{10}").matches(s)) s = "+$s"
    if (s.startsWith("+") && !s.startsWith("+92")) return s.takeIf { Regex("\\+[1-9]\\d{7,14}").matches(it) }
    return s.removePrefix("+92").removePrefix("0").takeIf { PAKISTAN.matches(it) }?.let { "+92$it" }
}

private val CHOICES: Map<C, Map<String, Any>> = mapOf(
    C.GENDER to mapOf("m" to Gender.M, "male" to Gender.M, "boy" to Gender.M, "f" to Gender.F, "female" to Gender.F, "girl" to Gender.F),
    C.WHATSAPP_OPT_IN to mapOf("yes" to true, "y" to true, "true" to true, "no" to false, "n" to false, "false" to false),
    C.PREFERRED_LANGUAGE to mapOf("english" to Language.EN, "en" to Language.EN, "urdu" to Language.UR, "ur" to Language.UR, "اردو" to Language.UR),
)
private val PROBLEM = mapOf(
    C.GENDER to ("invalid_gender" to "Write M or F"),
    C.DATE_OF_BIRTH to ("invalid_date" to "Write the date with the day first, for example 25/03/2015"),
    C.ROLL_NO to ("invalid_roll_no" to "The roll number must be a whole number, 1 or more"),
    C.FATHER_CNIC to ("invalid_cnic" to "The CNIC must have 13 digits, for example 35202-1234567-1"),
    C.WHATSAPP_NUMBER to ("invalid_number" to "This is not a valid WhatsApp number. Example: 03001234567"),
    C.WHATSAPP_OPT_IN to ("invalid_choice" to "Write Yes or No, or leave it empty"),
    C.PREFERRED_LANGUAGE to ("invalid_choice" to "Write English or Urdu, or leave it empty"),
    C.MONTHLY_FEE to ("invalid_amount" to "Write whole rupees, for example 3500"),
    C.FEE_DISCOUNT to ("invalid_amount" to "Write whole rupees, for example 500, not a percentage"),
)
private val LONGEST = mapOf(C.ADMISSION_NO to 50, C.NAME to 120, C.FATHER_NAME to 120, C.GUARDIAN_NAME to 120, C.ADDRESS to 500)

private fun key(s: String) = clean(s).lowercase(Locale.ROOT)
private val CLASS_WORD = Regex("^(?:class|جماعت|کلاس) +(?=\\d|[^ ]+$)")
private fun classKey(s: String) = key(s).replace(CLASS_WORD, "")
private fun sectionKey(s: String) = key(s).removePrefix("section ")

/** Exactly as written first, so that "5" and "Class 5" can both exist. */
private fun List<Section>.pick(want: String, name: (Section) -> String, loose: (String) -> String) = filter { key(name(it)) == key(want) }.ifEmpty { filter { loose(name(it)) == loose(want) } }

/** Checks one row by itself. Nothing of the CNIC or number is repeated in a message. */
internal fun checkRow(raw: RawRow, rooms: List<Section>, today: LocalDate): CheckedRow {
    val values = mutableMapOf<C, Any>()
    val row = CheckedRow(raw, null, values, mutableListOf())
    for (c in raw.bad) row.fail(c, "cell_error", "Excel shows an error in this cell")
    for (c in C.entries) {
        if (c in raw.bad) continue
        val text = raw.cells[c]
        if (text == null) {
            if (c.required) row.fail(c, "required", "${c.title} is missing")
            continue
        }
        val value: Any? = when (c) {
            C.CLASS, C.SECTION -> continue
            C.GENDER, C.WHATSAPP_OPT_IN, C.PREFERRED_LANGUAGE -> CHOICES.getValue(c)[text.lowercase(Locale.ROOT)]
            C.DATE_OF_BIRTH -> {
                val date = dateIn(text)
                if (date != null && date > today) {
                    row.fail(c, "in_future", "The date of birth is in the future")
                    continue
                }
                date?.toString()
            }
            C.ROLL_NO -> latinDigits(text).takeIf { Regex("\\d{1,9}").matches(it) }?.toInt()?.takeIf { it > 0 }
            C.FATHER_CNIC -> latinDigits(text).filterNot { it in " -" }.takeIf { Regex("\\d{13}").matches(it) }
            C.MONTHLY_FEE, C.FEE_DISCOUNT -> rupees(text)
            C.WHATSAPP_NUMBER -> whatsApp(text)
            else -> if (text.length > LONGEST.getValue(c)) { row.fail(c, "too_long", "${c.title} is too long"); continue } else text
        }
        if (value != null) values[c] = value else PROBLEM.getValue(c).let { (code, message) -> row.fail(c, code, message) }
    }
    return CheckedRow(raw, row.room(rooms), values, row.errors)
}

private fun CheckedRow.room(rooms: List<Section>): Section? {
    val name = raw.cells[C.CLASS]?.takeIf { C.CLASS !in raw.bad } ?: return null
    val inClass = rooms.pick(name, { it.className }, ::classKey)
    val names = inClass.map { it.className }.distinct()
    val shown = repeatable(name)
    when {
        names.isEmpty() -> fail(C.CLASS, "class_not_found", "There is no class ${if (shown != null) "\"$shown\" " else "of this name "}with sections in the current session", shown)
        names.size > 1 -> fail(C.CLASS, "class_unclear", "This can mean ${names.joinToString { "\"$it\"" }}. Write the full name", names.joinToString())
        else -> {
            val part = raw.cells[C.SECTION]?.takeIf { C.SECTION !in raw.bad } ?: return null
            inClass.pick(part, { it.name }, ::sectionKey).singleOrNull()?.let { return it }
            val text = repeatable(part)
            fail(C.SECTION, "section_not_found", "${names.single()} has no ${if (text != null) "section \"$text\"" else "section of this name"}", text)
        }
    }
    return null
}

// -------------------------------------------------------------------- the rows against each other and against the students on this phone

/** A row and the student it is about, null for a new one. */
internal class PlannedRow(val row: CheckedRow, var existing: Student? = null)

/** The whole file, checked on this phone. */
internal class ImportPlan(val rows: List<PlannedRow>) {
    val fresh get() = rows.filter { it.row.errors.isEmpty() && it.existing == null }
    val existing get() = rows.filter { it.row.errors.isEmpty() && it.existing != null }

    fun preview(fileName: String) = ImportPreview(
        "", fileName, rows.size, fresh.size, rows.count { it.row.errors.isNotEmpty() }, existing.size, fresh.count { it.row.text(C.ADMISSION_NO) == null }, rows.flatMap { it.row.errors },
        fresh.take(SAMPLE).map { it.shown() }, existing.map { it.shown() },
    )

    private fun PlannedRow.shown() = ImportRowPreview(
        row.raw.row, existing?.admissionNo ?: row.text(C.ADMISSION_NO), row.text(C.NAME)!!, row.section!!.className, row.section.name, existing == null && row.text(C.ADMISSION_NO) == null, existing?.id,
    )

    private companion object { const val SAMPLE = 10 }
}

/** Of the CNIC of a student in the school the phone knows only the last digit. */
private class Person(val name: String, val born: String, val cnic: Char?)
private fun person(r: CheckedRow): Person? {
    return Person((r.text(C.NAME) ?: return null).let(::key), r.text(C.DATE_OF_BIRTH) ?: return null, (r.text(C.FATHER_CNIC) ?: return null).last())
}
private fun person(s: Student) = Person(key(s.name), s.dateOfBirth, s.fatherCnicMasked?.lastOrNull()?.takeIf { it.isDigit() })

/**
 * The rules of the server's `planner.ts`, with what this phone knows. The server has the last word when the students are uploaded: about
 * numbers of removed students, the whole CNIC, and students that other phones added in the meantime. One rule is stricter here: a roll
 * number is taken even when its holder gets another one in the same file, because students are uploaded one by one.
 */
internal fun planRows(raw: List<RawRow>, rooms: List<Section>, school: List<StudentRecord>, today: LocalDate): ImportPlan {
    val students = school.map { it.student }
    val rows = raw.map { PlannedRow(checkRow(it, rooms, today)) }
    val byNumber = students.filter { it.admissionNo.isNotEmpty() }.associateBy { it.admissionNo }
    val byPerson = students.reversed().associateBy { s -> person(s).run { Triple(name, born, cnic) } }

    for (p in rows) {
        val r = p.row
        val me = person(r)
        val same = me?.let { byPerson[Triple(it.name, it.born, it.cnic)] }
        val holder = r.text(C.ADMISSION_NO)?.let(byNumber::get)
        if (holder == null) {
            if (same != null && r.text(C.ADMISSION_NO) != null) r.fail(C.ADMISSION_NO, "student_exists", "This student is already in the list, with admission number ${same.admissionNo}", same.admissionNo)
            else p.existing = same
            continue
        }
        if (me == null) continue // the row has other errors, which come first
        // One of the three may have been corrected in the file. With less in common it is somebody else, who must not be overwritten.
        val alike = person(holder).let { listOf(it.name == me.name, it.born == me.born, it.cnic == me.cnic).count { same -> same } }
        if (alike < 2) r.fail(C.ADMISSION_NO, "number_taken", "This admission number belongs to another student, ${holder.name}", holder.name)
        else if (same != null && same.id != holder.id) r.fail(C.NAME, "student_exists", "This student is already in the list, with admission number ${same.admissionNo}", same.admissionNo)
        else p.existing = holder
    }

    fun together(by: (PlannedRow) -> Any?) = rows.groupBy { by(it) }.filter { it.key != null && it.value.size > 1 }.values
    fun once(all: List<PlannedRow>) = all.drop(1).forEach { it.row.fail(C.NAME, "twice_in_file", "The same student is also in row ${all[0].row.raw.row}", "${all[0].row.raw.row}") }
    fun others(all: List<PlannedRow>, column: C, message: (String) -> String) = all.forEach { self ->
        val n = all.filter { it !== self }.map { it.row.raw.row }
        val first = n.take(3).joinToString()
        self.row.fail(column, "twice_in_file", message("row $first${if (n.size > 3) " and more" else ""}"), "$first${if (n.size > 3) " …" else ""}")
    }
    together { p -> person(p.row)?.let { listOf(it.name, it.born, p.row.text(C.FATHER_CNIC)) } }.forEach(::once)
    together { it.existing?.id }.forEach(::once)
    together { it.row.text(C.ADMISSION_NO) }.forEach { all -> others(all, C.ADMISSION_NO) { "This admission number is also in $it" } }
    together { p -> p.row.number(C.ROLL_NO)?.let { roll -> p.row.section?.let { it.id to roll } } }.forEach { all -> others(all, C.ROLL_NO) { "This roll number is also in $it, in the same section" } }

    val stopped = students.filter { it.optedOutByStop }.mapNotNull { it.whatsappNumber }.toSet()
    val rolls = students.filter { it.enrollment.rollNo != null }.associateBy { it.enrollment.sectionId to it.enrollment.rollNo }
    for (p in rows) {
        val r = p.row
        val number = r.text(C.WHATSAPP_NUMBER)
        val already = p.existing?.let { it.whatsappOptIn && it.whatsappNumber == number } == true
        if (r.agreed == true && !already && number in stopped) r.fail(C.WHATSAPP_OPT_IN, "opted_out", "This parent replied STOP, and only the parent can allow messages again. Write No")
        val discount = r.number(C.FEE_DISCOUNT) ?: p.existing?.feeDiscount ?: 0
        if (discount > (r.number(C.MONTHLY_FEE) ?: p.existing?.monthlyFee ?: 0) && r.errors.none { it.column == C.MONTHLY_FEE.title }) r.fail(C.FEE_DISCOUNT, "discount_over_fee", "The discount is more than the monthly fee")
        val holder = r.section?.let { rolls[it.id to r.number(C.ROLL_NO)] }
        if (r.errors.isEmpty() && holder != null && holder.id != p.existing?.id) r.fail(C.ROLL_NO, "roll_no_taken", "Another student of this section already has this roll number")
    }
    return ImportPlan(rows)
}

internal fun CheckedRow.toCreate() = StudentCreate(
    admissionNo = text(C.ADMISSION_NO), name = text(C.NAME)!!, gender = gender!!, dateOfBirth = text(C.DATE_OF_BIRTH)!!, sectionId = section!!.id, rollNo = number(C.ROLL_NO), fatherName = text(C.FATHER_NAME)!!,
    fatherCnic = text(C.FATHER_CNIC)!!, guardianName = text(C.GUARDIAN_NAME), whatsappNumber = text(C.WHATSAPP_NUMBER)!!, whatsappOptIn = agreed, preferredLanguage = language, address = text(C.ADDRESS).orEmpty(),
    monthlyFee = number(C.MONTHLY_FEE), feeDiscount = number(C.FEE_DISCOUNT),
)

/** What the row changes on a student of the school. An empty cell never clears anything. The CNIC always goes along, because only the server can tell whether it is another one. */
internal fun CheckedRow.changes(s: Student): StudentPatch {
    fun <T : Any> differs(new: T?, old: T?) = new?.takeIf { it != old }
    val moved = section!!.id != s.enrollment.sectionId
    val phone = differs(text(C.WHATSAPP_NUMBER), s.whatsappNumber)
    return StudentPatch(
        name = differs(text(C.NAME), s.name), gender = differs(gender, s.gender), dateOfBirth = differs(text(C.DATE_OF_BIRTH), s.dateOfBirth), sectionId = section.id.takeIf { moved },
        rollNo = (if (moved) number(C.ROLL_NO) else differs(number(C.ROLL_NO), s.enrollment.rollNo))?.let { Clearable(it) }, fatherName = differs(text(C.FATHER_NAME), s.fatherName),
        fatherCnic = text(C.FATHER_CNIC), guardianName = differs(text(C.GUARDIAN_NAME), s.guardianName)?.let { Clearable(it) }, whatsappNumber = phone,
        // The permission belongs to a number, so with a new number it is always said.
        whatsappOptIn = if (phone != null) agreed else differs(agreed, s.whatsappOptIn), preferredLanguage = differs(language, s.preferredLanguage)?.let { Clearable(it) }, address = differs(text(C.ADDRESS), s.address),
        monthlyFee = differs(number(C.MONTHLY_FEE), s.monthlyFee)?.let { Clearable(it) }, feeDiscount = differs(number(C.FEE_DISCOUNT), s.feeDiscount ?: 0),
    )
}
