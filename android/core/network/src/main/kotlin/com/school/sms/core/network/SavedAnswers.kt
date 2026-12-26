package com.school.sms.core.network

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.io.IOException
import java.time.Duration
import java.time.Instant
import java.util.concurrent.TimeUnit
import javax.inject.Qualifier

/** What the server last said to one question, kept on the phone. [tag] is the server's own mark of this answer (ETag). */
data class SavedAnswer(val body: String, val tag: String?, val at: Instant)

/** Where answers are kept, for each person apart. Called from network threads. */
interface AnswerStore {
    fun read(user: String, question: String): SavedAnswer?
    fun write(user: String, question: String, answer: SavedAnswer)
    fun delete(user: String, question: String)

    /** What a screen gets to see: [answer] with what was changed on this phone and is not at the school yet. Without an answer, what the phone can say by itself, or null. */
    fun shown(user: String, question: String, answer: SavedAnswer?): String? = answer?.body
}

/** For calls that need the server itself and not what the phone remembers of it: uploads, and what is read to upload. */
@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class Fresh

/** The time of the last answer of the server, kept over restarts. */
interface LastAnswer {
    fun read(): Instant?
    fun write(at: Instant)
}

/** Whether the server can be reached, judged only by what became of real calls. */
class Connection(private val last: LastAnswer, val now: () -> Instant = Instant::now) {
    private val _showing = MutableStateFlow<Instant?>(null)

    /** Not null while screens show what was saved on the phone: when that was. */
    val showing: StateFlow<Instant?> = _showing.asStateFlow()

    private val _lastAnswer = MutableStateFlow(last.read())
    val lastAnswer: StateFlow<Instant?> = _lastAnswer.asStateFlow()

    @Volatile private var failedAt: Instant? = null

    /** A moment ago there was no answer, so what is saved is shown at once instead of waiting again. */
    internal val justFailed get() = failedAt?.let { Duration.between(it, now()).abs() < PAUSE } == true

    internal fun answered() {
        failedAt = null
        _showing.value = null
        val at = now()
        // Written down once a minute at most: a screen may ask many questions at once.
        if (_lastAnswer.value?.let { Duration.between(it, at).abs() < Duration.ofMinutes(1) } == true) return
        _lastAnswer.value = at
        last.write(at)
    }

    internal fun failed() { failedAt = now() }

    internal fun shown(savedAt: Instant) { _showing.value = minOf(_showing.value ?: savedAt, savedAt) }

    /** Ask the server again at once: the person tapped "Try again". */
    fun tryAgain() { failedAt = null }

    private companion object { val PAUSE: Duration = Duration.ofSeconds(10) }
}

/**
 * Keeps the answers that screens need and gives them back when the server cannot be reached. Without [fallback] it only keeps them.
 * A question asked again carries the mark of the answer that is on the phone, so an unchanged one costs next to nothing.
 */
