// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface ClassSubjectsApi {
    /** List classsubjects. Roles: admin, teacher. */
    @GET("class-subjects")
    suspend fun listClassSubjects(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("classId") classId: String? = null,
    ): ClassSubjectPage

    /** Create ClassSubject. Roles: admin. */
    @POST("class-subjects")
    suspend fun createClassSubject(@Body body: ClassSubjectWrite): ClassSubject

    /** Get ClassSubject. Roles: admin, teacher. */
    @GET("class-subjects/{id}")
    suspend fun getClassSubject(@Path("id") id: String): ClassSubject

    /** Update ClassSubject. Roles: admin. */
    @PATCH("class-subjects/{id}")
    suspend fun updateClassSubject(
        @Path("id") id: String,
        @Body body: ClassSubjectPatch,
    ): ClassSubject

    /** Delete ClassSubject (soft delete). Roles: admin. */
    @DELETE("class-subjects/{id}")
    suspend fun deleteClassSubject(@Path("id") id: String)
}
