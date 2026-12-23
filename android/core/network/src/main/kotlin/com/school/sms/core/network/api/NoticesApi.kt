// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface NoticesApi {
    /** List notices. Roles: admin, teacher. */
    @GET("notices")
    suspend fun listNotices(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("status") status: NoticeStatus? = null,
        @Query("mine") mine: Boolean? = null,
    ): NoticePage

    /** Create a draft notice. Roles: admin, teacher. */
    @POST("notices")
    suspend fun createNotice(@Body body: NoticeWrite): Notice

    /** Get a notice. Roles: admin, teacher. */
    @GET("notices/{id}")
    suspend fun getNotice(@Path("id") id: String): Notice

    /** Edit a draft or rejected notice. Roles: admin, teacher. */
    @PATCH("notices/{id}")
    suspend fun updateNotice(
        @Path("id") id: String,
        @Body body: NoticePatch,
    ): Notice

    /** Submit for approval. Roles: admin, teacher. */
    @POST("notices/{id}/submit")
    suspend fun submitNotice(@Path("id") id: String): Notice

    /** Approve a pending notice (or approve own draft). Roles: admin. */
    @POST("notices/{id}/approve")
    suspend fun approveNotice(@Path("id") id: String): Notice

    /** Reject with a reason. Roles: admin. */
    @POST("notices/{id}/reject")
    suspend fun rejectNotice(
        @Path("id") id: String,
        @Body body: RejectRequest,
    ): Notice

    /** Audience preview with family de-duplication. Roles: admin, teacher. */
    @POST("notices/{id}/preview")
    suspend fun previewNoticeAudience(
        @Path("id") id: String,
        @Body body: NoticePreviewRequest,
    ): NoticePreview

    /** Send a notice. Roles: admin, teacher. */
    @POST("notices/{id}/send")
    suspend fun sendNotice(
        @Path("id") id: String,
        @Body body: NoticeSendRequest,
    ): SendAccepted

    /** Sent notices with their batches. Roles: admin. */
    @GET("notices/history")
    suspend fun listNoticeHistory(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("from") from: String? = null,
        @Query("to") to: String? = null,
    ): NoticeHistoryItemPage
}
