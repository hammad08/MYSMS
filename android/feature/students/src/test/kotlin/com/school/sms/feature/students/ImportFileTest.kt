package com.school.sms.feature.students

import com.school.sms.core.database.StudentRecord
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.api.Enrollment
import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentPatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import com.school.sms.feature.students.ImportColumn as C

class ImportFileTest {
    private val cases = ImportCases(File("../../../openapi/import-cases.json").readText())
    private val today = LocalDate.of(2026, 12, 25)

    @Test fun `the columns are those of the server`() = cases.columns()
    @Test fun `the sample file is the one of the server, and can be read`() = cases.templates()
    @Test fun `reads files as the server does`() = cases.files()
    @Test fun `checks a row as the server does`() = cases.rows()

    // ---------------------------------------------------------------- against the students on this phone

    private val room = Section("1", "c", "5", "A", null)
    private val ali = Student(
        "ali", "0001", "Ali Raza", Gender.M, "2015-03-25", Enrollment("e", "y", "c", "5", "1", "A", 7), "Raza Khan", null, "Street 1", "+923001234567", "", true, false, null, 1, "*****-*******-1", "f",
        "", "", null, 3000, 500,
    )
    private fun row(n: Int, vararg more: Pair<C, String>) = RawRow(n, mapOf(
        C.NAME to "Sara", C.GENDER to "F", C.DATE_OF_BIRTH to "1/2/2016", C.CLASS to "5", C.SECTION to "A", C.FATHER_NAME to "Omar", C.FATHER_CNIC to "3520276543210", C.WHATSAPP_NUMBER to "03007654321",
    ) + more)
    private val same = arrayOf(C.NAME to "ALI raza", C.GENDER to "M", C.DATE_OF_BIRTH to "25/3/2015", C.FATHER_NAME to "Raza Khan", C.FATHER_CNIC to "35202-1234567-1", C.WHATSAPP_NUMBER to "03001234567")
    private fun plan(vararg rows: RawRow, school: List<Student> = listOf(ali)) = planRows(rows.toList(), listOf(room), school.map { StudentRecord(it) }, today)
    private fun ImportPlan.wrong() = rows.flatMap { it.row.errors }.map { Triple(it.row, it.code, it.detail) }

    @Test fun `knows who is in the school already, and never takes somebody else for them`() {
        plan(row(2, *same), row(3), row(4, *same, C.NAME to "Ali R. Khan", C.ADMISSION_NO to "0001")).let { p ->
            // Rows 2 and 4 are the same student, once by who they are and once by their number.
            assertEquals(listOf(Triple(4, "twice_in_file", "2")), p.wrong())
            assertEquals(listOf("ali"), p.existing.map { it.existing!!.id })
            assertEquals(listOf(3), p.fresh.map { it.row.raw.row })
            val shown = p.preview("x.xlsx")
            assertEquals(listOf(3, 1, 1, 1, 1), listOf(shown.totalRows, shown.readyRows, shown.errorRows, shown.existingRows, shown.generatedAdmissionRows))
            assertEquals("0001", shown.existing.single().admissionNo)
        }
        assertEquals(listOf(Triple(2, "number_taken", "Ali Raza")), plan(row(2, C.ADMISSION_NO to "0001")).wrong())
        assertEquals(listOf(Triple(2, "student_exists", "0001")), plan(row(2, *same, C.ADMISSION_NO to "0009")).wrong())
        // A twin has another name, and another father another CNIC.
        assertEquals(2, plan(row(2, *same, C.NAME to "Umar"), row(3, *same, C.FATHER_CNIC to "3520212345672")).fresh.size)
    }

    @Test fun `numbers in use, fees and permission`() {
        assertEquals(listOf(Triple(2, "roll_no_taken", null)), plan(row(2, C.ROLL_NO to "7")).wrong())
        assertTrue(plan(row(2, *same, C.ROLL_NO to "7")).wrong().isEmpty())
        assertEquals(listOf(Triple(2, "twice_in_file", "3"), Triple(3, "twice_in_file", "2")), plan(row(2, C.ROLL_NO to "8"), row(3, C.NAME to "Zara", C.ROLL_NO to "8")).wrong())
        assertEquals(listOf(Triple(2, "discount_over_fee", null)), plan(row(2, C.FEE_DISCOUNT to "10")).wrong())
        assertEquals(listOf(Triple(2, "discount_over_fee", null)), plan(row(2, *same, C.MONTHLY_FEE to "400")).wrong())
        val stop = ali.copy(whatsappOptIn = false, optedOutByStop = true)
        assertEquals(listOf(Triple(2, "opted_out", null)), plan(row(2, C.WHATSAPP_NUMBER to "03001234567", C.WHATSAPP_OPT_IN to "yes"), school = listOf(stop)).wrong())
    }

    @Test fun `an update changes only what the file says`() {
        fun changes(vararg more: Pair<C, String>) = plan(row(2, *same, *more)).existing.single().row.changes(ali)
        assertEquals(StudentPatch(name = "ALI raza", fatherCnic = "3520212345671"), changes())
        assertEquals(
            StudentPatch(name = "Ali Raza", fatherCnic = "3520212345671", rollNo = Clearable(9), whatsappNumber = "+923331234567", monthlyFee = Clearable(3500)).copy(name = null),
            changes(C.NAME to "Ali Raza", C.ROLL_NO to "9", C.WHATSAPP_NUMBER to "03331234567", C.MONTHLY_FEE to "3500", C.FEE_DISCOUNT to "500", C.ADDRESS to "Street 1"),
        )
    }

    @Test fun `the largest file is read quickly`() {
        val rows = (2..3001).joinToString("") { r -> "<row r=\"$r\">" + listOf("Child $r", "M", "25/03/2015", "5", "A", "Father $r", "35202%08d".format(r), "0300%07d".format(r)).withIndex().joinToString("") { (i, t) -> "<c r=\"${'A' + i}$r\" t=\"inlineStr\"><is><t>$t</t></is></c>" } + "</row>" }
        val heads = C.entries.filter { it.required }.withIndex().joinToString("") { (i, c) -> "<c r=\"${'A' + i}1\" t=\"inlineStr\"><is><t>${c.title}</t></is></c>" }
        val parts = templateParts(emptyList()) + ("xl/worksheets/sheet1.xml" to "<worksheet><sheetData><row r=\"1\">$heads</row>$rows</sheetData></worksheet>")
        val from = System.nanoTime()
        val p = planRows(readRows(zipOf(parts)), listOf(room), List(3000) { StudentRecord(ali.copy(id = "$it", name = "Old $it", enrollment = ali.enrollment.copy(rollNo = null))) }, today)
        assertEquals(3000, p.fresh.size)
        assertTrue(System.nanoTime() - from < 10_000_000_000)
        assertNull(p.wrong().firstOrNull())
    }

    @Test fun `the list of problems opens in Excel and runs nothing`() {
        val p = plan(row(2, C.CLASS to "=cmd\"x"), row(3, C.NAME to "Zara", C.GENDER to "x"))
        val csv = String(problemsCsv(p.preview("x").errors))
        assertEquals("\uFEFFRow,Column,Problem\r\n2,Class,\"There is no class \"\"=cmd\"\"x\"\" with sections in the current session\"\r\n3,Gender,Write M or F\r\n", csv)
    }
}
