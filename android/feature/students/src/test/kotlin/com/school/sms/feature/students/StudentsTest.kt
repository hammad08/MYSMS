package com.school.sms.feature.students

import androidx.compose.ui.text.AnnotatedString
import com.school.sms.core.database.StudentRecord
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.Enrollment
import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.SchoolClass
import com.school.sms.core.network.api.SchoolClassPage
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionPage
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionPage
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentPatch
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.network.api.StudentSummaryPage
import com.school.sms.core.network.api.StudentsApi
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

@OptIn(ExperimentalCoroutinesApi::class)
class StudentsTest {
    private val today = LocalDate.of(2026, 12, 22)
    private val full = StudentForm("Hiba Khan", Gender.F, "12042015", "5a", "Imran Khan", "3520212345671", "Multan", phone = "0300 1234567", language = Language.UR)

    @Test fun `a new student needs everything but the extra details`() {
        assertEquals(emptySet<Field>(), full.problems(true, today))
        assertEquals(Field.entries.toSet() - Field.ROLL - Field.DISCOUNT, StudentForm(language = Language.EN).problems(true, today))
        assertEquals(setOf(Field.ROLL), full.copy(roll = "0").problems(true, today))
        // Of a saved student the CNIC is not known here.
        assertEquals(emptySet<Field>(), full.copy(cnic = "").problems(false, today))
        assertEquals(setOf(Field.CNIC), full.copy(cnic = "352").problems(false, today))
    }

    @Test fun `only real dates that have passed`() {
        assertEquals(LocalDate.of(2016, 2, 29), dateOf("29022016"))
        assertNull(dateOf("29022015"))
        assertNull(dateOf("1204201"))
        assertEquals(setOf(Field.BORN), full.copy(born = "23122026").problems(true, today))
        assertEquals(setOf(Field.BORN), full.copy(born = "12040015").problems(true, today))
    }

    @Test fun `numbers the way people write them`() {
        for (typed in listOf("0300 1234567", "0300-1234567", "3001234567", "+92 300 1234567")) assertEquals("+923001234567", fullPhone(typed))
        assertEquals("+447700900123", fullPhone("+44 7700 900123"))
        for (typed in listOf("", "0300 123456", "0300 12345678", "447700900123", "abc")) assertNull(typed, fullPhone(typed))
        assertEquals("0300 1234567", localPhone("+923001234567"))
        assertEquals("+447700900123", localPhone("+447700900123"))
    }

    @Test fun `permission does not move to another number`() {
        val saved = full.copy(agreed = true)
        val typing = saved.withPhone("0300 123456", saved)
        assertFalse(typing.agreed)
        assertFalse(typing.withPhone("0300 1234568", saved).agreed)
        assertTrue(typing.withPhone("0300 1234567", saved).agreed)
        assertTrue(saved.withPhone("03001234567", saved).agreed) // only written differently
        assertFalse(StudentForm(language = Language.EN).withPhone("0300 1234567", StudentForm(language = Language.EN)).agreed)
    }

    @Test fun `an edit sends only what was changed`() {
        val saved = full.copy(cnic = "", roll = "4", guardian = "Sana", agreed = true)
        assertEquals(StudentPatch(), saved.toPatch(saved))
        assertEquals(StudentPatch(), saved.copy(phone = "+923001234567", name = "Hiba Khan ").toPatch(saved))
        assertEquals(StudentPatch(sectionId = "5b", rollNo = Clearable(null)), saved.copy(sectionId = "5b", roll = "").toPatch(saved))
        assertEquals(StudentPatch(guardianName = Clearable(null), whatsappOptIn = false), saved.copy(guardian = "", agreed = false).toPatch(saved))
        assertEquals(StudentPatch(whatsappNumber = "+923001234568", whatsappOptIn = true), saved.copy(phone = "0300 1234568").toPatch(saved))
    }

    @Test fun `no discount is 0, and it cannot be more than the fee`() {
        assertEquals(null, full.toCreate().feeDiscount) // the server makes it 0
        val paying = full.copy(fee = "3500", discount = "500")
        assertEquals(3000, paying.toPay())
        assertEquals(3500 to 500, paying.toCreate().run { monthlyFee to feeDiscount })
        val today = LocalDate.of(2026, 12, 21)
        assertEquals(emptySet<Field>(), paying.problems(true, today))
        assertEquals(setOf(Field.DISCOUNT), paying.copy(discount = "3501").problems(true, today))
        assertEquals(setOf(Field.DISCOUNT), paying.copy(fee = "").problems(true, today))
        assertEquals(StudentPatch(monthlyFee = Clearable(null), feeDiscount = 0), paying.copy(cnic = "", fee = "", discount = "").toPatch(paying.copy(cnic = "")))
    }

