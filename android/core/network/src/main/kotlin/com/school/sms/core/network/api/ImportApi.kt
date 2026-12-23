// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import okhttp3.MultipartBody
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.POST
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Streaming

interface ImportApi {
    /** Download the Excel import template. Roles: admin. */
    @Streaming
    @GET("students/import-template")
    suspend fun downloadImportTemplate(): ResponseBody

    /** Validate an Excel file (dry run). Roles: admin. */
    @Multipart
    @POST("students/import/preview")
    suspend fun previewStudentImport(@Part file: MultipartBody.Part): ImportPreview

    /** Import the previewed rows. Roles: admin. */
    @POST("students/import/commit")
    suspend fun commitStudentImport(@Body body: ImportCommitRequest): ImportJob

    /** Import job status and counts. Roles: admin. */
    @GET("students/import/jobs/{id}")
    suspend fun getImportJob(@Path("id") id: String): ImportJob

    /** Download the row error report. Roles: admin. */
    @Streaming
    @GET("students/import/jobs/{id}/errors.csv")
    suspend fun downloadImportErrors(@Path("id") id: String): ResponseBody
}
