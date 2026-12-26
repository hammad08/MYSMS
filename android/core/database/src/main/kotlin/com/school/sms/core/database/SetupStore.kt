package com.school.sms.core.database

import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.ApiJson
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.FailureException
import com.school.sms.core.network.Fresh
import com.school.sms.core.network.SavedAnswer
import com.school.sms.core.network.SessionStore
import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.apiCall
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Url
import java.time.Instant
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** The steps as they are: each has its address and its body already. */
interface SetupApi {
    @GET suspend fun read(@Url path: String): JsonObject
    @POST suspend fun post(@Url path: String, @Body body: JsonObject): ResponseBody
    @PATCH suspend fun patch(@Url path: String, @Body body: JsonObject): ResponseBody
    @PUT suspend fun put(@Url path: String, @Body body: JsonObject): ResponseBody
    @DELETE suspend fun delete(@Url path: String)
}

val SetupStep.needsPerson get() = state == ChangeState.DIFFERS || state == ChangeState.REFUSED

/** The fields that somebody else changed too: their value and the one entered here. */
val SetupStep.differences: List<Triple<String, String?, String?>> get() {
    val mine = parse(body)
    if (path == MAX) {
        val theirs = parse(theirs)["data"]?.jsonArray.orEmpty().map { it.jsonObject }
        return mine.getValue("items").jsonArray.map { it.jsonObject }.mapNotNull { m ->
            theirs.find { it.text("class_subject_id") == m.text("class_subject_id") && it.text("term_no") == m.text("term_no") }
                ?.let { Triple("$MAX_OF${it.text("subject_name")}:${it.text("term_no")}", MarkText.of(it.text("max_marks"), false), m.text("max_marks")) }?.takeIf { it.second != it.third }
        }
    }
    return parse(theirs).filterKeys { it in mine }.filter { (f, v) -> v != mine[f] }.map { (f, v) -> Triple(f, v.shown(), mine[f]?.shown()) }
}

/** Lists too, such as the days off: "[0,6]". */
private fun JsonElement.shown() = if (this is JsonPrimitive) contentOrNull else "$this"

/** Removing this takes along what was added to it on this phone, or loses a new teacher. */
val SetupStep.isNew get() = method == SetupStep.POST && itemId != path

private const val MAX = "exams/max-marks"

/** Before the subject and the term in [differences]. */
const val MAX_OF = "max:"

/** A thing as the server writes it, for [SetupStore]. */
inline fun <reified T> T.fields(): JsonObject = ApiJson.encodeToJsonElement(this).jsonObject

/** One thing that an admin does with the setup of the school. [name] says to a person what it is about. */
class SetupChange private constructor(internal val method: String, internal val path: String, val id: String, internal val name: String, val body: JsonObject? = null, val base: JsonObject? = null, internal val extra: JsonObject? = null) {
    companion object {
        /** [extra]: what the server will add by itself, such as the name of the class. */
        fun add(kind: String, name: String, body: JsonObject, extra: JsonObject? = null) = "${UUID.randomUUID()}".let { SetupChange(SetupStep.POST, kind, it, name, JsonObject(body + ("id" to JsonPrimitive(it))), extra = extra) }

        /** [shown] is the thing as the person saw it. */
        fun change(kind: String, id: String, name: String, shown: JsonObject, body: JsonObject) = SetupChange(SetupStep.PATCH, "$kind/$id", id, name, body, JsonObject(shown.filterKeys { it in body }))
        fun remove(kind: String, id: String, name: String) = SetupChange(SetupStep.DELETE, "$kind/$id", id, name)

        /** There is only one of these in the school. */
        fun settings(method: String, path: String, name: String, shown: JsonObject?, body: JsonObject, extra: JsonObject? = null) = SetupChange(method, path, path, name, body, shown?.let { s -> JsonObject(s.filterKeys { it in body || it in extra.orEmpty() }) }, extra)
    }
}

/**
 * What an admin changes in the setup of the school: years, classes, subjects, maximum marks, grades, settings, teachers. Each step is
 * written down here first and sent in the same order. [SetupOverlay] shows it on all screens meanwhile.
 */
@Singleton
class SetupStore @Inject constructor(private val dao: SetupDao, @Fresh private val api: SetupApi, private val session: SessionStore, private val scheduler: UploadScheduler) {
    private val uploading = Mutex()
    /** What the school said to steps of this moment, for the person who waits in front of the screen. */
    private val answers = mutableMapOf<String, ApiFailure>()

    val steps: Flow<List<SetupStep>> = session.forUser(dao::watch)

    /**
     * Keeps [changes] and sends them while the person waits, but not for long. Without an answer they stay here and go later. When the
     * school says no at once, nothing of it stays, and this throws the reason as a call to the server would.
     */
    suspend fun save(vararg changes: SetupChange, at: Instant = Instant.now()) {
        val user = session.userId ?: return
        val rows = changes.map { c ->
            SetupStep(user, "${UUID.randomUUID()}", c.method, c.path, c.id, c.name, c.body?.toString(), c.base?.toString(), c.extra?.toString(), "$at")
        }
        if (rows.isEmpty()) return
        dao.put(rows)
        scheduler.schedule()
        withTimeoutOrNull(PATIENCE_MS) { upload() }
        val mine = rows.map { it.changeId }.toSet()
        val refused = dao.steps(user).filter { it.changeId in mine && it.needsPerson }.ifEmpty { return }
        val why = answers[refused.first().changeId]
        dao.steps(user).filter { it.changeId in mine && it.state != ChangeState.SENT }.forEach { dao.remove(it.changeId) }
        throw FailureException(why ?: ApiFailure.Unexpected)
    }

