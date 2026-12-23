// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface SessionsApi {
    /** List sessions. Roles: admin, teacher. */
    @GET("sessions")
    suspend fun listSessions(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
    ): SessionPage

    /** Create Session. Roles: admin. */
    @POST("sessions")
    suspend fun createSession(@Body body: SessionWrite): Session

    /** Get Session. Roles: admin, teacher. */
    @GET("sessions/{id}")
    suspend fun getSession(@Path("id") id: String): Session

    /** Update Session. Roles: admin. */
    @PATCH("sessions/{id}")
    suspend fun updateSession(
        @Path("id") id: String,
        @Body body: SessionPatch,
    ): Session

    /** Delete Session (soft delete). Roles: admin. */
    @DELETE("sessions/{id}")
    suspend fun deleteSession(@Path("id") id: String)
}
