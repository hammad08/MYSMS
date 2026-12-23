// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface ClassesApi {
    /** List classes. Roles: admin, teacher. */
    @GET("classes")
    suspend fun listSchoolClasses(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("sessionId") sessionId: String? = null,
    ): SchoolClassPage

    /** Create SchoolClass. Roles: admin. */
    @POST("classes")
    suspend fun createSchoolClass(@Body body: ClassWrite): SchoolClass

    /** Get SchoolClass. Roles: admin, teacher. */
    @GET("classes/{id}")
    suspend fun getSchoolClass(@Path("id") id: String): SchoolClass

    /** Update SchoolClass. Roles: admin. */
    @PATCH("classes/{id}")
    suspend fun updateSchoolClass(
        @Path("id") id: String,
        @Body body: ClassPatch,
    ): SchoolClass

    /** Delete SchoolClass (soft delete). Roles: admin. */
    @DELETE("classes/{id}")
    suspend fun deleteSchoolClass(@Path("id") id: String)
}
