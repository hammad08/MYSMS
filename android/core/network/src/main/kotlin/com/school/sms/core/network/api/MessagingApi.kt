// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface MessagingApi {
    /** Recipients and status for a session, section and term. Roles: admin, teacher. */
    @POST("messages/results/preview")
    suspend fun previewResultMessages(@Body body: ResultSendPreviewRequest): ResultSendPreview

    /** Send results (all selectable, or selected students). Roles: admin, teacher. */
    @POST("messages/results/send")
    suspend fun sendResultMessages(@Body body: ResultSendRequest): SendAccepted

    /** Message status list. Roles: admin, teacher. */
    @GET("messages")
    suspend fun listMessages(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("batchId") batchId: String? = null,
        @Query("studentId") studentId: String? = null,
        @Query("status") status: MessageStatus? = null,
        @Query("kind") kind: MessageKind? = null,
    ): MessagePage

    /** Send history. Roles: admin, teacher. */
    @GET("messages/batches")
    suspend fun listMessageBatches(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("kind") kind: MessageKind? = null,
        @Query("sectionId") sectionId: String? = null,
    ): MessageBatchPage

    /** Live status per student. Roles: admin, teacher. */
    @GET("messages/batches/{id}")
    suspend fun getMessageBatch(@Path("id") id: String): BatchDetail

    /** Retry one failed message. Roles: admin, teacher. */
    @POST("messages/{id}/retry")
    suspend fun retryMessage(@Path("id") id: String): MessageState

    /** Cancel a pending message. Roles: admin. */
    @POST("messages/{id}/cancel")
    suspend fun cancelMessage(@Path("id") id: String): MessageState

    /** Retry every failed message in a batch. Roles: admin, teacher. */
    @POST("messages/batches/{id}/retry-failed")
    suspend fun retryFailedInBatch(@Path("id") id: String): RetryResult

    /** Cancel every message of a batch that has not left yet. Roles: admin. */
    @POST("messages/batches/{id}/cancel")
    suspend fun cancelMessageBatch(@Path("id") id: String): BatchCancelResult
}