internal class SavedAnswersInterceptor(private val answers: AnswerStore, private val tokens: TokenStore, private val connection: Connection, private val fallback: Boolean) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val user = tokens.read()?.user
        val question = question(request)
        if (request.tag(OnlySaved::class.java) != null) return (if (question == null || user == null || !fallback) null else own(request, user, question, answers.read(user, question))) ?: throw NotOnPhone()
        if (question == null || user == null) return chain.proceed(request).also { if (it.code < 500 && it.body?.contentType()?.subtype != "html") connection.answered() }
        val saved = answers.read(user, question)
        val asked = if (saved?.tag == null) request else request.newBuilder().header("If-None-Match", saved.tag).build()
        if (!fallback) return keep(user, question, saved, asked, request, chain.proceed(asked))
        if (saved == null) return first(chain, request, user, question)
        if (connection.justFailed) return fromPhone(request, user, question, saved)
        val hurried = chain.withConnectTimeout(PATIENCE_S, TimeUnit.SECONDS).withReadTimeout(PATIENCE_S, TimeUnit.SECONDS)
        val response = try {
            hurried.proceed(asked)
        } catch (e: IOException) {
            if (chain.call().isCanceled()) throw e
            connection.failed()
            return fromPhone(request, user, question, saved)
        }
        if (response.code >= 500 || response.code == 429) {
            response.close()
            return fromPhone(request, user, question, saved)
        }
        return try {
            withOwn(keep(user, question, saved, asked, request, response), user, question)
        } catch (e: IOException) { // the connection broke in the middle of the answer
            if (chain.call().isCanceled()) throw e
            connection.failed()
            fromPhone(request, user, question, saved)
        }
    }

    /** The phone has no answer to this yet, but the question may be about something that was made on it. */
    private fun first(chain: Interceptor.Chain, request: Request, user: String, question: String): Response {
        val own = own(request, user, question, null)
        if (own != null && connection.justFailed) return own
        val response = try {
            chain.proceed(request)
        } catch (e: IOException) {
            if (own == null || chain.call().isCanceled()) throw e
            connection.failed()
            return own
        }
        if (own != null && (response.code >= 500 || response.code == 429 || response.code == 404)) return own.also { response.close() }
        return withOwn(keep(user, question, null, request, request, response), user, question)
    }

    /** Puts what was changed on this phone and is not at the school yet into an answer that has just been kept. */
    private fun withOwn(response: Response, user: String, question: String): Response {
        if (response.code != 200) return response
        val kept = answers.read(user, question) ?: return response
        val shown = answers.shown(user, question, kept) ?: return response
        return if (shown == kept.body) response else response.newBuilder().body(shown.toResponseBody(JSON)).build()
    }

    private fun own(request: Request, user: String, question: String, saved: SavedAnswer?): Response? = answers.shown(user, question, saved)?.let { answer(request, it) }

    private fun keep(user: String, question: String, saved: SavedAnswer?, asked: Request, request: Request, response: Response): Response {
        // Signed out, or somebody else signed in, while the server was answering: this must not stay.
        val mine = tokens.read()?.user == user
        if (response.code < 500 && response.code != 200) connection.answered()
        return when {
            response.code == 304 && saved != null && asked !== request -> {
                response.close()
                if (mine) answers.write(user, question, saved.copy(at = connection.now()))
                answer(request, saved.body)
            }
            response.code == 403 || response.code == 404 -> response.also { answers.delete(user, question) }
            response.code == 200 -> {
                val body = response.body ?: return response
                val type = body.contentType()
                if (type?.subtype != "json") { // a page of the Wi-Fi that asks to sign in, not the school's server
                    response.close()
                    throw IOException("Not an answer of the server")
                }
                val text = body.string()
                connection.answered()
                if (mine && text.length <= MOST) answers.write(user, question, SavedAnswer(text, response.header("ETag"), connection.now()))
                response.newBuilder().body(text.toResponseBody(type)).build()
            }
            else -> response
        }
    }

    private fun fromPhone(request: Request, user: String, question: String, saved: SavedAnswer): Response {
        connection.shown(saved.at)
        return own(request, user, question, saved) ?: answer(request, saved.body)
    }

    private fun answer(request: Request, body: String) =
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("OK").body(body.toResponseBody(JSON)).build()

    companion object {
        private val JSON = "application/json; charset=utf-8".toMediaType()

        /** Somebody stands in front of the screen; the server may need a minute to wake up. */
        private const val PATIENCE_S = 4

        /** One row of the phone's database cannot be read back beyond this. */
        private const val MOST = 900_000

        /**
         * The lists that a teacher or an admin works with, and the records of whole classes: the server puts in them only what this person
         * may see, and never a whole CNIC. Never a file, or anything about messages: those are not for keeping.
         */
        private val KEPT = Regex(
            "(home|sessions|classes|classes/[^/]+|grading|grading/presets|teachers|teachers/[^/]+|teacher-assignments|settings/admission-numbering|sections|sections/[^/]+|sections/[^/]+/students|settings/school|subjects|class-subjects|settings/attendance|exams/terms|exams/max-marks|exams/marks|" +
                "results/section/[^/]+|results/student/[^/]+|attendance/status|attendance/daily|attendance/monthly|attendance/student/[^/.]+|diary|notices|notices/[0-9a-f-]{36}|messages/batches|students)",
        )

        /** What is asked, without the address of the server. Null when the answer is not kept. */
        fun question(request: Request): String? {
            if (request.method != "GET") return null
            val path = request.url.encodedPath.substringAfter("/api/v1/", "")
            if (!KEPT.matches(path)) return null
            // A search is different every time and would only fill the phone.
            if (request.url.queryParameter("q") != null || request.url.queryParameter("admissionNo") != null) return null
            return path + request.url.encodedQuery?.let { "?$it" }.orEmpty()
        }
    }
}
