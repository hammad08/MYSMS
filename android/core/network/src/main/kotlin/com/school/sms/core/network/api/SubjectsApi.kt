// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface SubjectsApi {
    /** List subjects. Roles: admin, teacher. */
    @GET("subjects")
    suspend fun listSubjects(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
    ): SubjectPage

    /** Create Subject. Roles: admin. */
    @POST("subjects")
    suspend fun createSubject(@Body body: SubjectWrite): Subject

    /** Get Subject. Roles: admin, teacher. */
    @GET("subjects/{id}")
    suspend fun getSubject(@Path("id") id: String): Subject

    /** Update Subject. Roles: admin. */
    @PATCH("subjects/{id}")
    suspend fun updateSubject(
        @Path("id") id: String,
        @Body body: SubjectPatch,
    ): Subject

    /** Delete Subject (soft delete). Roles: admin. */
    @DELETE("subjects/{id}")
    suspend fun deleteSubject(@Path("id") id: String)
}
