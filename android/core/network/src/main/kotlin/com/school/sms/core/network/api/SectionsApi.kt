// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface SectionsApi {
    /** List sections. Roles: admin, teacher. */
    @GET("sections")
    suspend fun listSections(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("classId") classId: String? = null,
    ): SectionPage

    /** Create Section. Roles: admin. */
    @POST("sections")
    suspend fun createSection(@Body body: SectionWrite): Section

    /** Get Section. Roles: admin, teacher. */
    @GET("sections/{id}")
    suspend fun getSection(@Path("id") id: String): Section

    /** Update Section. Roles: admin. */
    @PATCH("sections/{id}")
    suspend fun updateSection(
        @Path("id") id: String,
        @Body body: SectionPatch,
    ): Section

    /** Delete Section (soft delete). Roles: admin. */
    @DELETE("sections/{id}")
    suspend fun deleteSection(@Path("id") id: String)
}
