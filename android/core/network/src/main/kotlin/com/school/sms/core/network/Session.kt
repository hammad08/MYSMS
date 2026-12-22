package com.school.sms.core.network

import com.school.sms.core.network.api.RefreshRequest
import com.school.sms.core.network.api.TokenPair
import okhttp3.Authenticator
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.Route
import java.io.IOException

/** The two tokens of the signed-in person. Never log them. */
data class Tokens(val access: String, val refresh: String) {
    override fun toString() = "Tokens(hidden)"
}

/** Where the tokens are kept. The app stores them encrypted. Called from network threads. */
interface TokenStore {
    fun read(): Tokens?
    fun write(tokens: Tokens)

    /** The server no longer accepts this sign-in: forget it and show the sign-in screen. */
    fun expire()
}

private const val BEARER = "Bearer "
private fun Request.isSignIn() = url.encodedPath.endsWith("/auth/login") || url.encodedPath.endsWith("/auth/refresh")

internal class AuthInterceptor(private val store: TokenStore) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val tokens = if (request.isSignIn()) null else store.read()
        return chain.proceed(if (tokens == null) request else request.newBuilder().header("Authorization", BEARER + tokens.access).build())
    }
}

/**
 * When the server answers 401 because the access token ran out, gets a new pair and repeats the request once. A refresh token
 * works only once, so calls that fail together wait for one refresh and share its result.
 */
internal class TokenRefresher(private val store: TokenStore, private val baseUrl: HttpUrl, private val client: OkHttpClient) : Authenticator {
    override fun authenticate(route: Route?, response: Response): Request? {
        val request = response.request
        val used = request.header("Authorization")?.removePrefix(BEARER) ?: return null
        if (request.isSignIn() || response.priorResponse != null) return null
        val fresh = synchronized(this) {
            val now = store.read() ?: return null // signed out meanwhile
            if (now.access != used) now else refresh(now)
        } ?: return null
        return request.newBuilder().header("Authorization", BEARER + fresh.access).build()
    }

    private fun refresh(old: Tokens): Tokens? {
        val body = ApiJson.encodeToString(RefreshRequest.serializer(), RefreshRequest(old.refresh)).toRequestBody("application/json".toMediaType())
        client.newCall(Request.Builder().url(baseUrl.newBuilder().addPathSegments("auth/refresh").build()).post(body).build()).execute().use { r ->
            // Only a clear no ends the session. When the sign-in service is down the person stays signed in and can try again.
            if (r.code == 401 || r.code == 403) {
                store.expire()
                return null
            }
            if (!r.isSuccessful) throw IOException("Sign-in service unavailable")
            val pair = try {
                ApiJson.decodeFromString<TokenPair>(r.body?.string().orEmpty())
            } catch (e: IllegalArgumentException) {
                throw IOException("Unreadable answer from the sign-in service", e)
            }
            return Tokens(pair.accessToken, pair.refreshToken).also(store::write)
        }
    }
}
