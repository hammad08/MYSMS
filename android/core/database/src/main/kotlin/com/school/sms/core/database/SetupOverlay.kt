package com.school.sms.core.database

import com.school.sms.core.network.ApiJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

internal fun parse(text: String?): JsonObject = text?.let { ApiJson.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
internal fun JsonObject.text(field: String): String? = (this[field] as? JsonPrimitive)?.contentOrNull
private fun JsonObject.list(field: String): List<JsonObject> = this[field]?.jsonArray.orEmpty().map { it.jsonObject }
private fun JsonObject.with(field: String, value: JsonElement) = JsonObject(this + (field to value))

/**
 * Puts what an admin changed in the setup of the school on this phone into the answers of the server, so that every screen shows it
 * without knowing about it. [steps] are those that the answer cannot have yet, in their order; [kept] is another answer on this phone.
 */
internal class SetupOverlay(private val steps: List<SetupStep>, private val kept: (String) -> String?) {
    private val removed = steps.filter { it.method == SetupStep.DELETE }.map { it.itemId }.toSet()
    private fun added(kind: String, id: String?) = steps.find { it.method == SetupStep.POST && it.kind == kind && it.itemId == id }

    /** Null when nobody can say: there is no [body] and the question is not only about things made here. */
    fun show(question: String, body: String?): String? {
        val path = question.substringBefore('?')
        val asked = question.substringAfter('?', "").split('&').filter { '=' in it }.associate { it.substringBefore('=') to it.substringAfter('=') }
        val parts = path.split('/')
        return when {
            path in FILTERS -> list(path, asked, body)
            parts.size == 2 && parts[0] in FILTERS -> item(parts[0], parts[1], body)
            parts.size == 3 && parts[0] == "sections" && parts[2] == "students" -> body ?: added("sections", parts[1])?.let { """{"data":[]}""" }
            path == "diary" || path == "students" -> body ?: added("sections", asked["sectionId"])?.let { EMPTY }
            path == "exams/max-marks" -> maxMarks(asked["classId"], body)
            path == "exams/marks" -> marks(asked["sectionId"], asked["term"]?.toIntOrNull(), body)
            path == "exams/terms" -> body ?: added("sections", asked["sectionId"])?.let { """{"section_id":"${it.itemId}","terms":$TERMS}""" }
            else -> body?.let { settings(path, parse(it)).toString() }
        }
    }

    private fun list(kind: String, asked: Map<String, String>, body: String?): String? {
        val filters = FILTERS.getValue(kind).mapNotNull { (param, field) -> asked[param]?.let { field to it } }
        val page = when {
            body != null -> parse(body)
            filters.any { (field, id) -> added(OWNER.getValue(field), id) != null } -> parse(EMPTY)
            // The whole list is on the phone, so a part of it is too.
            filters.isNotEmpty() -> kept(whole(kind))?.let(::parse)?.takeIf { it["pagination"]?.jsonObject?.text("total_pages") in setOf("0", "1") }
                ?.let { p -> p.with("data", JsonArray(p.list("data").filter { r -> filters.all { (field, id) -> r.text(field) == id } })) } ?: return null
            else -> return null
        }
        val rows = LinkedHashMap<String, JsonObject>()
        page.list("data").forEach { rows[it.text("id")!!] = it }
        for (s in steps.filter { it.kind == kind }) when (s.method) {
            SetupStep.POST -> if (s.itemId !in rows && asked["page"].let { it == null || it == "1" }) {
                val made = made(s, first = rows.isEmpty())
                if (made["is_current"] == TRUE) onlyCurrent(rows, null)
                if (filters.all { (field, id) -> made.text(field) == id }) rows[s.itemId] = made
            }
            SetupStep.DELETE -> rows.remove(s.itemId)
            else -> {
                if (parse(s.body)["is_current"] == TRUE) onlyCurrent(rows, s.itemId)
                rows[s.itemId]?.let { rows[s.itemId] = it.changed(s) }
            }
        }
        val left = rows.values.filter { r -> OWNER.keys.none { it in r && r.text(it) in removed } }.map(::renamed)
        return page.with("data", JsonArray(left)).toString()
    }

    private fun onlyCurrent(rows: MutableMap<String, JsonObject>, id: String?) = rows.entries.forEach { if (it.key != id) it.setValue(it.value.with("is_current", JsonPrimitive(false))) }

    private fun item(kind: String, id: String, body: String?): String? {
        val before = body?.let(::parse) ?: listed(kind, whole(kind), id)
            // Classes are only asked for by year.
            ?: if (kind == "classes") kept(whole("sessions"))?.let { parse(it).list("data") }?.firstNotNullOfOrNull { listed(kind, "${whole(kind)}&sessionId=${it.text("id")}", id) } else null
        val own = steps.filter { it.kind == kind && it.itemId == id }
        val now = own.fold(before) { r, s -> when (s.method) { SetupStep.POST -> r ?: made(s, first = false); SetupStep.DELETE -> null; else -> r?.changed(s) } }
        return now?.let { renamed(it).toString() }
    }

    private fun listed(kind: String, question: String, id: String) = kept(question)?.let { parse(it).list("data") }?.find { it.text("id") == id }

    /** What the server makes of a new one. The fields that the phone does not send are in [SetupStep.extra]. */
    private fun made(s: SetupStep, first: Boolean): JsonObject {
        val sent = parse(s.body)
        val defaults = when (s.kind) {
            "sessions" -> buildJsonObject { put("is_current", first) }
            "sections" -> buildJsonObject { put("student_count", JsonNull) }
            "classes", "subjects", "class-subjects" -> buildJsonObject { put("display_order", 0) }
            "teacher-assignments" -> buildJsonObject { put("subject_id", JsonNull); put("subject_name", JsonNull) }
            else -> buildJsonObject {
                put("phone_masked", JsonNull); put("role", "teacher"); put("preferred_language", "en"); put("is_active", true); put("created_at", s.at)
                put("can_send_results", false); put("can_send_diary", false); put("can_send_notices", false)
            }
        }
        return JsonObject(defaults + parse(s.extra) + sent - PASSWORD + ("id" to JsonPrimitive(s.itemId)))
    }

    private fun JsonObject.changed(s: SetupStep) = JsonObject(this + parse(s.body).filterKeys { it in this })

    /** The names of a class and of a subject also stand in what belongs to them. */
    private fun renamed(row: JsonObject): JsonObject = NAMES.fold(row) { r, (id, name, kind) ->
        val now = if (name in r) steps.lastOrNull { it.kind == kind && it.itemId == r.text(id) && it.method == SetupStep.PATCH && "name" in parse(it.body) } else null
        if (now == null) r else r.with(name, parse(now.body).getValue("name"))
    }

    // ---------------------------------------------------------------- settings

    private fun settings(path: String, body: JsonObject): JsonObject = steps.fold(body) { r, s ->
        val sent = parse(s.body) + parse(s.extra)
        when {
            s.path == path || path == "grading" && s.path == "grading/apply-preset" -> JsonObject(r + sent.filterKeys { it in r })
            path == "settings/school" && s.path == "settings/attendance" -> JsonObject(r + sent.filterKeys { it == "late_cutoff" })
            path == "settings/school" && s.path == "settings/admission-numbering" -> JsonObject(r + sent.mapKeys { "admission_${it.key}" }.filterKeys { it in r })
            else -> r
        }
    }

    // ---------------------------------------------------------------- maximum marks and the sheet for marks

    private fun JsonObject.cell() = text("class_subject_id") to text("term_no")

    /** The numbers that were entered here, by subject and term. */
    private val numbers: Map<Pair<String?, String?>, JsonObject> =
        steps.filter { it.path == "exams/max-marks" }.flatMap { s -> parse(s.body).list("items").map { it.with("class_id", parse(s.extra)["class_id"] ?: JsonNull) } }.associateBy { it.cell() }

    private fun maxMarks(classId: String?, body: String?): String? {
        if (body == null && added("classes", classId) == null) return null
        val before = parse(body).let { if ("data" in it) it.list("data") else emptyList() }
        val known = before.map { it.cell() }.toSet()
        val rows = before.map { r -> numbers[r.cell()]?.let { r.with("max_marks", it.getValue("max_marks")) } ?: r } +
            numbers.filter { (cell, n) -> cell !in known && n.text("class_id") == classId }.values.map { n ->
                buildJsonObject { put("class_subject_id", n.getValue("class_subject_id")); put("subject_name", ""); put("term_no", n.getValue("term_no")); put("max_marks", n.getValue("max_marks")) }
            }
        return buildJsonObject { put("data", JsonArray(rows)) }.toString()
    }

    private fun marks(section: String?, term: Int?, body: String?): String? {
        val sheet = when {
            body != null -> parse(body)
            added("sections", section) == null || term == null -> return null
            else -> buildJsonObject {
                put("section_id", section); put("term_no", term); put("locked", false); put("remaining", 0)
                put("pass_mark", kept("grading")?.let { settings("grading", parse(it))["pass_mark"] as? JsonPrimitive }?.intOrNull ?: 33)
                listOf("students", "subjects", "entries").forEach { put(it, JsonArray(emptyList())) }
            }
        }
        val classId = (added("sections", section)?.body ?: kept("sections/$section"))?.let { parse(it).text("class_id") }
        val before = sheet.list("subjects").filter { it.text("class_subject_id") !in removed }
        val new = steps.filter { it.kind == "class-subjects" && it.method == SetupStep.POST && it.itemId !in removed && parse(it.body).text("class_id") == classId && before.none { b -> b.text("class_subject_id") == it.itemId } }
            .map { s -> buildJsonObject { put("class_subject_id", s.itemId); put("name", parse(s.extra)["subject_name"] ?: JsonNull); put("max_marks", JsonNull) } }
        return sheet.with("subjects", JsonArray((before + new).map { r -> numbers[r.text("class_subject_id") to "$term"]?.let { r.with("max_marks", it.getValue("max_marks")) } ?: r })).toString()
    }

    companion object {
        const val PASSWORD = "temporary_password"
        private val TRUE = JsonPrimitive(true)
        private const val EMPTY = """{"data":[],"pagination":{"page":1,"page_size":200,"total":0,"total_pages":1}}"""
        private val TERMS = (1..3).joinToString(",", "[", "]") { """{"term_no":$it,"entered_cells":0,"total_cells":0,"complete":false,"publication":{"status":"draft","version":0,"published_at":null,"published_by":null,"scheme_id":null}}""" }

        /** The lists, and what they can be asked for: the name in the question and the field. */
        private val FILTERS = mapOf(
            "sessions" to emptyMap(), "classes" to mapOf("sessionId" to "session_id"), "sections" to mapOf("classId" to "class_id"), "subjects" to emptyMap(), "class-subjects" to mapOf("classId" to "class_id"),
            "teachers" to emptyMap(), "teacher-assignments" to mapOf("userId" to "user_id", "sectionId" to "section_id"),
        )
        private val OWNER = mapOf("session_id" to "sessions", "class_id" to "classes", "section_id" to "sections", "subject_id" to "subjects", "user_id" to "teachers")
        private val NAMES = listOf(Triple("class_id", "class_name", "classes"), Triple("subject_id", "subject_name", "subjects"), Triple("user_id", "teacher_name", "teachers"))
        private fun whole(kind: String) = "$kind?page=1&page_size=200"
    }
}
