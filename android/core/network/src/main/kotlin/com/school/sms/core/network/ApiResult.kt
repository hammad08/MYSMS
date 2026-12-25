package com.school.sms.core.network

import com.school.sms.core.network.api.ErrorCode
import com.school.sms.core.network.api.FieldError
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import retrofit2.HttpException
import java.io.IOException

/** What a call to the server came to. Screens show [ApiFailure.message]; it is never a stack trace or a server detail. */
sealed interface ApiResult<out T> {
    data class Success<T>(val value: T) : ApiResult<T>
    data class Failure(val error: ApiFailure) : ApiResult<Nothing>
}

sealed interface ApiFailure {
    /** The phone could not reach the server or got no answer, so whether a change was saved is unknown. */
    data object Offline : ApiFailure

    /** The server refused. [message] is written for people; [fields] say which input is wrong. */
    data class Refused(val status: Int, val code: ErrorCode, val message: String, val fields: List<FieldError> = emptyList()) : ApiFailure

    /** An answer this version of the app does not understand. */
    data object Unexpected : ApiFailure
}

/** Carries a failure that is already understood through code that throws; [apiCall] gives it back as it was. */
class FailureException(val error: ApiFailure) : Exception()

fun <T> ApiResult<T>.orThrow(): T = when (this) {
    is ApiResult.Success -> value
    is ApiResult.Failure -> throw FailureException(error)
}

/** Runs a call and turns every way it can fail into an [ApiFailure]. Cancellation passes through. */
suspend fun <T> apiCall(call: suspend () -> T): ApiResult<T> = try {
    ApiResult.Success(call())
} catch (e: FailureException) {
    ApiResult.Failure(e.error)
} catch (e: HttpException) {
    ApiResult.Failure(refusal(e))
} catch (_: IOException) {
    ApiResult.Failure(ApiFailure.Offline)
} catch (_: SerializationException) {
    ApiResult.Failure(ApiFailure.Unexpected)
}

/** ErrorBody of the contract, but with details of any shape: a refused send lists the missing marks there, not fields. */
@Serializable
private data class Refusal(val error: Error) {
    @Serializable
    data class Error(val code: ErrorCode, val message: String, val details: List<JsonElement> = emptyList())
}

private fun refusal(e: HttpException): ApiFailure = try {
    val error = ApiJson.decodeFromString<Refusal>(e.response()?.errorBody()?.string().orEmpty()).error
    ApiFailure.Refused(e.code(), error.code, error.message, error.details.mapNotNull { runCatching { ApiJson.decodeFromJsonElement<FieldError>(it) }.getOrNull() })
} catch (_: IllegalArgumentException) { // not our JSON, for example a page from a proxy
    ApiFailure.Unexpected
} catch (_: IOException) {
    ApiFailure.Offline
}

/** Fields the app does not know are ignored, so a newer server does not break an older app. */
val ApiJson: Json = Json { ignoreUnknownKeys = true }
