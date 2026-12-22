// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface DiaryApi {
    /** List diary entries. Roles: admin, teacher. */
    @GET("diary")
    suspend fun listDiary(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("sectionId") sectionId: String? = null,
        @Query("date") date: String? = null,
        @Query("from") from: String? = null,
        @Query("to") to: String? = null,
    ): DiaryEntryPage

    /** Create a diary for a section and date. Roles: admin, teacher. */
    @POST("diary")
    suspend fun createDiary(@Body body: DiaryCreate): DiaryEntry

    /** Get a diary entry. Roles: admin, teacher. */
    @GET("diary/{id}")
    suspend fun getDiary(@Path("id") id: String): DiaryEntry

    /** Edit a diary (new version). Roles: admin, teacher. */
    @PATCH("diary/{id}")
    suspend fun updateDiary(
        @Path("id") id: String,
        @Body body: DiaryPatch,
    ): DiaryEntry

    /** Delete a diary entry. Roles: admin, teacher. */
    @DELETE("diary/{id}")
    suspend fun deleteDiary(@Path("id") id: String)

    /** Version history. Roles: admin, teacher. */
    @GET("diary/{id}/versions")
    suspend fun listDiaryVersions(@Path("id") id: String): DiaryVersionList

    /** Send the diary PDF to parents of the section. Roles: admin, teacher. */
    @POST("diary/{id}/send")
    suspend fun sendDiary(
        @Path("id") id: String,
        @Body body: DiarySendRequest,
    ): SendAccepted
}
