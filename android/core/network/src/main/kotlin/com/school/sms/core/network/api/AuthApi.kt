// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST

interface AuthApi {
    /** Sign in (proxies the identity provider). Roles: public. */
    @POST("auth/login")
    suspend fun login(@Body body: LoginRequest): TokenPair

    /** Exchange a refresh token for a new token pair. Roles: public. */
    @POST("auth/refresh")
    suspend fun refreshToken(@Body body: RefreshRequest): TokenPair

    /** Sign out and revoke the refresh token. Roles: super_admin, admin, teacher. */
    @POST("auth/logout")
    suspend fun logout(@Body body: LogoutRequest)

    /** Current user, role, permissions and teacher assignments. Roles: super_admin, admin, teacher. */
    @GET("me")
    suspend fun getMe(): Me
}
