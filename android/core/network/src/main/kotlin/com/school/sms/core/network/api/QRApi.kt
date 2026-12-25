// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

interface QRApi {
    /** QR card data for a student. Roles: admin. */
    @GET("students/{id}/qr")
    suspend fun getStudentQr(@Path("id") id: String): QrCard

    /** Reissue a lost card (old one stops working). Roles: admin. */
    @POST("students/{id}/qr/regenerate")
    suspend fun regenerateStudentQr(
        @Path("id") id: String,
        @Body body: QrRegenerateRequest,
    ): QrCard

    /** Printable QR cards for a section. Roles: admin. */
    @Streaming
    @GET("sections/{id}/qr-cards.pdf")
    suspend fun getSectionQrCards(
        @Path("id") id: String,
        @Query("studentId") studentId: String? = null,
    ): ResponseBody

    /** The card of every student in a section as text, to print without internet. Roles: admin. */
    @GET("sections/{id}/qr-tokens")
    suspend fun getSectionQrTokens(@Path("id") id: String): QrTokenList

    /** Verify a QR token on the server. Roles: admin, teacher. */
    @POST("qr/verify")
    suspend fun verifyQrToken(@Body body: QrVerifyRequest): QrVerifyResult

    /** School public key for offline QR verification. Roles: admin, teacher. */
    @GET("qr/public-key")
    suspend fun getSchoolPublicKey(): SchoolPublicKey
}
