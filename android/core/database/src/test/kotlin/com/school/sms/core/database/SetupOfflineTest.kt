package com.school.sms.core.database

import androidx.room.Room
import com.school.sms.core.database.SetupChange.Companion.add
import com.school.sms.core.database.SetupChange.Companion.change
import com.school.sms.core.database.SetupChange.Companion.remove
import com.school.sms.core.database.SetupChange.Companion.settings
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiJson
import com.school.sms.core.network.FailureException
import com.school.sms.core.network.SavedAnswer
import com.school.sms.core.network.SecretStore
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.DiaryEntryPage
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.MarksSheet
import com.school.sms.core.network.api.Me
import com.school.sms.core.network.api.Role
import com.school.sms.core.network.api.StudentSummaryPage
import com.school.sms.core.network.api.TermStatusList
import com.school.sms.core.network.api.TokenPair
import com.school.sms.core.network.api.TokenPairTokenType
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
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
import java.time.Instant

/** Admins' phones and a school that behaves as the server does: one id is saved once, and a field that somebody else changed is not overwritten. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SetupOfflineTest {
    private enum class Net { OFF, ANSWER_LOST, ON }

    private val school = linkedMapOf("classes/5" to """{"id":"5","session_id":"now","name":"Class 5","display_order":5}""", "settings/attendance" to """{"late_cutoff":"08:30","weekly_off":[0]}""").mapValuesTo(linkedMapOf()) { obj(it.value) }
    private val calls = mutableListOf<String>()
    private val phones = mutableListOf<Phone>()

    private fun obj(text: String) = ApiJson.parseToJsonElement(text).jsonObject
    private fun body(name: String, vararg more: Pair<String, String>) = buildJsonObject { put("name", name); more.forEach { (k, v) -> put(k, v) } }
    private fun refusal(status: Int, field: String, code: String) =
        HttpException(Response.error<Any>(status, """{"error":{"code":"${if (status == 404) "not_found" else "conflict"}","message":"No","details":[{"field":"$field","code":"$code","message":"No"}]}}""".toResponseBody()))

    private inner class Phone(val user: String) : SetupApi {
        val db = Room.databaseBuilder(RuntimeEnvironment.getApplication(), SchoolDatabase::class.java, "$user.db").allowMainThreadQueries().build()
        var net = Net.OFF
        private val session = SessionStore(object : SecretStore {
            override fun read(): String? = null
            override fun write(value: String?) = Unit
        }).also { it.signIn(TokenPair("a", "r", TokenPairTokenType.BEARER, 1, Me(user, user, null, Role.ADMIN, "s", "S", Language.EN, emptyList(), emptyList()))) }
        val store = SetupStore(db.setup(), this, session) { }
        private val answers = SetupAnswers(db.setup(), db.answers())

        private fun <T> call(work: () -> T): T {
            if (net == Net.OFF) throw IOException()
            return work().also { if (net == Net.ANSWER_LOST) throw IOException() }
        }
        private fun ok(o: JsonObject) = o.toString().toResponseBody()
        override suspend fun read(path: String) = call { school[path] ?: throw refusal(404, "id", "none") }
        override suspend fun post(path: String, body: JsonObject) = call {
            val id = body.text("id")!!
            if ("$path/$id" !in school) {
                if (school.any { (k, v) -> k.startsWith("$path/") && v["name"] == body["name"] && v["class_id"] == body["class_id"] }) throw refusal(409, "name", "duplicate")
                calls += "add ${body.text("name")}"
                school["$path/$id"] = body
            }
            ok(body)
        }
        override suspend fun patch(path: String, body: JsonObject) = put(path, body)
        override suspend fun put(path: String, body: JsonObject) = call {
            val now = school[path] ?: throw refusal(404, "id", "none")
            val base = body["base"]?.jsonObject
            val new = body - "base"
            new.keys.firstOrNull { base != null && it in base && base[it] != now[it] && new[it] != now[it] }?.let { throw refusal(409, it, "changed") }
            ok(JsonObject(now + new).also { school[path] = it; calls += "change $path" })
        }
        override suspend fun delete(path: String) = call { school.remove(path) ?: throw refusal(404, "id", "none"); calls += "remove"; Unit }

        fun keep(question: String, body: String, at: Long = 1) = db.answers().write(AnswerRow(user, question, body, null, at))
        fun see(question: String) = answers.show(user, question, db.answers().read(user, question)?.let { SavedAnswer(it.body, null, Instant.ofEpochMilli(it.at)) })?.let(::obj)
        fun names(question: String) = see(question)?.getValue("data")?.jsonArray?.map { it.jsonObject.text("name") }
        fun page(vararg paths: String) = """{"data":[${paths.joinToString { school.getValue(it).toString() }}],"pagination":{"page":1,"page_size":200,"total":1,"total_pages":1}}"""
        suspend fun online(net: Net = Net.ON) = store.upload(net)
        private suspend fun SetupStore.upload(n: Net): UploadOutcome { net = n; return upload().also { net = Net.OFF } }
        suspend fun steps() = store.steps.first()
    }

    private fun phone(user: String) = Phone(user).also { phones += it; it.keep(CLASSES, it.page("classes/5")) }
    @After fun close() = phones.forEach { it.db.close() }

    @Test fun `a class made offline is on the screens at once with its section and subjects, and arrives once`() = runBlocking {
        val a = phone("a")
        a.keep("sections?page=1&page_size=200", a.page())
        a.keep("class-subjects?page=1&page_size=200", a.page())
        val made = add("classes", "Class 6", body("Class 6", "session_id" to "now"))
        val room = add("sections", "Class 6 A", body("A", "class_id" to made.id), buildJsonObject { put("class_name", "Class 6") })
        a.store.save(made, room)
        val maths = add("class-subjects", "Maths", buildJsonObject { put("class_id", made.id); put("subject_id", "m") }, buildJsonObject { put("subject_name", "Maths") })
        a.store.save(maths)
        a.store.save(settings(SetupStep.PUT, "exams/max-marks", "Class 6", null, obj("""{"items":[{"class_subject_id":"${maths.id}","term_no":1,"max_marks":"50","base":null}]}"""), buildJsonObject { put("class_id", made.id) }))

        assertEquals(listOf("Class 5", "Class 6"), a.names(CLASSES))
        assertEquals(listOf("A"), a.names("sections?page=1&page_size=200&classId=${made.id}"))
        assertEquals("Class 6", a.see("sections/${room.id}")!!.text("class_name"))
        assertEquals("[]", a.see("sections/${room.id}/students")!!["data"].toString())
        val sheet = a.see("exams/marks?sectionId=${room.id}&term=1")!!["subjects"]!!.jsonArray.single().jsonObject
        assertEquals("Maths" to "50", sheet.text("name") to sheet.text("max_marks"))
        assertEquals("50", a.see("exams/max-marks?classId=${made.id}")!!["data"]!!.jsonArray.single().jsonObject.text("max_marks"))
        assertNull(a.see("sections/unknown"))
        // The answers are what the exams and the diary can read, not only something.
        val terms = ApiJson.decodeFromString<TermStatusList>(a.see("exams/terms?sectionId=${room.id}")!!.toString())
        assertEquals(room.id to listOf(1, 2, 3), terms.sectionId to terms.terms.map { it.termNo })
        assertEquals(0, ApiJson.decodeFromString<MarksSheet>(a.see("exams/marks?sectionId=${room.id}&term=1")!!.toString()).students.size)
        assertTrue(ApiJson.decodeFromString<DiaryEntryPage>(a.see("diary?page=1&page_size=200&sectionId=${room.id}&from=2026-12-01&to=2026-12-31")!!.toString()).data.isEmpty())
        assertTrue(ApiJson.decodeFromString<StudentSummaryPage>(a.see("students?page=1&page_size=200&sectionId=${room.id}")!!.toString()).data.isEmpty())
        assertNull(a.see("diary?page=1&page_size=200&sectionId=unknown"))

        school["exams/max-marks"] = JsonObject(emptyMap())
        assertEquals(UploadOutcome.OFFLINE, a.online(Net.ANSWER_LOST))
        assertEquals(UploadOutcome.DONE, a.online())
        assertEquals(listOf("add Class 6", "add A", "add null", "change exams/max-marks"), calls)
        assertEquals(listOf("Class 5", "Class 6"), a.names(CLASSES)) // the kept list is older than the upload
        a.keep(CLASSES, a.page("classes/5"), at = Long.MAX_VALUE)
        assertEquals(listOf("Class 5"), a.names(CLASSES)) // a younger answer of the school counts
    }

    @Test fun `a class that was only read in the list of its year opens too`() {
        val a = phone("a")
        assertNull(a.see("classes/5"))
        a.keep("sessions?page=1&page_size=200", """{"data":[{"id":"now","name":"2026"}],"pagination":{"page":1,"page_size":200,"total":1,"total_pages":1}}""")
        assertEquals("Class 5", a.see("classes/5")!!.text("name"))
        assertNull(a.see("classes/6"))
    }

    @Test fun `two admins choose other days off, and both are shown`() = runBlocking {
        val (a, b) = phone("a") to phone("b")
        val shown = school.getValue("settings/attendance")
        a.store.save(settings(SetupStep.PUT, "settings/attendance", "", shown, obj("""{"weekly_off":[0,6]}""")))
        b.store.save(settings(SetupStep.PUT, "settings/attendance", "", shown, obj("""{"weekly_off":[5]}""")))
        a.online(); b.online()
        assertEquals(listOf(Triple("weekly_off", "[0,6]", "[5]")), b.steps().single().differences)
    }

    @Test fun `two admins rename the same class, and a person chooses`() = runBlocking {
        val (a, b) = phone("a") to phone("b")
        val shown = school.getValue("classes/5")
        a.store.save(change("classes", "5", "Five", shown, body("Five")))
        b.store.save(change("classes", "5", "Fifth", shown, body("Fifth")))
        a.online(); b.online()
        val asked = b.steps().single()
        assertEquals(ChangeState.DIFFERS, asked.state)
        assertEquals(listOf(Triple("name", "Five", "Fifth")), asked.differences)
        assertEquals("Five", school.getValue("classes/5").text("name"))
        b.store.insist(asked)
        b.online()
        assertEquals("Fifth", school.getValue("classes/5").text("name"))
    }

    @Test fun `two admins change different settings, and both arrive`() = runBlocking {
        val (a, b) = phone("a") to phone("b")
        val shown = school.getValue("settings/attendance")
        a.store.save(settings(SetupStep.PUT, "settings/attendance", "", shown, buildJsonObject { put("late_cutoff", "09:00") }))
        b.store.save(settings(SetupStep.PUT, "settings/attendance", "", shown, obj("""{"weekly_off":[0,6]}""")))
        a.online(); b.online()
        assertEquals("""{"late_cutoff":"09:00","weekly_off":[0,6]}""", school.getValue("settings/attendance").toString())
        assertTrue((a.steps() + b.steps()).all { it.state == ChangeState.SENT })
    }

    @Test fun `a class that the school does not take holds up only what belongs to it, and goes with it`() = runBlocking {
        val a = phone("a")
        val twin = add("classes", "Class 5", body("Class 5"))
        a.store.save(twin, add("sections", "Class 5 A", body("A", "class_id" to twin.id)))
        a.store.save(add("subjects", "Urdu", body("Urdu")))
        a.online()
        assertEquals(listOf("add Urdu"), calls)
        assertEquals(listOf(ChangeState.REFUSED, ChangeState.WAITING, ChangeState.SENT), a.steps().map { it.state })
        assertEquals("name_taken", a.steps().first().problem)
        a.store.drop(a.steps().first())
        assertEquals(listOf("Urdu"), a.steps().map { it.name })
    }

    @Test fun `with internet the person is told at once, and nothing of it stays`() = runBlocking {
        val a = phone("a").also { it.net = Net.ON }
        val twin = add("classes", "Class 5", body("Class 5"))
        val why = runCatching { a.store.save(twin, add("sections", "A", body("A", "class_id" to twin.id))) }.exceptionOrNull() as FailureException
        assertEquals(409, (why.error as ApiFailure.Refused).status)
        assertTrue(a.steps().isEmpty())
        a.store.save(remove("classes", "5", "Class 5"))
        a.store.save(remove("classes", "5", "Class 5")) // gone already is as good
        assertEquals(emptyList<String>(), a.names(CLASSES))
    }

    @Test fun `a password leaves the phone with the teacher`() = runBlocking {
        val a = phone("a")
        a.keep("teachers?page=1&page_size=200", a.page())
        val sara = add("teachers", "Sara", body("Sara", "email" to "s@x.test", "temporary_password" to "secret-word"))
        a.store.save(sara)
        val shown = a.see("teachers/${sara.id}")!!
        assertEquals(JsonPrimitive(true), shown["is_active"])
        assertTrue("temporary_password" !in shown)
        a.online()
        assertEquals("secret-word", school.getValue("teachers/${sara.id}").text("temporary_password"))
        assertTrue("secret-word" !in a.steps().single().toString())
    }

    private companion object { const val CLASSES = "classes?page=1&page_size=200&sessionId=now" }
}
