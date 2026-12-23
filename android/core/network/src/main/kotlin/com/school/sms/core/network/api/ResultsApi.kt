// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import okhttp3.ResponseBody
import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

interface ResultsApi {
    /** Individual result (term 3 includes cumulative columns). Roles: admin, teacher. */
    @GET("results/student/{id}")
    suspend fun getStudentResult(
        @Path("id") id: String,
        @Query("term") term: Int,
    ): StudentResult

    /** Class-wise results. Roles: admin, teacher. */
    @GET("results/section/{id}")
    suspend fun getSectionResults(
        @Path("id") id: String,
        @Query("term") term: Int,
    ): SectionResult

    /** Student report card PDF. Roles: admin. */
    @Streaming
    @GET("results/student/{id}/pdf")
    suspend fun getStudentResultPdf(
        @Path("id") id: String,
        @Query("term") term: Int,
        @Query("lang") lang: Language? = null,
    ): ResponseBody

    /** Class sheet PDF. Roles: admin. */
    @Streaming
    @GET("results/section/{id}/pdf")
    suspend fun getSectionResultsPdf(
        @Path("id") id: String,
        @Query("term") term: Int,
        @Query("lang") lang: Language? = null,
    ): ResponseBody
}
