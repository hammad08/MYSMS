package com.school.sms.feature.students

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentCreate
import com.school.sms.core.network.api.StudentPatch
import java.time.DateTimeException
import java.time.LocalDate

enum class Field { NAME, GENDER, BORN, SECTION, FATHER, CNIC, ADDRESS, ROLL, PHONE, DISCOUNT }

/** What is typed on the form. [born] and [cnic] are digits only, the date as day, month, year. [fee] and [discount] are whole rupees; no discount is 0. */
data class StudentForm(
    val name: String = "", val gender: Gender? = null, val born: String = "", val sectionId: String? = null, val father: String = "", val cnic: String = "",
    val address: String = "", val admissionNo: String = "", val roll: String = "", val guardian: String = "",
    val phone: String = "", val language: Language, val agreed: Boolean = false,
    val fee: String = "", val discount: String = "",
)

internal fun formOf(s: Student, school: Language) = StudentForm(
    s.name, s.gender, LocalDate.parse(s.dateOfBirth).run { "%02d%02d%04d".format(java.util.Locale.ROOT, dayOfMonth, monthValue, year) }, s.enrollment.sectionId, s.fatherName, "",
    s.address, s.admissionNo, s.enrollment.rollNo?.toString().orEmpty(), s.guardianName.orEmpty(), localPhone(s.whatsappNumber.orEmpty()), s.preferredLanguage ?: school, s.whatsappOptIn,
    s.monthlyFee?.toString().orEmpty(), s.feeDiscount?.takeIf { it > 0 }?.toString().orEmpty(),
)

internal fun dateOf(digits: String): LocalDate? = try {
    if (digits.length == 8) LocalDate.of(digits.substring(4).toInt(), digits.substring(2, 4).toInt(), digits.substring(0, 2).toInt()) else null
} catch (_: DateTimeException) {
    null
}

/** "+923001234567" for "0300 1234567"; other countries need the plus. Null when it cannot be a number. The server checks it again. */
internal fun fullPhone(typed: String): String? {
    val s = typed.filterNot { it in " -()." }
    return when {
        Regex("03\\d{9}").matches(s) -> "+92" + s.drop(1)
        Regex("3\\d{9}").matches(s) -> "+92$s"
        Regex("\\+[1-9]\\d{7,14}").matches(s) -> s
        else -> null
    }
}

/** The way it is written in Pakistan: "0300 1234567". */
internal fun localPhone(full: String): String = if (Regex("\\+923\\d{9}").matches(full)) "0${full.substring(3, 6)} ${full.substring(6)}" else full

/** Another number is another person, who has not agreed yet. The number of [saved] keeps the answer that was saved. */
internal fun StudentForm.withPhone(typed: String, saved: StudentForm): StudentForm {
    val number = fullPhone(typed)
    return copy(phone = typed, agreed = if (number == fullPhone(phone)) agreed else number != null && number == fullPhone(saved.phone) && saved.agreed)
}

/** What the parent pays each month, once a fee is typed and the discount is not more than it. */
internal fun StudentForm.toPay(): Int? = fee.toIntOrNull()?.minus(rupeesOff())?.takeIf { it >= 0 }

private fun StudentForm.rupeesOff() = discount.toIntOrNull() ?: 0

/** What is still wrong, in the order of the page. Of a saved student only the last part of the CNIC is known, so there it may stay empty. */
internal fun StudentForm.problems(new: Boolean, today: LocalDate): Set<Field> = buildSet {
    if (name.isBlank()) add(Field.NAME)
    if (gender == null) add(Field.GENDER)
    if (dateOf(born)?.takeIf { it <= today && it.year > today.year - 100 } == null) add(Field.BORN)
    if (sectionId == null) add(Field.SECTION)
    if (father.isBlank()) add(Field.FATHER)
    if (cnic.length != 13 && (new || cnic.isNotEmpty())) add(Field.CNIC)
    if (address.isBlank()) add(Field.ADDRESS)
    if (rupeesOff() > (fee.toIntOrNull() ?: 0)) add(Field.DISCOUNT)
    if (roll.isNotEmpty() && (roll.toIntOrNull() ?: 0) < 1) add(Field.ROLL)
    if (fullPhone(phone) == null) add(Field.PHONE)
}

internal fun StudentForm.toCreate() = StudentCreate(
    admissionNo = admissionNo.trim().ifEmpty { null }, name = name.trim(), gender = gender!!, dateOfBirth = "${dateOf(born)}", sectionId = sectionId!!, rollNo = roll.toIntOrNull(),
    fatherName = father.trim(), fatherCnic = cnic, guardianName = guardian.trim().ifEmpty { null }, whatsappNumber = fullPhone(phone)!!, whatsappOptIn = agreed,
    preferredLanguage = language, address = address.trim(), monthlyFee = fee.toIntOrNull(), feeDiscount = rupeesOff().takeIf { it > 0 },
)

/** Only what differs from [before], so that two people editing at once do not undo each other's work. */
internal fun StudentForm.toPatch(before: StudentForm): StudentPatch {
    fun <T> changed(of: (StudentForm) -> T): T? = of(this).takeIf { it != of(before) }
    val moved = sectionId != before.sectionId
    return StudentPatch(
        admissionNo = changed { it.admissionNo.trim() }?.ifEmpty { null }, name = changed { it.name.trim() }, gender = changed { it.gender }, dateOfBirth = changed { "${dateOf(it.born)}" },
        sectionId = changed { it.sectionId }, rollNo = if (moved || roll != before.roll) Clearable(roll.toIntOrNull()) else null,
        fatherName = changed { it.father.trim() }, fatherCnic = cnic.ifEmpty { null }, guardianName = changed { it.guardian.trim() }?.let { Clearable(it.ifEmpty { null }) },
        whatsappNumber = changed { fullPhone(it.phone) },
        // The permission belongs to a number, so with a new number it is always said.
        whatsappOptIn = if (fullPhone(phone) != fullPhone(before.phone)) agreed else changed { it.agreed },
        preferredLanguage = changed { it.language }?.let { Clearable(it) }, address = changed { it.address.trim() },
        monthlyFee = if (fee.toIntOrNull() != before.fee.toIntOrNull()) Clearable(fee.toIntOrNull()) else null, feeDiscount = changed { it.rupeesOff() },
    )
}

/** Shows digits in groups while they are typed: 12/04/2015, 35202-1234567-1. */
internal class Grouped(private vararg val sizes: Int, private val separator: Char) : VisualTransformation {
    private val breaks = sizes.dropLast(1).runningReduce(Int::plus)

    override fun filter(text: AnnotatedString): TransformedText {
        val shown = buildString { text.forEachIndexed { i, c -> if (i in breaks) append(separator); append(c) } }
        return TransformedText(AnnotatedString(shown), object : OffsetMapping {
            override fun originalToTransformed(offset: Int) = offset + breaks.count { it < offset }
            override fun transformedToOriginal(offset: Int) = (0..text.length).last { originalToTransformed(it) <= offset }
        })
    }

    override fun equals(other: Any?) = other is Grouped && other.separator == separator && other.sizes.contentEquals(sizes)
    override fun hashCode() = 31 * sizes.contentHashCode() + separator.hashCode()
}
