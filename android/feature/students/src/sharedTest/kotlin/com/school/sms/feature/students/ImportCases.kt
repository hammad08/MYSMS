package com.school.sms.feature.students

import com.school.sms.core.network.api.Gender
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Section
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import java.time.LocalDate
import com.school.sms.feature.students.ImportColumn as C

/**
 * [json] is openapi/import-cases.json, made by the server's tests (backend/src/imports/imports.cases.spec.ts), so that both sides read
 * and check a file alike. This runs on the computer and on a real Android, which has another XML reader and other regular expressions.
 */
internal class ImportCases(json: String) {
    private val cases = Json.parseToJsonElement(json).jsonObject
    private val today = LocalDate.of(2026, 12, 25)

    private fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.contentOrNull
    private fun JsonObject.list(name: String) = getValue(name).jsonArray
    private fun JsonObject.parts() = getValue("parts").jsonObject.mapValues { it.value.jsonPrimitive.content }
    private fun column(key: String) = C.entries.single { it.key == key }
    private fun JsonObject.raw(row: Int) = RawRow(row, getValue("cells").jsonObject.entries.associate { (k, v) -> column(k) to v.jsonPrimitive.content }, (get("bad") as JsonArray?).orEmpty().map { column(it.jsonPrimitive.content) })
    private val rooms = cases.list("sections").map { it.jsonObject }.map { Section(it.text("id")!!, "", it.text("className")!!, it.text("name")!!, null) }

    fun columns() = assertEquals(
        cases.list("columns").map { it.jsonObject }.map { c -> listOf(c.text("field"), c.text("title"), c.text("required"), c.text("width"), c.list("also").map { it.jsonPrimitive.content }, c.text("help")) },
        C.entries.map { listOf(it.key, it.title, "${it.required}", "${it.width}", it.also, it.help) },
    )

    fun templates() {
        for (case in cases.list("templates").map { it.jsonObject }) {
            val made = templateParts(case.list("sections").map { it.jsonObject }.map { Section("", "", it.text("className")!!, it.text("sectionName")!!, null) })
            assertEquals(case.parts(), made)
            assertEquals("no_rows", refusal(zipOf(made))?.code)
        }
    }

    private fun refusal(data: ByteArray) = try { readRows(data); null } catch (e: FileRefused) { e }

    fun files() {
        for (case in cases.list("files").map { it.jsonObject }) {
            val name = case.text("name")
            val expected = case.getValue("expected").jsonObject
            val data = zipOf(case.parts())
            if ("rows" in expected) assertEquals(name, expected.list("rows").map { it.jsonObject }.map { it.raw(it.getValue("row").jsonPrimitive.int) }, readRows(data))
            else refusal(data).let { e ->
                assertEquals(name, expected.text("refused"), e?.code)
                assertEquals(name, expected.list("columns").map { it.jsonPrimitive.content }, e?.columns?.ifEmpty { listOf("file") })
            }
        }
        assertEquals("not_xlsx", refusal("hello".toByteArray())?.code)
        assertEquals("too_large", refusal(zipOf(mapOf("xl/sharedStrings.xml" to " ".repeat(26 * 1024 * 1024))))?.code)
    }

    fun rows() {
        for (case in cases.list("rows").map { it.jsonObject }) {
            val name = "${case["cells"]} ${case["bad"]}"
            val r = checkRow(case.raw(2), rooms, today)
            val expected = case.getValue("expected").jsonObject
            assertEquals(name, expected.list("errors").map { it.jsonObject }.map { listOf(it.text("column"), it.text("code"), it.text("message"), it.text("detail")) },
                r.errors.sortedBy { e -> C.entries.indexOfFirst { it.title == e.column } }.map { listOf(it.column, it.code, it.message, it.detail) })
            assertEquals(name, expected.text("section"), r.section?.id)
            val values = r.values.map { (c, v) -> c.key to when (v) { is Gender -> v.name; is Language -> v.name.lowercase(); else -> "$v" } }.toMap()
            // An empty address is no address here, and "" on the server.
            assertEquals(name, expected.getValue("values").jsonObject.mapValues { (it.value as JsonPrimitive).content }.filterNot { it.key == "address" && it.value.isEmpty() }, values)
        }
    }
}