    /** What the school has stays. Without a new class or teacher, what was done with them later has no meaning either. */
    suspend fun drop(step: SetupStep) {
        if (step.method == SetupStep.POST && step.itemId != step.path) dao.steps(step.userId).filter { it.itemId == step.itemId || it.about(step.itemId) }.forEach { dao.remove(it.changeId) }
        else dao.remove(step.changeId)
    }

    /** "Use mine", after both were shown; or once more after the school said no. */
    suspend fun insist(step: SetupStep) {
        val again = step.copy(changeId = "${UUID.randomUUID()}", state = ChangeState.WAITING, problem = null, theirs = null)
        dao.replace(step.changeId, if (step.state == ChangeState.DIFFERS) again.copy(base = null, body = parse(step.body).withoutBase().toString()) else again)
        scheduler.soon()
    }

    /** Maximum marks have what the person saw before in each number. */
    private fun JsonObject.withoutBase() = JsonObject(mapValues { (f, v) -> if (f == "items") JsonArray(v.jsonArray.map { JsonObject(it.jsonObject - "base") }) else v })

    suspend fun forgetSent() = dao.forgetSent()

    suspend fun resume() {
        val user = session.userId ?: return
        if (dao.steps(user).any { it.state == ChangeState.WAITING }) scheduler.schedule()
    }

    suspend fun upload(): UploadOutcome = uploading.withLock {
        while (true) {
            val user = session.userId ?: return UploadOutcome.SIGNED_OUT
            val step = next(dao.steps(user)) ?: return UploadOutcome.DONE
            val failure = send(step) ?: continue
            return if (failure.isSignedOut) UploadOutcome.SIGNED_OUT else UploadOutcome.OFFLINE
        }
        @Suppress("UNREACHABLE_CODE") UploadOutcome.DONE
    }

    private fun SetupStep.about(id: String) = id in path || body?.contains(id) == true

    /** A step that needs a person holds up what comes later for the same thing, and all that belongs to a new thing, and nothing else. */
    private fun next(steps: List<SetupStep>): SetupStep? {
        val same = mutableSetOf<String>()
        val new = mutableSetOf<String>()
        for (s in steps.filter { it.state != ChangeState.SENT }) {
            if (s.state == ChangeState.WAITING && s.itemId !in same && new.none { s.about(it) }) return s
            same += s.itemId
            if (s.method == SetupStep.POST && s.itemId != s.path) new += s.itemId
        }
        return null
    }

    /** Null when there was an answer, whatever it was. */
    private suspend fun send(s: SetupStep): ApiFailure? {
        val body = JsonObject(parse(s.body) + listOfNotNull(s.base?.let { "base" to parse(it) }))
        val r = apiCall {
            when (s.method) {
                SetupStep.POST -> api.post(s.path, body).close()
                SetupStep.PATCH -> api.patch(s.path, body).close()
                SetupStep.PUT -> api.put(s.path, body).close()
                else -> api.delete(s.path)
            }
        }
        val e = (r as? ApiResult.Failure)?.error
        if (e != null && (e.isSignedOut || e.isPassing)) return e
        val refused = e as ApiFailure.Refused?
        if (refused == null || s.method == SetupStep.DELETE && refused.status == 404) {
            // A password is needed once only.
            dao.sent(s.changeId, System.currentTimeMillis(), s.body?.let { JsonObject(parse(it) - SetupOverlay.PASSWORD).toString() })
            return null
        }
        answers[s.changeId] = refused
        if (refused.fields.any { it.code == "changed" }) {
            val now = apiCall { api.read(if (s.path == PRESET) "grading" else if (s.path == MAX) "$MAX?classId=${parse(s.extra).text("class_id")}" else s.path) }
            if (now is ApiResult.Failure && (now.error.isPassing || now.error.isSignedOut)) return now.error
            dao.problem(s.changeId, ChangeState.DIFFERS, "stale", (now as? ApiResult.Success)?.value?.let { n -> JsonObject(if (s.path == MAX) n else n.filterKeys { it in body }).toString() })
            return null
        }
        dao.problem(s.changeId, ChangeState.REFUSED, when {
            refused.status == 404 || refused.fields.any { it.code == "not_found" } -> "gone"
            refused.status == 403 -> "not_yours"
            refused.code == ErrorCode.LOCKED -> "locked"
            refused.fields.any { it.code == "above_max" } -> "max_below"
            refused.fields.any { it.field == SetupOverlay.PASSWORD } -> "weak_password"
            s.kind == "teachers" && s.method == SetupStep.POST && refused.status == 409 -> "email_taken"
            s.method == SetupStep.DELETE -> "in_use"
            refused.status == 409 -> "name_taken"
            else -> "invalid"
        }, null)
        return null
    }

    private companion object {
        const val PATIENCE_MS = 6_000L
        const val PRESET = "grading/apply-preset"
    }
}

/** The answer for a screen: that of the server, or what is kept of it, with what waits here put into it. */
internal class SetupAnswers(private val setup: SetupDao, private val answers: AnswerDao) {
    fun show(user: String, question: String, answer: SavedAnswer?): String? {
        val steps = setup.now(user).filter { it.state == ChangeState.WAITING || it.state == ChangeState.SENT && (answer == null || answer.at.toEpochMilli() < it.sentAt!!) }
        if (steps.isEmpty() && answer != null) return answer.body
        return SetupOverlay(steps) { answers.read(user, it)?.body }.show(question, answer?.body)
    }
}
