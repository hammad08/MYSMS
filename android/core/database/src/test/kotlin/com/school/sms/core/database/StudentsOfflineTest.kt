package com.school.sms.core.database

import android.app.Application
import androidx.room.Room
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiJson
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.Clearable
import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.Enrollment
import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.QRApi
import com.school.sms.core.network.api.QrCard
import com.school.sms.core.network.api.QrRegenerateRequest
import com.school.sms.core.network.api.ReservedCard
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.Section
import com.school.sms.core.network.api.SectionStudent
import com.school.sms.core.network.api.SectionStudents
import com.school.sms.core.network.api.Session
import com.school.sms.core.network.api.SessionPage
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.Student
import com.school.sms.core.network.api.StudentCreate
import com.school.sms.core.network.api.StudentPatch
import com.school.sms.core.network.api.StudentReserve
import com.school.sms.core.network.api.StudentReserveRequest
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

/** One school and the phones of its admins, which go on and off line. The school behaves as backend/src/students does. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class StudentsOfflineTest {
    private enum class Net { ON, OFF, ANSWER_LOST }

    private val rooms = listOf("5a", "5b").associateWith { Section(it, "5", "5", it.takeLast(1).uppercase(), 0) }
    private val students = linkedMapOf<String, Student>()
    private val calls = mutableListOf<String>()
    private var number = 0

    private fun refusal(status: Int, field: String, code: String) =
        HttpException(Response.error<Any>(status, """{"error":{"code":"${if (status == 404) "not_found" else "duplicate"}","message":"No","details":[{"field":"$field","code":"$code","message":"No"}]}}""".toResponseBody()))

    private inner class Phone(val user: String) {
        val db = Room.databaseBuilder(RuntimeEnvironment.getApplication(), SchoolDatabase::class.java, "$user.db").allowMainThreadQueries().build()
        var net = Net.OFF
        val session = SessionStore(object : SecretStore {
            override fun read(): String? = null
            override fun write(value: String?) = Unit
        }).also { it.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, Me(user, user, null, Role.ADMIN, "s", "S", Language.EN, emptyList(), emptyList()))) }

        private suspend fun <T> call(work: () -> T): T {
            if (net == Net.OFF) throw IOException()
            return work().also { if (net == Net.ANSWER_LOST) throw IOException() }
        }

        private fun list(section: String) = SectionStudents(students.values.filter { it.enrollment.sectionId == section }.map { SectionStudent(it, "card ${it.id} ${it.qrVersion}", "card ${it.id} ${it.qrVersion + 1}") })

        /** Keeps the class as the network layer does. */
        private suspend fun read(section: String) = call { list(section).also { db.answers().write(AnswerRow(user, "sections/$section/students", ApiJson.encodeToString(SectionStudents.serializer(), it), null, 1)) } }

        val api = mockk<StudentsApi> {
            coEvery { getSectionStudents(any()) } coAnswers {
                val section = firstArg<String>()
                try { read(section) } catch (e: IOException) { db.answers().read(user, "sections/$section/students")?.let { ApiJson.decodeFromString(SectionStudents.serializer(), it.body) } ?: throw e }
            }
            coEvery { getStudent(any()) } coAnswers { val id = firstArg<String>(); call { students[id] ?: throw refusal(404, "id", "none") } }
            coEvery { getStudentFamily(any()) } coAnswers { throw IOException() }
        }
        val fresh = mockk<StudentsApi> {
            coEvery { getSectionStudents(any()) } coAnswers { read(firstArg()) }
            coEvery { getStudent(any()) } coAnswers { val id = firstArg<String>(); call { students[id] ?: throw refusal(404, "id", "none") } }
            coEvery { reserveForStudents(any()) } coAnswers { val b = firstArg<StudentReserveRequest>(); call { StudentReserve("now", List(b.numbers) { "2026-%04d".format(++number) }, List(b.cards) { i -> "$user-$number-$i".let { ReservedCard(it, "card $it 1") } }) } }
            coEvery { createStudent(any()) } coAnswers {
                val b = firstArg<StudentCreate>()
                call {
                    students[b.id] ?: run {
                        if (students.values.any { it.admissionNo == b.admissionNo }) throw refusal(409, "admission_no", "number_taken")
                        calls += "add ${b.name}"
                        Student(b.id!!, b.admissionNo ?: "2026-%04d".format(++number), b.name, b.gender, b.dateOfBirth, Enrollment(b.id!!, "now", "5", "5", b.sectionId, rooms.getValue(b.sectionId).name, b.rollNo), b.fatherName, null, b.address, b.whatsappNumber, "****", b.whatsappOptIn == true, false, b.preferredLanguage, 1, "x", "family", "", "", null, b.monthlyFee, b.feeDiscount ?: 0).also { students[it.id] = it }
                    }
                }
            }
            coEvery { updateStudent(any(), any()) } coAnswers {
                val id = firstArg<String>(); val p = secondArg<StudentPatch>()
                call {
                    val s = students[id] ?: throw refusal(404, "id", "none")
                    val base = p.base!!
                    if (p.address != null && base.address != s.address && p.address != s.address) throw refusal(409, "address", "changed")
                    if ((p.monthlyFee != null || p.feeDiscount != null) && (base.monthlyFee?.value != s.monthlyFee || base.feeDiscount != s.feeDiscount)) throw refusal(409, "monthly_fee", "changed")
                    calls += "edit ${s.name}"
                    s.copy(
                        name = p.name ?: s.name, address = p.address ?: s.address, monthlyFee = p.monthlyFee.let { if (it == null) s.monthlyFee else it.value }, feeDiscount = p.feeDiscount ?: s.feeDiscount,
                        enrollment = p.sectionId?.let { s.enrollment.copy(sectionId = it, sectionName = rooms.getValue(it).name, rollNo = p.rollNo?.value) } ?: s.enrollment,
                    ).also { students[id] = it }
                }
            }
            coEvery { deleteStudent(any()) } coAnswers { val id = firstArg<String>(); call { students.remove(id) ?: throw refusal(404, "id", "none"); calls += "remove" } }
        }
        val qr = mockk<QRApi> {
            coEvery { regenerateStudentQr(any(), any()) } coAnswers {
                val id = firstArg<String>(); val v = secondArg<QrRegenerateRequest>().version!!
                call {
                    val s = students.getValue(id)
                    if (s.qrVersion != v) { if (s.qrVersion != v - 1) throw refusal(409, "version", "x"); calls += "card"; students[id] = s.copy(qrVersion = v) }
                    QrCard(id, s.name, s.admissionNo, "5", "A", v, "card $id $v", null)
                }
            }
        }
        val sessions = mockk<SessionsApi> { coEvery { listSessions(any(), any()) } returns SessionPage(listOf(Session("now", "2026", "", "", true)), Pagination(1, 200, 1, 1)) }
        val store = StudentsStore(db.students(), db.answers(), api, fresh, qr, sessions, session) { }

        suspend fun online(net: Net = Net.ON, work: suspend () -> UploadOutcome = { store.upload() }) = run { this.net = net; work().also { this.net = Net.OFF } }
        suspend fun read() = online { store.stock(); rooms.keys.forEach { store.inSection(it) }; UploadOutcome.DONE }
        suspend fun add(vararg names: String, number: String? = null) = store.add(names.map { new(it, number) to rooms.getValue("5a") })
        suspend fun find(id: String) = (store.find(id) as ApiResult.Success).value
        suspend fun edit(id: String, patch: StudentPatch, room: String? = null) = store.edit(find(id).student, patch, room?.let(rooms::getValue))
        suspend fun names(section: String = "5a") = store.inSection(section).map { it.student.name }
        suspend fun steps() = store.steps.first()
    }

    private val phones = mutableListOf<Phone>()
    private fun phone(user: String) = Phone(user).also { phones += it }
    private fun new(name: String, number: String? = null) = StudentCreate(null, number, name, Gender.F, "2015-01-02", "5a", null, null, "Imran", "3520212345671", null, "+923001234567", true, Language.UR, "Lahore", 3000, null)

    @After fun close() = phones.forEach { it.db.close(); RuntimeEnvironment.getApplication().deleteDatabase("${it.user}.db") }

    @Test fun `a student added offline has a number and a card at once, and arrives once with them`() = runBlocking {
        val p = phone("nadia"); p.read()
        val id = p.add("Ayesha").single()
        val here = p.find(id)
        assertEquals("2026-0001" to "card $id 1", here.student.admissionNo to here.card)
        assertEquals("*****-*******-1", here.student.fatherCnicMasked)
        assertEquals(listOf("Ayesha"), p.names())
        assertEquals(listOf(id), p.store.of("5a").map { it.id })
        assertEquals("2026-0002", p.store.nextNumber())
        assertEquals(UploadOutcome.OFFLINE, p.online(Net.ANSWER_LOST))
        p.edit(id, StudentPatch(address = "Multan")) // the school may or may not have her by now
        p.online(); p.online()
        assertEquals("Multan", students.getValue(id).address)
        assertEquals("2026-0001", students.getValue(id).admissionNo)
        assertEquals(listOf("add Ayesha", "edit Ayesha"), calls)
        assertTrue(p.steps().isEmpty()) // and with them the CNIC
        assertEquals(listOf("Ayesha"), p.names())
    }

    @Test fun `what is changed before the first upload is part of the new student, and one removed again never leaves the phone`() = runBlocking {
        val p = phone("nadia"); p.read()
        val (a, b) = p.add("Ayesha", "Sana")
        p.edit(a, StudentPatch(name = "Aisha", monthlyFee = Clearable(null)))
        p.store.remove(p.find(b).student)
        p.online()
        assertEquals(listOf("add Aisha"), calls)
        assertNull(students.getValue(a).monthlyFee)
    }

    @Test fun `two admins change different fields of one student, and both arrive`() = runBlocking {
        val p = phone("nadia"); val q = phone("omar"); p.read()
        val id = p.add("Ayesha").single()
        p.online(); p.read(); q.read()
        p.edit(id, StudentPatch(address = "Multan")); q.edit(id, StudentPatch(name = "Aisha"))
        p.edit(id, StudentPatch(monthlyFee = Clearable(2000))) // both of one phone go together
        p.online(); q.online(); q.read()
        assertEquals(listOf("add Ayesha", "edit Ayesha", "edit Ayesha"), calls)
        assertEquals(Triple("Aisha", "Multan", 2000), q.find(id).student.run { Triple(name, address, monthlyFee) })
    }

    @Test fun `two admins change the same field, and a person chooses`() = runBlocking {
        val p = phone("nadia"); val q = phone("omar"); p.read()
        val id = p.add("Ayesha").single()
        p.online(); p.read(); q.read()
        p.edit(id, StudentPatch(address = "Multan")); q.edit(id, StudentPatch(address = "Quetta"))
        p.online(); q.online()
        val step = q.steps().single()
        assertEquals(ChangeState.DIFFERS, step.state)
        assertEquals(listOf(Triple("address", "Multan", "Quetta")), step.differences)
        q.store.insist(step); q.online()
        assertEquals("Quetta", students.getValue(id).address)
        assertTrue(q.steps().isEmpty())
    }

    @Test fun `a number that is taken holds up only that student, and can be corrected`() = runBlocking {
        val p = phone("nadia"); val q = phone("omar"); p.read()
        p.add("Ayesha", number = "77"); val sana = q.add("Sana", number = "77").single(); q.add("Hira", number = "78")
        p.online(); q.online()
        assertEquals("number_taken", q.steps().single().problem)
        assertEquals(listOf("add Ayesha", "add Hira"), calls)
        assertTrue("Sana" in q.names()) // still in the list, with the problem
        q.edit(sana, StudentPatch(admissionNo = "79")); q.online()
        assertEquals("79", students.getValue(sana).admissionNo)
    }

    @Test fun `a lost card is replaced offline, once`() = runBlocking {
        val p = phone("nadia"); p.read()
        val id = p.add("Ayesha").single()
        p.online(); p.read()
        assertTrue(p.store.replaceCard(p.find(id)))
        assertEquals("card $id 2", p.find(id).card)
        assertEquals(false, p.store.replaceCard(p.find(id))) // one ahead is all the server signs
        p.online(Net.ANSWER_LOST); p.online()
        assertEquals(2, students.getValue(id).qrVersion)
        assertEquals(1, calls.count { it == "card" })
    }

    @Test fun `a student moved offline stands in the new class, and a removed one in none`() = runBlocking {
        val p = phone("nadia"); p.read()
        val (a, b) = p.add("Ayesha", "Sana")
        p.online(); p.read()
        p.edit(a, StudentPatch(sectionId = "5b"), "5b"); p.store.remove(p.find(b).student)
        assertEquals(emptyList<String>() to listOf("Ayesha"), p.names() to p.names("5b"))
        assertEquals(listOf("Ayesha"), p.store.everyone().map { it.student.name })
        assertEquals("B", p.find(a).student.enrollment.sectionName)
        assertEquals(404, ((p.store.find(b) as ApiResult.Failure).error as ApiFailure.Refused).status)
        p.online()
        assertEquals("5b", students.values.single().enrollment.sectionId)
        assertEquals(listOf("Ayesha"), p.names("5b"))
    }

    @Test fun `the person is told at once what the school says`() = runBlocking {
        val p = phone("nadia"); p.read()
        assertEquals(Saved.OnPhone, p.store.sendNow(p.add("Ayesha", number = "77").single()))
        p.net = Net.ON
        assertEquals("number_taken", (p.store.sendNow(p.add("Sana", number = "77").single()) as Saved.Refused).step.problem)
        assertEquals(Saved.AtSchool, p.store.sendNow(p.add("Hira").single()))
    }
}
