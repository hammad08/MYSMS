package com.school.sms.feature.exams

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.MarkText
import com.school.sms.core.database.MarksStore
import com.school.sms.core.database.with
import com.school.sms.core.network.api.ClassesApi
import com.school.sms.core.network.api.CumulativeSubject
import com.school.sms.core.network.api.GradeBand
import com.school.sms.core.network.api.Outcome
import com.school.sms.core.network.api.PublicationStatus
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.ResultsApi
import com.school.sms.core.network.api.SectionResult
import com.school.sms.core.network.api.SectionResultGrading
import com.school.sms.core.network.api.SectionsApi
import com.school.sms.core.network.api.SessionsApi
import com.school.sms.core.network.api.StudentResult
import com.school.sms.core.network.api.StudentSummary
import com.school.sms.core.network.api.SubjectResult
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class ResultsCalcTest {
    private val cases = Json.parseToJsonElement(File("../../../openapi/results-cases.json").readText()).jsonObject
    private val open = PublicationStatus(PublicationStatusStatus.DRAFT, 1, null, null, null)
    private fun child(id: String) = StudentSummary(id, id, id, null, "Class 5", "A", "5a", 1, true, "")
    private fun grading(pass: Int) = SectionResultGrading(pass, Json.decodeFromJsonElement<List<GradeBand>>(cases["bands"]!!.jsonObject["$pass"]!!))

    /** A child for whom nothing was worked out yet. */
    private fun raw(id: String, term: Int, now: List<JsonObject>, all: List<List<JsonObject>>?): StudentResult {
        fun JsonObject.text(key: String) = (this[key] as JsonPrimitive).let { if (it is JsonNull) null else it.content }
        fun JsonObject.absent() = this["absent"]!!.jsonPrimitive.boolean
        return StudentResult(
            child(id), term, "2026-27", open, now.mapIndexed { i, m -> SubjectResult("S$i", m.text("max")!!, m.text("obtained"), m.absent(), null, null, null, null) }, "", "", null, null, null, null,
            all?.let { t -> now.indices.map { i -> CumulativeSubject("S$i", null, null, null, null, null, t.map { it[i].text("max") }, t.map { it[i].text("obtained") }, t.map { it[i].absent() }) } },
            null, null, null, false, emptyList(),
        )
    }

    private fun StudentResult.asCase() = buildJsonObject {
        fun p(s: String?) = JsonPrimitive(s)
        put("subjects", buildJsonArray { subjects.forEach { s -> add(buildJsonObject { put("percentage", p(s.percentage)); put("grade", p(s.grade)); put("passed", JsonPrimitive(s.passed)); put("display", p(s.display)) }) } })
        put("total_max", p(totalMax)); put("total_obtained", p(totalObtained)); put("percentage", p(percentage)); put("outcome", p(outcome?.value)); put("grade", p(overallGrade))
        put("cumulative", cumulative?.let { c ->
            buildJsonObject {
                put("subjects", buildJsonArray { c.forEach { s -> add(buildJsonObject { put("max", p(s.maxTotal)); put("obtained", p(s.obtainedTotal)); put("percentage", p(s.percentage)); put("grade", p(s.grade)); put("passed", JsonPrimitive(s.passed)) }) } })
                put("percentage", p(cumulativePercentage)); put("outcome", p(cumulativeOutcome?.value)); put("grade", p(cumulativeGrade))
            }
        } ?: JsonNull)
    }

    @Test fun `calculates as the server does`() {
        val list = cases["cases"]!!.jsonArray.map(JsonElement::jsonObject)
        assertEquals(99, list.size)
        for (c in list) {
            val terms = c["terms"]!!.jsonArray.map { t -> t.jsonArray.map(JsonElement::jsonObject) }
            val result = raw("ali", if (terms.size == 3) 3 else 1, terms.last(), terms.takeIf { it.size == 3 }).with(grading(c["pass_mark"]!!.jsonPrimitive.int)) { _, _ -> null }
            assertEquals("${c["name"]}", c["expected"], result.asCase())
        }
    }

    private fun mark(max: Int, obtained: String?) = buildJsonObject { put("max", JsonPrimitive("$max")); put("obtained", JsonPrimitive(obtained)); put("absent", JsonPrimitive(false)) }
    private fun change(child: String, value: String, term: Int = 1, state: String = ChangeState.WAITING, subject: String = "S1") = MarkChange("me", "e$child", "m", term, "5a", child, child, 1, subject, "5-A", value, "", "$child$term$subject", "2026-12-25T08:00:00Z", state)
    private fun room(term: Int = 1): SectionResult {
        fun r(id: String, a: String, b: String?) = listOf(mark(100, a), mark(100, b)).let { now -> raw(id, term, now, listOf(now, now, now).takeIf { term == 3 }) }.with(grading(33)) { _, _ -> null }
        return SectionResult("5a", term, open, false, listOf(r("ali", "80", "80"), r("sana", "90", null), r("omar", "50", "50"), r("hira", "10", "90")), grading(33))
    }

    @Test fun `marks of this phone count, and the ranks move`() {
        val r = room().with(listOf(change("sana", "70")))
        assertEquals(listOf("80.00", "80.00", "50.00", "50.00"), r.students.map { it.percentage })
        assertEquals(listOf(1, 1, 3, 3), r.students.map { it.rank })
        assertEquals(Outcome.FAIL, r.students[3].outcome)
        assertEquals(true, r.complete)
        assertEquals(PublicationStatusStatus.COMPLETE, r.publication.status)
        val without = room().with(listOf(change("ali", MarkText.NONE), change("omar", MarkText.ABSENT)))
        assertEquals(listOf("S1"), without.students[0].missingSubjects)
        assertNull(without.students[0].rank)
        assertEquals("25.00" to Outcome.FAIL, without.students[2].run { percentage to outcome })
    }

    @Test fun `an earlier term changes the final result only`() {
        val r = room(3).with(listOf(change("ali", "50", term = 1)))
        assertEquals("80.00", r.students[0].percentage)
        assertEquals("75.00", r.students[0].cumulativePercentage) // 80 80 80 and 50 80 80
        assertEquals(room(1), room(1).with(listOf(change("ali", "50", term = 3))))
    }

    @Test fun `what the school refused or has locked does not count`() {
        val locked = room().copy(publication = open.copy(status = PublicationStatusStatus.PUBLISHED))
        assertEquals(locked, locked.with(listOf(change("ali", "1"))))
        assertEquals(room(), room().with(listOf(change("ali", "1", state = ChangeState.DIFFERS))))
    }

    // One child without internet

    @Before fun start() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun end() = Dispatchers.resetMain()

    private val rows = MutableStateFlow(emptyList<MarkChange>())
    private val api = mockk<ResultsApi> { coEvery { getSectionResults("5a", any()) } answers { room(secondArg()) } }
    private fun one(student: String) = StudentResultViewModel(
        api, mockk<MarksStore> { every { changes } returns rows }, mockk<SessionsApi>(), mockk<ClassesApi>(), mockk<SectionsApi>(), mockk<ResultPrinter>(), SavedStateHandle(mapOf("studentId" to student, "term" to "1")),
    ).also { it.refresh() }

    @Test fun `one child's result includes what waits for the class`() {
        coEvery { api.getStudentResult("ali", any()) } answers { room(secondArg()).students[0].copy(rank = 1) }
        val model = one("ali")
        assertEquals(1, model.state.value.data!![0].rank)
        rows.value = listOf(change("sana", "100"))
        model.refresh()
        assertEquals(2, model.state.value.data!![0].rank)
        assertEquals(0, model.waiting.value) // none of the marks is Ali's
        rows.value += change("ali", "100")
        assertEquals("90.00", model.state.value.data!![0].percentage)
        assertEquals(1, model.waiting.value)
    }

    @Test fun `a class that is not on the phone says so`() {
        coEvery { api.getStudentResult("ali", any()) } answers { room(secondArg()).students[0] }
        coEvery { api.getSectionResults("5a", any()) } throws IOException()
        rows.value = listOf(change("ali", "100"))
        assertEquals("80.00", one("ali").state.value.data!![0].percentage) // better the school's than nothing
    }
}