    @Test fun `digits are grouped while typing, and the cursor keeps its place`() {
        fun shown(text: String) = Grouped(5, 7, 1, separator = '-').filter(AnnotatedString(text))
        assertEquals("35202", shown("35202").text.text)
        assertEquals("35202-1234567-1", shown("3520212345671").text.text)
        val t = shown("3520212345671")
        for (i in 0..13) assertEquals(i, t.offsetMapping.transformedToOriginal(t.offsetMapping.originalToTransformed(i)))
        assertEquals(15, t.offsetMapping.originalToTransformed(13))
        for (i in 0..15) assertTrue(t.offsetMapping.transformedToOriginal(i) in 0..13)
    }

    private val api = mockk<StudentsApi>()
    private val store = mockk<StudentsStore> { every { steps } returns flowOf(emptyList()); coEvery { of(any()) } returns emptyList() }
    private fun record(n: Int, room: String = "5a", roll: Int? = n) = StudentRecord(Student(
        "$n", "2026-%04d".format(n), "Child $n", Gender.F, "2015-01-01", Enrollment("e$n", "y", "5", "Class 5", room, "A", roll), "Imran", null, "Multan", null, "+92•••$n", n != 2, false, null, 1, null, null, "", "", null,
    ))
    private fun summary(n: Int, roll: Int? = n) = StudentSummary("$n", "2026-%04d".format(n), "Child $n", null, "Class 5", "A", "5a", roll, n != 2, "+92•••$n")
    private fun model(vararg rooms: String): StudentsViewModel {
        val one = Pagination(1, 200, 1, 1)
        val sessions = mockk<SessionsApi>().also { coEvery { it.listSessions(any(), any()) } returns SessionPage(listOf(Session("y", "2026-27", "2026-04-01", "2027-03-31", true)), one) }
        val classes = mockk<ClassesApi>().also { coEvery { it.listSchoolClasses(any(), any(), "y") } returns SchoolClassPage(listOf(SchoolClass("5", "y", "Class 5", 1)), one) }
        val sections = mockk<SectionsApi>().also { coEvery { it.listSections(any(), any(), any()) } returns SectionPage(rooms.map { r -> Section(r, "5", "Class 5", r, null) } + Section("old", "4", "Class 4", "A", null), one) }
        return StudentsViewModel(api, store, sessions, classes, sections)
    }

    @Test fun `a teacher with one class sees it whole, in roll order, and searches inside it`() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            coEvery { store.inSection("5a") } returns listOf(record(2), record(12), record(1, roll = null))
            val model = model("5a")
            model.refresh()
            advanceUntilIdle()
            assertEquals(listOf("2", "12", "1"), model.state.value.shown.map { it.id })
            assertFalse(model.state.value.more)
            model.search("2")
            assertEquals(listOf("2", "12"), model.state.value.shown.map { it.id }.filter { it != "1" })
            model.search("child 12")
            advanceUntilIdle()
            assertEquals(listOf("12"), model.state.value.shown.map { it.id })
            coVerify(exactly = 2) { store.inSection(any()) } // what the phone has, then what the server says
        } finally {
            Dispatchers.resetMain()
        }
    }

    /** Runs with 5a (12 students), 5b (2) and 5c (1), and 120 in the school. */
    private fun threeClasses(test: suspend kotlinx.coroutines.test.TestScope.(StudentsViewModel) -> Unit) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            coEvery { api.listStudents(1, 1) } returns StudentSummaryPage(listOf(summary(1)), Pagination(1, 1, 120, 120))
            for ((room, ids) in mapOf("5a" to 1..12, "5b" to 21..22, "5c" to 31..31))
                coEvery { store.inSection(room) } returns ids.map { record(it, room) }
            val model = model("5a", "5b", "5c")
            model.refresh()
            advanceUntilIdle()
            test(model)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test fun `all classes come one after the other, the next ones when they are asked for`() = threeClasses { model ->
        val first = model.state.value
        assertNull(first.section)
        assertEquals((1..12).map { "$it" }, first.rows.map { it.id })
        assertTrue(first.more)
        assertEquals(0, first.withoutClass) // not known before the last class is here
        coVerify(exactly = 0) { store.inSection("5b") }
        model.next()
        advanceUntilIdle()
        val all = model.state.value
        assertEquals(listOf("5a", "5b", "5c"), all.rows.map { it.sectionId }.distinct())
        assertFalse(all.more)
        assertEquals(120 to 105, all.total to all.withoutClass)

        model.choose(all.sections[1])
        advanceUntilIdle()
        assertEquals(listOf("21", "22"), model.state.value.shown.map { it.id })
        model.choose(null)
        advanceUntilIdle()
        assertEquals(12, model.state.value.rows.size)
    }

    @Test fun `without a class the server searches, once the typing stops, page by page`() = threeClasses { model ->
        coEvery { api.listStudents(any(), 50, "child") } answers { firstArg<Int>().let { p -> StudentSummaryPage((1..50).map { summary((p - 1) * 50 + it) }, Pagination(p, 50, 120, 3)) } }
        coEvery { api.listStudents(1, 50, "sana") } returns StudentSummaryPage(listOf(summary(7)), Pagination(1, 50, 1, 1))
        model.search("child")
        advanceUntilIdle()
        model.next()
        advanceUntilIdle()
        assertEquals(100, model.state.value.rows.size)
        assertTrue(model.state.value.more)
        for (typed in listOf("s", "sa", "san", "sana")) model.search(typed)
        advanceUntilIdle()
        assertEquals(listOf("7"), model.state.value.rows.map { it.id })
        coVerify(exactly = 0) { api.listStudents(any(), any(), "san") }
        model.search("")
        advanceUntilIdle()
        assertEquals((1..12).map { "$it" }, model.state.value.rows.map { it.id }) // the classes again
    }

    @Test fun `parents who get no messages are asked of the server`() = threeClasses { model ->
        coEvery { api.listStudents(1, 50, null, unreachable = true) } returns StudentSummaryPage(listOf(summary(2)), Pagination(1, 50, 1, 1))
        model.refresh(unreachable = true)
        advanceUntilIdle()
        assertEquals(listOf("2"), model.state.value.shown.map { it.id })
        assertFalse(model.state.value.more)
    }

    @Test fun `without internet the classes on the phone are searched`() = threeClasses { model ->
        coEvery { api.listStudents(any(), any(), any(), unreachable = any()) } throws java.io.IOException()
        coEvery { store.everyone() } returns listOf(record(1), record(21, "5b"), record(2))
        model.search("child 2")
        advanceUntilIdle()
        assertEquals(listOf("2", "21"), model.state.value.shown.map { it.id })
        assertNull(model.state.value.failure)
        model.search("")
        advanceUntilIdle()
        model.refresh(unreachable = true)
        advanceUntilIdle()
        assertEquals(listOf("2"), model.state.value.shown.map { it.id })
    }

    @Test fun `the code on a card can be read back`() {
        val token = "SMS2." + "A".repeat(50) + "." + "b".repeat(86)
        val bars = qrBars(token)
        val picture = com.google.zxing.common.BitMatrix(bars.size * 4)
        bars.dark.forEach { (x, y, w) -> picture.setRegion(x * 4, y * 4, w * 4, 4) }
        val pixels = IntArray(picture.width * picture.height) { if (picture[it % picture.width, it / picture.width]) 0 else 0xFFFFFF }
        val image = com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(com.google.zxing.RGBLuminanceSource(picture.width, picture.height, pixels)))
        assertEquals(token, com.google.zxing.qrcode.QRCodeReader().decode(image).text)
    }

    @Test fun `the printed card is in the language of the school`() {
        val card = PrintedCard("Ayesha", 4, "2026-0001", "t")
        assertEquals(listOf("Class \u20665-A\u2069", "Roll 4", "\u20662026-0001\u2069"), CardSheet("S", false, "Class 5", "A", emptyList()).facts(card))
        assertEquals("جماعت \u2066KG-B\u2069", CardSheet("S", true, "KG", "B", emptyList()).facts(card.copy(rollNo = null)).first())
    }
}
